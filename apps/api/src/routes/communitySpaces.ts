// Route domain: community spaces — communities (servers), groups, and direct
// messages. Discord/Slack-shaped, built on the existing channel/post tables so
// one feed implementation serves channels, groups and DMs.
//
//   GET  /communities                     discoverable communities
//   POST /communities                     create a community
//   POST /communities/:id/join            join a public community
//   POST /communities/:id/leave           leave a community
//   GET  /communities/:id/channels        channels inside a community
//   POST /communities/:id/channels        create a channel inside it
//   POST /channels/group                  create a group channel
//   POST /channels/dm { userId }          open (or create) a 1:1 conversation
//   GET  /channels/direct                 the caller's DMs + groups
//   GET  /users/search?q=                 find a cook to message
import { Hono } from 'hono';
import { and, eq, isNull, or, ilike, inArray, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { createChannelSchema, createCommunitySchema, createGroupSchema, directMessageSchema } from '@choply/shared';

export const communitySpaceRoutes = new Hono<{ Bindings: Env }>();

type ChannelRow = typeof s.channels.$inferSelect;
type CommunityRow = typeof s.communities.$inferSelect;

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'space';
}

async function uniqueSlug(db: DbClient, base: string): Promise<string> {
  const rows = await db.query.channels.findMany({
    where: (ch, { like }) => like(ch.slug, `${base}%`),
    columns: { slug: true },
    limit: 100,
  });
  const taken = new Set(rows.map((r) => r.slug));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

async function uniqueCommunitySlug(db: DbClient, base: string): Promise<string> {
  const rows = await db.query.communities.findMany({
    where: (c, { like }) => like(c.slug, `${base}%`),
    columns: { slug: true },
    limit: 100,
  });
  const taken = new Set(rows.map((r) => r.slug));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/** Stable id for a DM pair, independent of who opened it first. */
function directKeyFor(a: string, b: string): string {
  return [a, b].sort().join(':');
}

/** Public cook identity (display name + avatar) for community surfaces.
 *
 *  `profiles` is owner-only under RLS, so a plain query returns null for every
 *  other cook — which is why a DM could not resolve its recipient and post
 *  author names rendered as a generic word. `public_cook` is a SECURITY
 *  DEFINER function that exposes exactly id/name/avatar and nothing else
 *  (no email, phone or vault metadata). */
async function publicCook(
  db: DbClient,
  id: string,
): Promise<{ id: string; displayName: string; avatarUrl: string | null } | null> {
  const res = await db.execute(sql`select id, display_name, avatar_url from public_cook(${id}::uuid)`);
  const rows = Array.isArray(res) ? res : ((res as { rows?: Array<Record<string, unknown>> }).rows ?? []);
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    displayName: String(row.display_name ?? 'Cook'),
    avatarUrl: (row.avatar_url as string | null) ?? null,
  };
}

async function searchCookDirectory(
  db: DbClient,
  query: string,
  limit: number,
): Promise<Array<{ id: string; displayName: string; avatarUrl: string | null }>> {
  const res = await db.execute(sql`select id, display_name, avatar_url from search_cooks(${query}, ${limit})`);
  const rows = Array.isArray(res) ? res : ((res as { rows?: Array<Record<string, unknown>> }).rows ?? []);
  return rows.map((r) => ({
    id: String(r.id),
    displayName: String(r.display_name ?? 'Cook'),
    avatarUrl: (r.avatar_url as string | null) ?? null,
  }));
}

async function dmTitle(db: DbClient, channel: ChannelRow, viewerId: string): Promise<string> {
  const members = await db.query.channelMembers.findMany({
    where: (m, { eq: e }) => e(m.channelId, channel.id),
    columns: { userId: true },
  });
  const other = members.map((m) => m.userId).find((id) => id !== viewerId);
  if (!other) return 'Direct message';
  const profile = await publicCook(db, other);
  return profile?.displayName || 'Cook';
}

/** Ensure the caller's OWN membership row. Self-insert is allowed by the
 *  channel_members policy (member/pending); owner is allowed for the creator. */
async function ensureMembership(db: DbClient, channelId: string, userId: string, role: string): Promise<void> {
  await db
    .insert(s.channelMembers)
    .values({ channelId, userId, role })
    .onConflictDoNothing();
}

/** Add the OTHER participant(s) to a DM/group. The channel_members RLS policy
 *  only permits self-inserts, so a direct insert for the recipient is denied
 *  under FORCE RLS — the E2E caught this as a 500 on POST /channels/dm. The
 *  SECURITY DEFINER function re-checks ownership server-side and adds the row. */
async function addOtherMember(db: DbClient, channelId: string, userId: string): Promise<void> {
  await db.execute(sql`select add_channel_member(${channelId}::uuid, ${userId}::uuid, 'member')`);
}

async function memberCount(db: DbClient, channelId: string): Promise<number> {
  const members = await db.query.channelMembers.findMany({
    where: (m, { eq: e }) => e(m.channelId, channelId),
    columns: { userId: true },
  });
  return members.length;
}

async function channelBrief(db: DbClient, ch: ChannelRow, userId: string) {
  const membership = await db.query.channelMembers.findFirst({
    where: (m, { and: a, eq: e }) => a(e(m.channelId, ch.id), e(m.userId, userId)),
    columns: { role: true },
  });
  const name = ch.kind === 'dm' ? await dmTitle(db, ch, userId) : ch.name;
  return {
    id: ch.id,
    name,
    description: ch.description,
    coverUrl: ch.coverUrl,
    visibility: ch.visibility,
    kind: ch.kind,
    communityId: ch.communityId,
    memberCount: await memberCount(db, ch.id),
    isMember: Boolean(membership && membership.role !== 'pending'),
    role: membership?.role ?? null,
  };
}

/** The channels a user can open: everything public/owned/joined plus every
 *  group and DM they belong to, even when it is private (which is what makes
 *  a DM reachable). `mine=true` restricts the list to memberships. */
communitySpaceRoutes.get('/channels/direct', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const kind = c.req.query('kind');

  const myMemberships = await db.query.channelMembers.findMany({
    where: (m, { eq: e }) => e(m.userId, user.id),
    columns: { channelId: true, role: true },
  });
  const mine = new Map(myMemberships.map((m) => [m.channelId, m.role]));

  const rows = await db.query.channels.findMany({
    where: (ch, { and: a, eq: e, isNull: n, inArray: inArr, or: o }) => {
      const conds = [n(ch.deletedAt)];
      const kinds = kind ? [kind] : ['group', 'dm'];
      conds.push(inArr(ch.kind, kinds));
      const visible = [e(ch.ownerId, user.id)];
      if (mine.size) visible.push(inArr(ch.id, [...mine.keys()]) as never);
      conds.push(o(...visible)!);
      return a(...conds);
    },
    orderBy: (ch, { desc }) => [desc(ch.createdAt)],
    limit: 100,
  });

  const data = await Promise.all(rows.map((ch) => channelBrief(db, ch, user.id)));
  return c.json({ data });
});

