// Route domain: inbox & devices (API spec §2.11).
import { Hono } from 'hono';
import { eq, and, sql, desc, isNull, inArray } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@choply/db';
import type { DbClient } from '@choply/db';
import {
  pageEnvelope, registerDeviceSchema,
} from '@choply/shared';
import { getCopyForType } from '../services/notificationTemplates';
import { conversationFeed, markConversationsRead, unreadConversations } from '../services/conversationFeed';
import { publicCook } from './communitySpaces';
import { err } from '../middleware/errors';
import { validate } from '../middleware/validate';

export const inboxRoutes = new Hono<{ Bindings: Env }>();

/** How many rows of each feed the notification list reads. Both feeds are
 *  ordered newest-first, so the window is the newest activity, not a page. */
const NOTIFICATION_LIMIT = 40;

// The community functions write a notifications row AND an inbox row for one
// event. These are the inbox types that have such a twin.
const MIRRORED_TYPES = [
  'community_mention', 'community_reply', 'dm_request', 'dm_request_accepted',
  'dm_request_declined', 'channel_removal_request', 'channel_removal_resolved',
];

/** An inbox row matched to its twin in notifications (same channel and post). */
const twinOf = sql`n.user_id = inbox_items.user_id
  and coalesce(n.channel_id::text, '') = coalesce(inbox_items.payload->>'channelId', '')
  and coalesce(n.post_id::text, '') = coalesce(inbox_items.payload->>'postId', '')`;

const mirroredType = sql`inbox_items.type in (${sql.join(MIRRORED_TYPES.map((type) => sql`${type}`), sql`, `)})`;

const notMirrored = sql`not (${mirroredType} and exists (select 1 from notifications n where ${twinOf}))`;

/** Reading a notification reads its twin too. */
async function readMirrors(db: DbClient, userId: string): Promise<void> {
  await db.execute(sql`
    update inbox_items set read_at = now()
    where user_id = ${userId}::uuid and read_at is null and ${mirroredType}
      and exists (select 1 from notifications n where ${twinOf} and n.read_at is not null)
  `);
}

/**
 * GET /inbox/notifications — the notification center's one feed.
 *
 * Two tables record notifications, written by different subsystems:
 *   - inbox_items: every routed notification (recipe imports, reminders,
 *     pantry, billing, agent runs, invites) and the content-free rows the
 *     community definer function writes for mentions and replies. This is
 *     also the table pushDispatch fans out from.
 *   - notifications: the community rows themselves (kind, channel, actor),
 *     which is what lets the client say WHO and WHERE without decrypting
 *     anything.
 * The client should not have to know that split. Merge both into one row
 * shape here, drop the community inbox rows that mirror a notifications row
 * (same recipient, channel and post), and let the screen split read/unread.
 *
 * Rows stay content-free: the message is end-to-end encrypted, so the server
 * names the event and the target, never the text.
 */