/** GET /communities — public communities plus the caller's own/joined ones. */
communitySpaceRoutes.get('/communities', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);

  const myMemberships = await db.query.communityMembers.findMany({
    where: (m, { eq: e }) => e(m.userId, user.id),
    columns: { communityId: true, role: true },
  });
  const mine = new Map(myMemberships.map((m) => [m.communityId, m.role]));

  const rows = await db.query.communities.findMany({
    where: (cm, { and: a, eq: e, or: o, inArray: inArr }) => {
      const visible = [e(cm.visibility, 'public'), e(cm.ownerId, user.id)];
      if (mine.size) visible.push(inArr(cm.id, [...mine.keys()]) as never);
      const conds = [o(...visible)!];
      if (q) conds.push(o(ilike(cm.name, `%${q}%`), ilike(cm.description ?? '', `%${q}%`))!);
      return a(...conds);
    },
    orderBy: (cm, { desc }) => [desc(cm.createdAt)],
    limit: 50,
  });

  const data = await Promise.all(
    rows.map(async (cm) => ({
      id: cm.id,
      name: cm.name,
      description: cm.description,
      iconUrl: cm.iconUrl,
      visibility: cm.visibility,
      isMember: mine.has(cm.id),
      role: mine.get(cm.id) ?? null,
      channels: (await db.query.channels.findMany({
        where: (ch, { and: a, eq: e, isNull: n }) => a(e(ch.communityId, cm.id), n(ch.deletedAt)),
        columns: { id: true },
      })).length,
    })),
  );
  return c.json({ data });
});

/** POST /communities — creator becomes owner and first member. */
communitySpaceRoutes.post('/communities', validate(createCommunitySchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { name: string; description?: string; iconUrl?: string; visibility?: string };
  const name = body.name.trim();
  if (!name) throw err.validation('Community name is required', { name: ['required'] });

  const slug = await uniqueCommunitySlug(db, slugify(name));
  const [row] = await db
    .insert(s.communities)
    .values({
      ownerId: user.id,
      name,
      slug,
      description: body.description?.trim() || null,
      iconUrl: body.iconUrl ?? null,
      visibility: body.visibility ?? 'public',
    })
    .returning();
  if (!row) throw err.internal('Community was not created');
  await db.insert(s.communityMembers).values({ communityId: row.id, userId: user.id, role: 'owner' }).onConflictDoNothing();
  return c.json({ id: row.id, name: row.name, description: row.description, visibility: row.visibility }, 201);
});

communitySpaceRoutes.post('/communities/:id/join', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const community = await db.query.communities.findFirst({ where: (cm, { eq: e }) => e(cm.id, c.req.param('id')) });
  if (!community) throw err.notFound('Community not found');
  await db
    .insert(s.communityMembers)
    .values({ communityId: community.id, userId: user.id, role: 'member' })
    .onConflictDoNothing();
  // Joining a community makes its public channels visible in the sidebar.
  const channels = await db.query.channels.findMany({
    where: (ch, { and: a, eq: e, isNull: n }) => a(e(ch.communityId, community.id), e(ch.visibility, 'public'), n(ch.deletedAt)),
    columns: { id: true },
  });
  for (const ch of channels) await ensureMembership(db, ch.id, user.id, 'member');
  return c.json({ ok: true });
});