inboxRoutes.get('/notifications', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const [messages, inboxRows, communityRows] = await Promise.all([
    conversationFeed(db, user.id),
    db.query.inboxItems.findMany({
      where: (i, { eq }) => eq(i.userId, user.id),
      orderBy: (i, { desc }) => [desc(i.createdAt)],
      limit: NOTIFICATION_LIMIT,
    }),
    db.query.notifications.findMany({
      where: (n, { eq }) => eq(n.userId, user.id),
      orderBy: (n, { desc }) => [desc(n.createdAt)],
      limit: NOTIFICATION_LIMIT,
    }),
  ]);

  // The community function writes BOTH a notifications row and an inbox row
  // for the same event; the notifications row is the richer one.
  const mirrored = new Set(
    communityRows.map((n) => `${n.channelId ?? ''}|${n.postId ?? ''}`),
  );
  const isMirror = (r: typeof inboxRows[number]): boolean => {
    if (!MIRRORED_TYPES.includes(r.type)) return false;
    const p = (r.payload ?? {}) as { channelId?: string; postId?: string };
    return mirrored.has(`${p.channelId ?? ''}|${p.postId ?? ''}`);
  };

  // Names for the rows that point somewhere: a channel title, an actor's name.
  const channelIds = [...new Set([
    ...communityRows.map((n) => n.channelId),
    ...inboxRows.map((r) => ((r.payload ?? {}) as { channelId?: string }).channelId),
  ].filter((v): v is string => Boolean(v)))];
  const actorIds = [...new Set(communityRows.map((n) => n.actorId).filter((v): v is string => Boolean(v)))];
  const [channelRows, actorRows] = await Promise.all([
    channelIds.length
      ? db.select({ id: s.channels.id, name: s.channels.name, kind: s.channels.kind }).from(s.channels).where(inArray(s.channels.id, channelIds))
      : Promise.resolve([]),
    // Through public_cook: profiles themselves are readable only by their
    // owner and workspace mates, so a plain select named nobody.
    Promise.all(actorIds.map((id) => publicCook(db, id))).then((found) => found.filter((p) => p !== null)),
  ]);
  const channelById = new Map(channelRows.map((ch) => [ch.id, ch]));
  const actorById = new Map(actorRows.map((p) => [p.id, p.displayName]));

  const fromInbox = inboxRows.filter((r) => !isMirror(r)).map((r) => {
    const copy = getCopyForType(r.type);
    const payload = (r.payload ?? {}) as { recipeTitle?: string; workspaceName?: string; channelId?: string };
    const fill = (text: string): string => text
      .replace('{recipeTitle}', payload.recipeTitle ?? '')
      .replace('{workspaceName}', payload.workspaceName ?? '');
    return {
      id: r.id,
      source: 'inbox' as const,
      kind: r.type,
      title: fill(copy.title),
      body: fill(copy.body),
      channelId: payload.channelId ?? null,
      channelName: payload.channelId ? channelById.get(payload.channelId)?.name ?? null : null,
      actorName: null,
      readAt: r.readAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  });

  const fromCommunity = communityRows.map((n) => {
    const channel = n.channelId ? channelById.get(n.channelId) : undefined;
    const actor = n.actorId ? actorById.get(n.actorId) ?? 'Someone' : 'Someone';
    const where = channel
      ? channel.kind === 'dm' ? 'in a direct message' : `in #${channel.name}`
      : null;
    const what = n.kind === 'mention' ? 'mentioned you'
      : n.kind === 'reply' ? 'replied to you'
      : n.kind === 'invite' ? 'invited you'
      : n.kind === 'dm_request' ? 'wants to message you'
      : n.kind === 'dm_accepted' ? 'accepted your message request'
      : n.kind === 'dm_declined' ? 'declined your message request'
      : `sent you ${n.kind}`;
    return {
      id: n.id,
      source: 'community' as const,
      kind: n.kind,
      // The server cannot read the message, so the row says who did what and
      // where; the screen decrypts the message itself when opened.
      title: `${actor} ${what}`,
      body: n.kind === 'dm_request' ? 'Open Requests to accept, decline or block.' : where ?? 'Open to see the conversation.',
      channelId: n.channelId,
      channelName: channel?.name ?? null,
      actorName: n.actorId ? actor : null,
      readAt: n.readAt?.toISOString() ?? null,
      createdAt: n.createdAt.toISOString(),
    };
  });

  const data = [...fromInbox, ...fromCommunity].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const unread = data.filter((r) => !r.readAt).length + messages.filter((m) => m.unread > 0).length;
  return c.json({ data, messages, unread });
});

/** GET /inbox/notifications/unread-count — the bell's badge. One number, so
 *  the chrome can ask for it on every screen without pulling the feed. */
inboxRoutes.get('/notifications/unread-count', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const [conversations, [inbox], [community]] = await Promise.all([
    unreadConversations(db, user.id),
    // A mirrored row is the same event as its notification: count it once.
    db.select({ n: sql<number>`count(*)::int` }).from(s.inboxItems).where(and(eq(s.inboxItems.userId, user.id), isNull(s.inboxItems.readAt), notMirrored)),
    db.select({ n: sql<number>`count(*)::int` }).from(s.notifications).where(and(eq(s.notifications.userId, user.id), isNull(s.notifications.readAt))),
  ]);
  return c.json({ unread: (inbox?.n ?? 0) + (community?.n ?? 0) + conversations });
});

/** POST /inbox/notifications/:id/read — marks a row from EITHER feed. The id
 *  decides the table; both updates are scoped to the caller. */
inboxRoutes.post('/notifications/:id/read', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  await Promise.all([
    db.update(s.inboxItems).set({ readAt: new Date() }).where(and(eq(s.inboxItems.id, id), eq(s.inboxItems.userId, user.id))),
    db.update(s.notifications).set({ readAt: new Date() }).where(and(eq(s.notifications.id, id), eq(s.notifications.userId, user.id))),
  ]);
  await readMirrors(db, user.id);
  return c.json({ ok: true });
});

/** POST /inbox/notifications/read-all?section=unread|read|all */
inboxRoutes.post('/notifications/read-all', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await Promise.all([
    db.update(s.inboxItems).set({ readAt: new Date() }).where(and(eq(s.inboxItems.userId, user.id), isNull(s.inboxItems.readAt))),
    db.update(s.notifications).set({ readAt: new Date() }).where(and(eq(s.notifications.userId, user.id), isNull(s.notifications.readAt))),
    markConversationsRead(db, user.id),
  ]);
  return c.json({ ok: true });
});

/** DELETE /inbox/notifications?section=read|all — clears rows from both feeds.
 *  `read` is the default: clearing what was already seen, never what is new. */
inboxRoutes.delete('/notifications', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const scope = c.req.query('section') === 'all' ? 'all' : 'read';
  const inboxWhere = scope === 'all'
    ? eq(s.inboxItems.userId, user.id)
    : and(eq(s.inboxItems.userId, user.id), sql`${s.inboxItems.readAt} is not null`);
  const communityWhere = scope === 'all'
    ? eq(s.notifications.userId, user.id)
    : and(eq(s.notifications.userId, user.id), sql`${s.notifications.readAt} is not null`);
  // A mirror left unread would come back as new once its notification is gone.
  await readMirrors(db, user.id);
  await Promise.all([
    db.delete(s.inboxItems).where(inboxWhere),
    db.delete(s.notifications).where(communityWhere),
  ]);
  return c.json({ ok: true, cleared: scope });
});

/** GET /inbox — unified inbox with deep-link payloads. */
inboxRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const unread = c.req.query('unread') === 'true';
  const rows = await db.query.inboxItems.findMany({
    where: (i, { and, eq, isNull }) => {
      const conds = [eq(i.userId, user.id)];
      if (unread) conds.push(isNull(i.readAt));
      return and(...conds);
    },
    orderBy: (i, { desc }) => [desc(i.createdAt)],
    limit: 25,
  });

  return c.json(
    pageEnvelope(
      rows.map((r) => {
        // docs/06 §2.11: title/body are human-readable — derive from the same
        // notification templates push uses, so inbox and push never disagree.
        const copy = getCopyForType(r.type);
        const payload = (r.payload ?? {}) as { recipeTitle?: string; workspaceName?: string };
        const fill = (text: string): string => text
          .replace('{recipeTitle}', payload.recipeTitle ?? '')
          .replace('{workspaceName}', payload.workspaceName ?? '');
        return ({
        id: r.id,
        kind: r.type,
        title: fill(copy.title),
        body: fill(copy.body),
        payload: r.payload,
        readAt: r.readAt?.toISOString() ?? null,
        createdAt: r.createdAt,
        });
      }),
      null,
    ),
  );
});

inboxRoutes.post('/:id/read', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  await db
    .update(s.inboxItems)
    .set({ readAt: new Date() })
    .where(and(eq(s.inboxItems.id, c.req.param('id')), eq(s.inboxItems.userId, user.id)));
  return c.body(null, 204);
});

inboxRoutes.post('/read-all', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await db.update(s.inboxItems).set({ readAt: new Date() }).where(eq(s.inboxItems.userId, user.id));
  return c.body(null, 204);
});

/** POST /devices — push token registration (idempotent per token). */
inboxRoutes.post('/devices', validate(registerDeviceSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { expoPushToken: string; platform?: string; deviceName?: string; locale?: string };
  if (!body.expoPushToken) throw err.validation('expoPushToken required');

  const existing = await db.query.devices.findFirst({
    where: (d, { and, eq }) => and(eq(d.userId, user.id), eq(d.expoPushToken, body.expoPushToken!)),
  });
  if (existing) return c.json({ deviceId: existing.id });

  const [row] = await db
    .insert(s.devices)
    .values({
      userId: user.id,
      platform: body.platform ?? 'ios',
      expoPushToken: body.expoPushToken,
    })
    .returning({ id: s.devices.id });
  return c.json({ deviceId: row!.id }, 201);
});

inboxRoutes.delete('/devices/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const device = await db.query.devices.findFirst({
    where: (d, { and, eq }) => and(eq(d.id, c.req.param('id')), eq(d.userId, user.id)),
    columns: { id: true },
  });
  if (!device) return c.body(null, 204);
  await db.delete(s.devices).where(and(eq(s.devices.id, device.id), eq(s.devices.userId, user.id)));
  // Revoking a device must revoke what it could READ, not just its push
  // token: drop this cook's sealed E2E key envelopes for that device, or a
  // lost phone keeps opening every message it already holds a key for.
  // Remaining devices keep their envelopes; rotation on the next member
  // change mints a fresh key for the rest.
  await db.execute(sql`
    delete from e2e_conversation_keys
    where user_id = ${user.id}::uuid and device_id = (
      select device_id from e2e_keys where user_id = ${user.id}::uuid
        and device_id = ${c.req.param('id')}
    )
  `);
  return c.body(null, 204);
});