communitySpaceRoutes.post('/communities/:id/leave', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await db
    .delete(s.communityMembers)
    .where(and(eq(s.communityMembers.communityId, c.req.param('id')), eq(s.communityMembers.userId, user.id)));
  return c.body(null, 204);
});

/** GET /communities/:id/channels — the channel list for one community. */
communitySpaceRoutes.get('/communities/:id/channels', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const communityId = c.req.param('id');

  const community = await db.query.communities.findFirst({ where: (cm, { eq: e }) => e(cm.id, communityId) });
  if (!community) throw err.notFound('Community not found');
  const member = await db.query.communityMembers.findFirst({
    where: (m, { and: a, eq: e }) => a(e(m.communityId, communityId), e(m.userId, user.id)),
  });
  const canSee = community.visibility === 'public' || community.ownerId === user.id || Boolean(member);
  if (!canSee) throw err.notFound('Community not found');

  const rows = await db.query.channels.findMany({
    where: (ch, { and: a, eq: e, isNull: n }) => a(e(ch.communityId, communityId), n(ch.deletedAt)),
    orderBy: (ch, { asc }) => [asc(ch.createdAt)],
  });
  const data = await Promise.all(rows.map((ch) => channelBrief(db, ch, user.id)));
  return c.json({ data });
});

/** POST /communities/:id/channels — create a channel inside a community. */
communitySpaceRoutes.post('/communities/:id/channels', validate(createChannelSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const communityId = c.req.param('id');
  const community = await db.query.communities.findFirst({ where: (cm, { eq: e }) => e(cm.id, communityId) });
  if (!community) throw err.notFound('Community not found');

  const body = c.get('validated') as { name: string; description?: string; coverUrl?: string; visibility: string };
  const name = body.name.trim();
  if (!name) throw err.validation('Channel name is required', { name: ['required'] });
  const slug = await uniqueSlug(db, slugify(name));
  const [row] = await db
    .insert(s.channels)
    .values({
      ownerId: user.id,
      communityId,
      name,
      slug,
      description: body.description?.trim() || null,
      coverUrl: body.coverUrl ?? null,
      visibility: body.visibility,
      kind: 'channel',
    })
    .returning();
  if (!row) throw err.internal('Channel was not created');
  await ensureMembership(db, row.id, user.id, 'owner');
  return c.json(await channelBrief(db, row, user.id), 201);
});

/** POST /channels/group — a private, multi-person conversation. */
communitySpaceRoutes.post('/channels/group', validate(createGroupSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { name: string; memberIds?: string[] };
  const name = body.name.trim();
  if (!name) throw err.validation('Group name is required', { name: ['required'] });

  const slug = await uniqueSlug(db, slugify(name));
  const [row] = await db
    .insert(s.channels)
    .values({ ownerId: user.id, name, slug, visibility: 'private', kind: 'group' })
    .returning();
  if (!row) throw err.internal('Group was not created');
  await ensureMembership(db, row.id, user.id, 'owner');
  for (const memberId of new Set(body.memberIds ?? [])) {
    if (memberId !== user.id) await addOtherMember(db, row.id, memberId);
  }
  return c.json(await channelBrief(db, row, user.id), 201);
});

/** POST /channels/dm { userId } — open a 1:1 conversation. Idempotent: the
 *  sorted pair key resolves to the same channel on every subsequent call. */
communitySpaceRoutes.post('/channels/dm', validate(directMessageSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { userId: string };
  const otherId = body.userId;
  if (otherId === user.id) throw err.validation('You cannot message yourself', { userId: ['self'] });

  const other = await publicCook(db, otherId);
  if (!other) throw err.notFound('Cook not found');

  const key = directKeyFor(user.id, otherId);
  const existing = await db.query.channels.findFirst({ where: (ch, { eq: e }) => e(ch.directKey, key) });
  if (existing) {
    await ensureMembership(db, existing.id, user.id, 'member');
    return c.json(await channelBrief(db, existing, user.id));
  }

  const slug = await uniqueSlug(db, `dm-${key.replace(/:/g, '-')}`);
  const [row] = await db
    .insert(s.channels)
    .values({
      ownerId: user.id,
      name: other.displayName || 'Direct message',
      slug,
      visibility: 'private',
      kind: 'dm',
      directKey: key,
    })
    .returning();
  if (!row) throw err.internal('Conversation was not created');
  await ensureMembership(db, row.id, user.id, 'member');
  await addOtherMember(db, row.id, otherId);
  return c.json(await channelBrief(db, row, user.id), 201);
});

/** GET /users/search?q= — find a cook by display name to start a DM/group. */
communitySpaceRoutes.get('/users/search', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const q = (c.req.query('q') ?? '').trim();
  if (q.length < 2) return c.json({ data: [] });

  const data = await searchCookDirectory(db, q, 20);
  return c.json({ data });
});
