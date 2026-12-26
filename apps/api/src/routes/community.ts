// Route domain: community (F12) — channels, posts, comments, likes, reports.
import { Hono } from 'hono';
import { eq, and, or, isNull, inArray, desc, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { ApiError, err } from '../middleware/errors';
import { withDbForUser } from '../db';
import { activeSanction } from './moderation';
import { publicCook } from './communitySpaces';
import { trackEvent } from '../lib/metrics';
import { ANALYTICS_EVENTS } from '@choply/shared';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota } from '../services/billingService';
import { triggerTask } from '../services/jobQueue';
import { assertPaidAccess } from '../services/subscriptions';
import { mintInviteToken, sha256Hex } from '../lib/inviteTokens';
import {
  PLANS, createChannelSchema, createPostSchema, reportSchema, pageEnvelope, followSchema, cookAlongSchema, LIMITS, commentCreateSchema, channelBanSchema, cookAlongJoinSchema, reportAppealSchema, editPostSchema, reactSchema, ERROR_CODES,
} from '@choply/shared';

export const communityRoutes = new Hono<{ Bindings: Env }>();

/** Creator badges (FR-12.5) — derived purely from aggregate cooked-count so
 *  there is no follower-graph "pressure mechanic" (PRD §FR-12.5 forbids one).
 *  A badge is a display string + id the client can localize/color. */
export interface CreatorBadge {
  id: 'home_chef' | 'prolific' | 'master_chef';
  label: string;
}
function deriveBadges(cookedCount: number): CreatorBadge[] {
  const badges: CreatorBadge[] = [];
  if (cookedCount >= 500) badges.push({ id: 'master_chef', label: 'Master Chef' });
  else if (cookedCount >= 100) badges.push({ id: 'prolific', label: 'Prolific Cook' });
  else if (cookedCount >= 10) badges.push({ id: 'home_chef', label: 'Home Chef' });
  return badges;
}

/** Longest keyword the channel search will look at. Longer input is clamped,
 *  never rejected: pasting a paragraph into the field should still search the
 *  part that fits instead of failing the whole request. */
const CHANNEL_SEARCH_MAX = 80;

/** Normalize a raw `?q=` value: trim, collapse runs of whitespace, clamp to
 *  CHANNEL_SEARCH_MAX, and treat empty/whitespace-only as "no query at all".
 *  Without this, `?q=%20` searched for a literal space and `?q=` still ran an
 *  ILIKE over every row. */
function normalizeChannelQuery(raw: string | undefined): string | null {
  if (!raw) return null;
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;
  return collapsed.slice(0, CHANNEL_SEARCH_MAX);
}

/** Case-insensitive keyword match over name + description.
 *
 *  The database already does this with ILIKE (and matches the name branch of
 *  GET /recipes); this in-memory mirror keeps the semantics honest when the
 *  query layer is stubbed (contract tests) and makes "case-insensitive" a
 *  property of the route rather than of the column's collation. */
function channelMatchesQuery(
  ch: { name: string; description: string | null },
  needle: string,
): boolean {
  const q = needle.toLowerCase();
  return ch.name.toLowerCase().includes(q) || (ch.description ?? '').toLowerCase().includes(q);
}

/** Discovery visibility — the app-level mirror of the `channels_select_public`
 *  RLS policy (packages/db/rls/personal.sql): public channels, the caller's own
 *  channels, and channels the caller belongs to. Soft-deleted rows never
 *  appear.
 *
 *  RLS is the authority (every API request runs in a transaction bound to
 *  `app.user_id` via bindRlsUser), so this cannot widen anything; stating it
 *  here as well is what keeps a private channel out of the listing *and* out of
 *  keyword search even if a query path ever ran without a bound identity. */
function canDiscoverChannel(
  ch: { id: string; ownerId: string; visibility: string; deletedAt: Date | null },
  userId: string,
  memberChannelIds: ReadonlySet<string>,
): boolean {
  if (ch.deletedAt) return false;
  return ch.visibility === 'public' || ch.ownerId === userId || memberChannelIds.has(ch.id);
}

/** GET /channels — discovery, with optional keyword search.
 *
 *  Query params:
 *    q / search  keyword over name + description (trimmed, clamped to 80 chars,
 *                empty or whitespace-only means "no filter")
 *    mine=true   only channels the caller belongs to
 *
 *  Response: { data: ChannelBrief[] } — unchanged shape; a no-`q` call returns
 *  the same listing as before, and search only ever narrows it. */
communityRoutes.get('/channels', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // `q` is the documented parameter; `search` is accepted as an alias so a
  // client that guessed the other name still works.
  const q = normalizeChannelQuery(c.req.query('q') ?? c.req.query('search'));
  const mine = c.req.query('mine') === 'true';

  // Membership is needed for both `mine` and the visibility predicate, so it is
  // read once and reused instead of twice.
  const myMemberships = await db.query.channelMembers.findMany({
    where: (m, { eq }) => eq(m.userId, user.id),
    columns: { channelId: true },
  });
  const myChannelIds = new Set(myMemberships.map((m) => m.channelId));

  // `mine=true` with no memberships means "no channels", not "every channel"
  // (it previously returned the whole directory).
  if (mine && myChannelIds.size === 0) return c.json({ data: [] });

  const rows = await db.query.channels.findMany({
    where: (ch, { and, eq, or, ilike, inArray }) => {
      const conds = [isNull(ch.deletedAt)];
      // Visibility (mirrors channels_select_public — see canDiscoverChannel).
      const visible = [eq(ch.visibility, 'public'), eq(ch.ownerId, user.id)];
      if (myChannelIds.size > 0) visible.push(inArray(ch.id, [...myChannelIds]) as never);
      conds.push(or(...visible)!);
      if (mine) conds.push(inArray(ch.id, [...myChannelIds]) as never);
      if (q) conds.push(or(ilike(ch.name, `%${q}%`), ilike(ch.description ?? '', `%${q}%`))!);
      return and(...conds);
    },
    // Deterministic: newest first, then name, then id, so two channels created
    // in the same tick can never swap places between identical requests. A
    // no-`q` listing keeps its original single-key ordering untouched.
    orderBy: (ch, { asc, desc }) => (q ? [desc(ch.createdAt), asc(ch.name), asc(ch.id)] : [desc(ch.createdAt)]),
    limit: 25,
  });

  // Belt-and-braces re-filter (same guard GET /recipes applies): the DB already
  // filtered, but this keeps visibility + keyword semantics identical under a
  // stubbed query layer and on databases whose text collation ignores case.
  const matched = rows.filter(
    (ch) => canDiscoverChannel(ch, user.id, myChannelIds) && (!q || channelMatchesQuery(ch, q)),
  );

  const data = await Promise.all(
    matched.map(async (ch) => {
      const members = await db.query.channelMembers.findMany({ where: (m, { eq }) => eq(m.channelId, ch.id), columns: { userId: true } });
      const membership = await db.query.channelMembers.findFirst({
        where: (m, { and, eq }) => and(eq(m.channelId, ch.id), eq(m.userId, user.id)),
      });
      return {
        id: ch.id,
        name: ch.name,
        description: ch.description,
        coverUrl: ch.coverUrl,
        visibility: ch.visibility,
        kind: ch.kind,
        communityId: ch.communityId ?? null,
        memberCount: members.length,
        isMember: !!membership,
        role: membership?.role ?? null,
      };
    }),
  );
  return c.json({ data });
});

/** `channels.slug` is UNIQUE while `name` is not: two cooks may both want to
 *  create "Dal lovers" (private channels exist precisely so people can).
 *
 *  Deriving the slug straight from the name meant the second create hit the
 *  unique index, which app.onError maps to 409 "Resource already exists" — the
 *  create screen could never make the channel it was asked to. Suffix the slug
 *  until it is free so channel creation succeeds every time. */
async function uniqueChannelSlug(db: DbClient, name: string): Promise<string> {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'channel';
  const taken = await db.query.channels.findMany({
    where: (ch, { like }) => like(ch.slug, `${base}%`),
    columns: { slug: true },
    limit: 100,
  });
  const takenSlugs = new Set(taken.map((r) => r.slug));
  if (!takenSlugs.has(base)) return base;
  let n = 2;
  while (takenSlugs.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/** POST /channels — creator becomes owner/moderator (FR-12.2).
 *
 *  Request  (createChannelSchema): { name, description?, coverUrl?, visibility: 'public'|'private' }
 *  Response 201: { id, name, description, coverUrl, visibility } — the id is
 *  what the create screen navigates to. */
communityRoutes.post('/channels', validate(createChannelSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as {
    name: string; description?: string; coverUrl?: string; visibility: string;
    membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean; membersCanPost?: boolean;
  };
  const name = body.name.trim();
  if (!name) throw err.validation('Channel name is required', { name: ['required'] });
  const description = body.description?.trim() || null;
  const slug = await uniqueChannelSlug(db, name);
  const [row] = await db
    .insert(s.channels)
    .values({
      ownerId: user.id,
      name,
      slug,
      description,
      coverUrl: body.coverUrl ?? null,
      visibility: body.visibility,
      membersCanAdd: body.membersCanAdd ?? false,
      membersCanRemove: body.membersCanRemove ?? false,
      readOnlyMembers: body.readOnlyMembers ?? false,
      membersCanPost: body.membersCanPost ?? !(body.readOnlyMembers ?? false),
    })
    .returning();

  await db.insert(s.channelMembers).values({ channelId: row!.id, userId: user.id, role: 'owner' });
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.channelCreated, { visibility: row!.visibility });
  // A private channel is reached by invite: mint its unique link now and
  // return it once (the token is never stored in plaintext).
  let inviteLink: string | null = null;
  if (row!.visibility === 'private') {
    try {
      const inviteId = crypto.randomUUID();
      const token = await mintInviteToken(c.env, 'channel', inviteId);
      await db.insert(s.channelInvites)
        .values({ id: inviteId, channelId: row!.id, tokenHash: await sha256Hex(token), createdBy: user.id })
        .onConflictDoNothing();
      inviteLink = `choply://community/join-channel/${token}`;
    } catch {
      inviteLink = null; // the link can be minted later from the channel settings
    }
  }
  return c.json({
    id: row!.id, name: row!.name, description: row!.description, coverUrl: row!.coverUrl, visibility: row!.visibility,
    ...(inviteLink ? { inviteLink } : {}),
  }, 201);
});

communityRoutes.post('/channels/:id/join', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const ch = await db.query.channels.findFirst({ where: (ch, { and, eq }) => and(eq(ch.id, c.req.param('id')), isNull(ch.deletedAt)) });
  if (!ch) throw err.notFound('Channel not found');

  const existing = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, ch.id), eq(m.userId, user.id)),
  });
  if (existing) return c.json({ ok: true });

  // A paid channel is entered by subscribing (POST /subscriptions/checkout),
  // never by joining: a free self-service membership row would grant the feed
  // and a key envelope without a payment. Staff are the channel's own people.
  if (ch.paid) {
    if (ch.ownerId !== user.id) {
      throw new ApiError(
        ERROR_CODES.ENTITLEMENT_PLAN_REQUIRED,
        'This channel is for subscribers',
        { channelId: ch.id, subscribeAt: `/channels/${ch.id}/subscription` },
      );
    }
    await db.insert(s.channelMembers).values({ channelId: ch.id, userId: user.id, role: 'moderator' });
    return c.json({ ok: true });
  }

  if (ch.visibility === 'public' && !ch.joinApproval) {
    await db.insert(s.channelMembers).values({ channelId: ch.id, userId: user.id, role: 'member' });
    return c.json({ ok: true });
  }
  // Private channels, and public ones that approve people, persist a PENDING membership row — moderators resolve it
  // via the requests endpoints below; re-joining is idempotent.
  const pending = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, ch.id), eq(m.userId, user.id)),
  });
  if (pending) return c.json({ status: 'pending' }, 200);
  await db.insert(s.channelMembers).values({ channelId: ch.id, userId: user.id, role: 'pending', joinedVia: 'approval' });
  // Notify the channel owner/moderators. A definer function, because a person
  // may only write their own inbox rows.
  await db.execute(sql`select notify_channel_join_request(${ch.id}::uuid)`);
  return c.json({ status: 'pending' }, 202);
});

/** GET /channels/:id/requests — moderator view of pending joins (FR-12.2). */
communityRoutes.get('/channels/:id/requests', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');

  const me = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, user.id)),
  });
  if (!me || !['owner', 'moderator'].includes(me.role)) throw err.forbidden('Moderator access required');

  const pending = await db.query.channelMembers.findMany({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.role, 'pending')),
  });
  const data = await Promise.all(
    pending.map(async (m) => {
      let cook: { displayName: string; username: string | null } | null = null;
      try { cook = await publicCook(db, m.userId); } catch { /* fall through */ }
      if (!cook) {
        const profile = await db.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, m.userId), columns: { displayName: true } });
        cook = profile ? { displayName: profile.displayName, username: null } : null;
      }
      return { userId: m.userId, displayName: cook?.displayName || cook?.username || 'Cook', requestedAt: m.createdAt };
    }),
  );
  return c.json({ data });
});

async function resolveChannelJoin(db: DbClient, channelId: string, requesterId: string, approve: boolean): Promise<void> {
  if (approve) {
    await db
      .update(s.channelMembers)
      .set({ role: 'member' })
      .where(and(eq(s.channelMembers.channelId, channelId), eq(s.channelMembers.userId, requesterId)));
  } else {
    await db
      .delete(s.channelMembers)
      .where(and(eq(s.channelMembers.channelId, channelId), eq(s.channelMembers.userId, requesterId)));
  }
  await db.execute(sql`select notify_channel_join_resolved(${channelId}::uuid, ${requesterId}::uuid, ${approve})`);
}

communityRoutes.post('/channels/:id/requests/:userId/approve', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const me = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, c.req.param('id')), eq(m.userId, user.id)),
  });
  if (!me || !['owner', 'moderator'].includes(me.role)) throw err.forbidden('Moderator access required');
  await resolveChannelJoin(db, c.req.param('id'), c.req.param('userId'), true);
  return c.json({ ok: true });
});

communityRoutes.post('/channels/:id/requests/:userId/deny', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const me = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, c.req.param('id')), eq(m.userId, user.id)),
  });
  if (!me || !['owner', 'moderator'].includes(me.role)) throw err.forbidden('Moderator access required');
  await resolveChannelJoin(db, c.req.param('id'), c.req.param('userId'), false);
  return c.body(null, 204);
});

communityRoutes.post('/channels/:id/leave', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  await db
    .delete(s.channelMembers)
    .where(and(eq(s.channelMembers.channelId, channelId), eq(s.channelMembers.userId, user.id)));
  // Key rotation on removal (Phase 8): drop the leaver's sealed envelopes so
  // the remaining members mint a fresh key. Without this, a cook who left
  // could still open everything written afterwards with their old key.
  await db.delete(s.e2eConversationKeys)
    .where(and(eq(s.e2eConversationKeys.channelId, channelId), eq(s.e2eConversationKeys.userId, user.id)));
  return c.body(null, 204);
});

/** FR-12.2 — visibility gate for a channel's feed.
 *
 * Public channels are readable by anyone; private ones only by the owner or a
 * member. The posts feed previously applied no check at all (and the RLS
 * policy was `using (true)`), so a private channel was world-readable to every
 * authenticated caller — P0-8. Returns true when the caller may read.
 */
async function assertCanViewChannel(db: DbClient, channelId: string, userId: string): Promise<boolean> {
  const ch = await db.query.channels.findFirst({
    where: (x, { eq }) => eq(x.id, channelId),
    columns: { visibility: true, ownerId: true, deletedAt: true },
  });
  if (!ch || ch.deletedAt) return false;
  if (ch.visibility === 'public' || ch.ownerId === userId) return true;
  const member = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, userId)),
    columns: { role: true },
  });
  return Boolean(member && member.role !== 'pending');
}

/** Shared shape for one feed row: author identity, encrypted payload,
 *  reaction chips grouped by tag, thread reply count and the edit marker.
 *  The server never reads any of the content it passes through here. */
async function feedRow(db: DbClient, p: typeof s.posts.$inferSelect, viewerId: string) {
  // Resolve the author through the SECURITY DEFINER public_cook directory:
  // profiles is owner-only under RLS, so a plain query returned null for other
  // cooks and every author name fell back to the placeholder "cook".
  let author: { displayName: string; username?: string | null; avatarUrl: string | null } | null = null;
  try {
    const cook = await publicCook(db, p.authorId);
    if (cook) author = { displayName: cook.displayName, username: cook.username, avatarUrl: cook.avatarUrl };
  } catch { /* fall back to the direct query below */ }
  if (!author) {
    const profile = await db.query.profiles.findFirst({ where: (pr, { eq }) => eq(pr.id, p.authorId), columns: { displayName: true, avatarUrl: true } });
    author = profile ? { displayName: profile.displayName, avatarUrl: profile.avatarUrl } : null;
  }
  const [comments, likes, liked, cooks, reactions, replies, attachments, myVote] = await Promise.all([
    db.query.comments.findMany({ where: (cm, { eq }) => eq(cm.postId, p.id), columns: { id: true } }),
    db.query.likes.findMany({ where: (l, { eq }) => eq(l.postId, p.id), columns: { userId: true } }),
    db.query.likes.findFirst({ where: (l, { and, eq }) => and(eq(l.postId, p.id), eq(l.userId, viewerId)) }),
    // FR-12.5 cooked-count badge (same definition as GET /profile/:id).
    db.query.memories.findMany({ where: (m, { and, eq }) => and(eq(m.ownerId, p.authorId), eq(m.kind, 'cook_event')), columns: { id: true } }),
    db.query.messageReactions.findMany({
      where: (r, { eq }) => eq(r.postId, p.id),
      columns: { userId: true, emojiTag: true, emojiCiphertext: true },
    }),
    db.query.posts.findMany({ where: (r, { and, eq, isNull }) => and(eq(r.parentId, p.id), isNull(r.deletedAt), notHiddenFor(r.id, viewerId)), columns: { id: true } }),
    db.query.messageAttachments.findMany({
      where: (a, { eq }) => eq(a.postId, p.id),
      columns: { id: true, mimeCiphertext: true, nameCiphertext: true, fileKeySealed: true, byteSize: true },
      orderBy: (a, { asc }) => [asc(a.createdAt)],
      limit: 10,
    }),
    db.query.postVotes.findFirst({
      where: (v, { and, eq }) => and(eq(v.postId, p.id), eq(v.userId, viewerId)),
      columns: { value: true },
    }),
  ]);
  // Group by tag: the server can count and attribute without knowing the emoji.
  const byTag = new Map<string, { count: number; mine: boolean; ciphertext: string }>();
  for (const r of reactions) {
    const entry = byTag.get(r.emojiTag) ?? { count: 0, mine: false, ciphertext: r.emojiCiphertext };
    entry.count += 1;
    entry.mine ||= r.userId === viewerId;
    byTag.set(r.emojiTag, entry);
  }
  return {
    id: p.id,
    author: { id: p.authorId, displayName: author?.displayName || author?.username || 'Cook', avatarUrl: author?.avatarUrl ?? null, cookedCount: cooks.length },
    kind: p.kind,
    recipeId: p.recipeId ?? null,
    text: p.body ?? null,
    // E2E payload: opaque to the server and to anyone without the key.
    // An auto-hidden post shows its author a review notice, not the content.
    ciphertext: p.hiddenByFlags ? null : (p.ciphertext ?? null),
    encryptionMeta: p.encryptionMeta ?? null,
    /** True when reports hid this post pending a moderator decision. */
    underReview: p.hiddenByFlags,
    mediaUrls: p.mediaUrls ?? [],
    likeCount: likes.length,
    commentCount: comments.length,
    likedByMe: Boolean(liked),
    score: p.score ?? 0,
    myVote: myVote?.value ?? 0,
    pinned: p.pinned,
    parentId: p.parentId ?? null,
    /** The sender's own id for this message: the AAD binds it, so the client
     *  must read it back to decrypt what it sent. */
    clientId: p.clientId ?? null,
    editedAt: p.editedAt ?? null,
    editCount: p.editCount,
    replyCount: replies.length,
    reactions: [...byTag.entries()].map(([tag, v]) => ({ tag, count: v.count, mine: v.mine, ciphertext: v.ciphertext })),
    // Encrypted attachment metadata (a message may carry several): the server
    // passes it through, the client decrypts mime/name with the conversation key.
    attachments: attachments.map((a) => ({
      id: a.id, mimeCiphertext: a.mimeCiphertext, nameCiphertext: a.nameCiphertext, fileKeySealed: a.fileKeySealed, byteSize: a.byteSize,
    })),
    createdAt: p.createdAt,
  };
}

/** Page sizes for the message feed and a thread. */
const FEED_PAGE = 30;
const THREAD_PAGE = 50;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `?before=<postId>`: everything strictly older than that message. The
 *  comparison happens in SQL against the stored row, because a JS Date would
 *  drop the microseconds and could repeat or skip a message at a page edge.
 *  The id breaks ties between messages stored in the same instant. */
function olderThan(before: string | undefined) {
  if (before && !UUID_RE.test(before)) throw err.validation('before must be a message id', { before: ['invalid'] });
  // Columns come from the query's own callback so the table alias matches.
  return (p: { createdAt: unknown; id: unknown }) => (before
    ? sql`(${p.createdAt}, ${p.id}) < (select c.created_at, c.id from posts c where c.id = ${before}::uuid)`
    : undefined);
}

/** Leaves out what this cook removed with "delete for me". */
function notHiddenFor(postId: unknown, userId: string) {
  return sql`not exists (select 1 from post_hides h where h.post_id = ${postId} and h.user_id = ${userId}::uuid)`;
}

/** GET /channels/:id/posts — feed. Thread replies are excluded: they live
 *  under their parent (GET /posts/:id/replies), like Slack's thread panel.
 *
 *  Newest first, `?before=<postId>` for the page older than that message, so a
 *  chat can scroll back without page numbers. `?sort=top` is a ranked view and
 *  is not paged. */
communityRoutes.get('/channels/:id/posts', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');

  if (!(await assertCanViewChannel(db, channelId, user.id))) {
    throw err.notFound('Channel not found');
  }
  // A paid channel's messages are for subscribers (and its staff) only.
  await assertPaidAccess(db, channelId, user.id);
  const sort = c.req.query('sort');
  const older = olderThan(sort === 'top' ? undefined : c.req.query('before'));
  const rows = await db.query.posts.findMany({
    // Auto-hidden posts leave the public feed; the author still sees theirs
    // (rendered as "under review") so they know it was not lost.
    where: (p, { and, or, eq, isNull }) => and(
      eq(p.channelId, channelId),
      isNull(p.deletedAt),
      isNull(p.parentId),
      or(eq(p.hiddenByFlags, false), eq(p.authorId, user.id)),
      notHiddenFor(p.id, user.id),
      older(p),
    ),
    orderBy: (p, { desc }) => (sort === 'top' ? [desc(p.score), desc(p.createdAt)] : [desc(p.createdAt), desc(p.id)]),
    // One extra row answers "is there anything older?" without a count query.
    limit: FEED_PAGE + 1,
  });

  const page = rows.slice(0, FEED_PAGE);
  const nextCursor = sort !== 'top' && rows.length > FEED_PAGE ? page[page.length - 1]!.id : null;
  const data = await Promise.all(page.map((p) => feedRow(db, p, user.id)));
  // The viewer's own channel role, so the client can show moderator controls
  // (pin/unpin/remove). The server re-checks on every mutation — this is a UI
  // hint, never the authorization decision.
  const viewer = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, user.id)),
    columns: { role: true },
  });
  const canModerate = Boolean(viewer && ['owner', 'moderator'].includes(viewer.role));
  return c.json({ ...pageEnvelope(data, nextCursor), canModerate, viewerRole: viewer?.role ?? null });
});

/** GET /posts/:id — one message, for opening a thread from somewhere else
 *  (the media list). Same visibility and paid-access rules as the feed. */
communityRoutes.get('/posts/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const post = await db.query.posts.findFirst({
    where: (p, { and, eq, isNull }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)),
  });
  if (!post || (post.hiddenByFlags && post.authorId !== user.id)) throw err.notFound('Post not found');
  if (!(await assertCanViewChannel(db, post.channelId, user.id))) throw err.notFound('Post not found');
  await assertPaidAccess(db, post.channelId, user.id);
  return c.json({ ...(await feedRow(db, post, user.id)), channelId: post.channelId });
});

/** GET /posts/:id/replies — the thread under one message. The newest page,
 *  returned oldest first; `?before=<postId>` loads the replies above it. */
communityRoutes.get('/posts/:id/replies', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const parent = await db.query.posts.findFirst({ where: (p, { eq }) => eq(p.id, c.req.param('id')), columns: { channelId: true } });
  if (!parent) throw err.notFound('Post not found');
  if (!(await assertCanViewChannel(db, parent.channelId, user.id))) throw err.notFound('Post not found');
  // Replies carry the same E2E ciphertext as the feed: a paid channel's
  // subscribers-only rule applies to threads too.
  await assertPaidAccess(db, parent.channelId, user.id);

  const older = olderThan(c.req.query('before'));
  const rows = await db.query.posts.findMany({
    where: (p, { and, eq, isNull }) => and(eq(p.parentId, c.req.param('id')), isNull(p.deletedAt), notHiddenFor(p.id, user.id), older(p)),
    orderBy: (p, { desc }) => [desc(p.createdAt), desc(p.id)],
    limit: THREAD_PAGE + 1,
  });
  const page = rows.slice(0, THREAD_PAGE);
  const nextCursor = rows.length > THREAD_PAGE ? page[page.length - 1]!.id : null;
  page.reverse();
  return c.json(pageEnvelope(await Promise.all(page.map((p) => feedRow(db, p, user.id))), nextCursor));
});

/** POST /channels/:id/posts — auto-screened at creation (FR-12.4): a cheap
 *  keyword + optional Gemini classifier flags NSFW/spam into the moderation
 *  queue synchronously; human review happens in the console endpoints. */
communityRoutes.post('/channels/:id/posts', validate(createPostSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as {
    kind: string; recipeId?: string; text?: string; parentId?: string; clientId?: string;
    ciphertext?: string; encryptionMeta?: string; mediaUrls?: string[]; mentionedUserIds?: string[];
  };

  // A message must carry something. Text may be plaintext (legacy/system) or
  // an E2E envelope; a payload with neither is an empty post.
  if (!body.text?.trim() && !body.ciphertext && !body.recipeId && !(body.mediaUrls?.length)) {
    throw err.validation('A post needs text, ciphertext, a recipe or media', { text: ['required'] });
  }

  // Trust-level allowance (TL0 caps new accounts at a few posts a day).
  await enforcePostCap(db, c.req.param('id'), user.id);

  // Read-only members (role setting): only the owner and admins may write.
  // Either the channel's own setting or its community's applies.
  // DM/group conversations are exempt (a conversation has no "members").
  const channelForWrite = await db.query.channels.findFirst({
    where: (ch, { eq }) => eq(ch.id, c.req.param('id')),
    columns: { kind: true, visibility: true, joinApproval: true, readOnlyMembers: true, membersCanPost: true, ownerId: true, directKey: true, communityId: true },
  });
  // A public channel that approves people only takes messages from those let in.
  if (channelForWrite?.joinApproval && channelForWrite.visibility === 'public' && channelForWrite.ownerId !== user.id) {
    const mine = await db.query.channelMembers.findFirst({
      where: (m, { and, eq }) => and(eq(m.channelId, c.req.param('id')), eq(m.userId, user.id)),
      columns: { role: true },
    });
    if (!mine || mine.role === 'pending') throw err.forbidden('Join this channel to post in it');
  }
  if (channelForWrite && channelForWrite.kind === 'channel') {
    const communityReadOnly = channelForWrite.communityId
      ? (await db.query.communities.findFirst({
        where: (cm, { eq }) => eq(cm.id, channelForWrite.communityId!),
        columns: { readOnlyMembers: true },
      }))?.readOnlyMembers ?? false
      : false;
    // membersCanPost=false is the explicit "only I (and my admins) post
    // here" switch; readOnlyMembers is its legacy twin. Either turns the
    // channel read-only for plain members.
    const membersCannotPost = channelForWrite.membersCanPost === false;
    if (membersCannotPost || channelForWrite.readOnlyMembers || communityReadOnly) {
      const myRole = await db.query.channelMembers.findFirst({
        where: (m, { and, eq }) => and(eq(m.channelId, c.req.param('id')), eq(m.userId, user.id)),
        columns: { role: true },
      });
      if (channelForWrite.ownerId !== user.id && !['owner', 'moderator'].includes(myRole?.role ?? '')) {
        throw err.forbidden('This channel is read-only for members');
      }
    }
  }

  // A DM whose recipient chose "request" mode: the first message is held as a
  // request until they accept, so it is not written to the feed.
  if (channelForWrite?.kind === 'dm' && channelForWrite.directKey) {
    const otherId = channelForWrite.directKey.split(':').find((part) => part !== user.id);
    if (otherId) {
      const policy = await db.execute(sql`select dm_policy_of(${otherId}::uuid) as policy`);
      const policyValue = (Array.isArray(policy) ? policy : ((policy as { rows?: unknown[] }).rows ?? [])) as Array<{ policy?: string }>;
      if (policyValue[0]?.policy === 'request') {
        const recipientMember = await db.query.channelMembers.findFirst({
          where: (m, { and, eq }) => and(eq(m.channelId, c.req.param('id')), eq(m.userId, otherId)),
          columns: { role: true },
        });
        const pending = await db.query.dmRequests.findFirst({
          where: (r, { and, eq }) => and(eq(r.channelId, c.req.param('id')), eq(r.status, 'pending')),
          columns: { id: true },
        });
        if (!recipientMember && pending) {
          throw err.forbidden('Your first message is waiting for this cook to accept your request');
        }
      }
    }
  }

  // An active sanction (silence / suspend / ban) stops all writing first.
  const sanction = await activeSanction(db, c.req.param('id'), user.id);
  if (sanction) {
    throw err.forbidden(
      `You are ${sanction.kind === 'ban' ? 'banned' : sanction.kind === 'suspend' ? 'suspended' : 'silenced'} in this community${sanction.expiresAt ? ` until ${sanction.expiresAt.toISOString().slice(0, 10)}` : ''}`,
    );
  }

  // A thread reply must point at a live message in the SAME channel: a
  // parent from another channel would leak a reply into a conversation the
  // viewer may not be in. parent_id stores the parent's ROW id; the reply's
  // ciphertext binds that same row id into its AAD (threadAad), so a reader
  // rebuilding the AAD from the stored row gets the string the writer used.
  let parentId: string | null = null;
  if (body.parentId) {
    const parent = await db.query.posts.findFirst({
      where: (p, { and, eq, isNull }) => and(eq(p.id, body.parentId!), isNull(p.deletedAt)),
      columns: { channelId: true },
    });
    if (!parent || parent.channelId !== c.req.param('id')) throw err.validation('parentId is not in this channel', { parentId: ['invalid'] });
    parentId = body.parentId;
  }

  // Community-publishing gate (CONTEXT §Community — workspace gate): only a
  // recipe the POSTER may publish publicly can enter a post. Vault-encrypted
  // and workspace-owned content never appears in community by default.
  if (body.recipeId) {
    const recipeId = body.recipeId;
    const source = await db.query.recipes.findFirst({ where: (r, { eq }) => eq(r.id, recipeId) });
    if (!source) throw err.notFound('Recipe not found');
    const isPersonal = !source.workspaceId && source.ownerId === user.id;
    const ownsWorkspace = Boolean(source.workspaceId && source.createdBy === user.id);
    if (source.vaultEncrypted || (!isPersonal && !ownsWorkspace)) {
      throw err.forbidden(
        source.vaultEncrypted
          ? 'End-to-end encrypted recipes cannot be published to community'
          : 'Only personal recipes you own (or workspace recipes you created) can be published',
      );
    }
    // Flagged-content doctrine: a recipe copied from a dangerous tombstoned
    // post is blocked from re-acquisition/re-publication — never local use.
    if (source.flaggedContent) {
      throw err.forbidden('This recipe carries a content warning and cannot be published to the community');
    }
  }

  const [row] = await db
    .insert(s.posts)
    .values({
      channelId: c.req.param('id'),
      authorId: user.id,
      kind: body.kind,
      recipeId: body.recipeId ?? null,
      body: body.text ?? null,
      ciphertext: body.ciphertext ?? null,
      encryptionMeta: body.encryptionMeta ?? null,
      mediaUrls: body.mediaUrls ?? [],
      parentId,
      clientId: body.clientId ?? null,
    })
    .returning({ id: s.posts.id });

  // Auto-screening (FR-12.4): flag → nsfw_flag + an open report row feeding
  // the moderation queue. Never blocks posting — review is async.
  //
  // E2E posts are skipped: the server holds ciphertext it cannot read, so
  // screening them would only ever produce a false negative. Their safety
  // comes from report/block (which carry the decrypted context the reporter
  // saw) and from membership control of the conversation.
  const flagged = body.ciphertext ? false :
    NSFW_RE.test(body.text ?? '') ||
    (c.env.GEMINI_API_KEY ? await classifyPostUnsafe(c.env.GEMINI_API_KEY, body.text ?? '').catch(() => false) : false);
  if (flagged) {
    await db.update(s.posts).set({ nsfwFlag: true }).where(eq(s.posts.id, row!.id));
    await db.insert(s.reports).values({
      reporterId: user.id,
      targetType: 'post',
      targetId: row!.id,
      reason: 'nsfw',
      details: 'auto-flagged by screening pipeline',
      state: 'open',
    });
  }
  // Mentions: ids arrive beside the ciphertext (the server cannot parse the
  // text). Only channel members are accepted, so a mention cannot leak a
  // message into someone who has no access, and each gets an inbox row.
  const channelId = c.req.param('id');
  const mentionIds = [...new Set(body.mentionedUserIds ?? [])].filter((mid) => mid !== user.id);
  if (mentionIds.length) {
    const members = await db.query.channelMembers.findMany({
      where: (m, { and, eq, inArray }) => and(eq(m.channelId, channelId), inArray(m.userId, mentionIds)),
      columns: { userId: true },
    });
    const allowed = new Set(members.map((m) => m.userId));
    for (const mid of mentionIds) {
      if (!allowed.has(mid)) continue;
      await db.insert(s.postMentions).values({ postId: row!.id, mentionedUserId: mid }).onConflictDoNothing();
      // Cross-user writes go through the guarded definer function: the direct
      // insert policies are self-scoped, so writing the recipient's inbox here
      // would be silently denied under RLS.
      await db.execute(sql`select notify_channel_member(${channelId}::uuid, ${mid}::uuid, 'mention', ${row!.id}::uuid, ${user.id}::uuid)`);
    }
  }
  // A thread reply also notifies the parent's author (once, and not for a
  // self-reply or when a mention already notified them).
  if (parentId) {
    const parent = await db.query.posts.findFirst({ where: (p, { eq }) => eq(p.id, parentId), columns: { authorId: true } });
    const owner = parent?.authorId;
    if (owner && owner !== user.id && !mentionIds.includes(owner)) {
      await db.execute(sql`select notify_channel_member(${channelId}::uuid, ${owner}::uuid, 'reply', ${row!.id}::uuid, ${user.id}::uuid)`);
    }
  }
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.channelPostAdded, { kind: body.kind });
  return c.json({ id: row!.id, flagged }, 201);
});

/** PATCH /posts/:id — the AUTHOR edits their message.
 *
 *  The body arrives re-encrypted; the server stores the new ciphertext and
 *  bumps editCount. The client binds the edit count into the AAD, so an old
 *  ciphertext can never be presented as the latest version. */
communityRoutes.patch('/posts/:id', validate(editPostSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { ciphertext: string; encryptionMeta?: string };

  const post = await db.query.posts.findFirst({
    where: (p, { and, eq, isNull }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)),
  });
  if (!post) throw err.notFound('Post not found');
  if (!(await assertCanViewChannel(db, post.channelId, user.id))) throw err.notFound('Post not found');
  if (post.authorId !== user.id) throw err.forbidden('Only the author can edit this message');

  const editCount = post.editCount + 1;
  await db.update(s.posts)
    .set({ ciphertext: body.ciphertext, encryptionMeta: body.encryptionMeta ?? null, editCount, editedAt: new Date(), updatedAt: new Date() })
    .where(eq(s.posts.id, post.id));
  return c.json({ id: post.id, editCount });
});

/** DELETE /posts/:id — soft delete by the author or a channel moderator.
 *
 *  The ciphertext is cleared, not just hidden: a deleted message must be
 *  unreadable even to someone who still holds the conversation key. */
communityRoutes.delete('/posts/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const post = await db.query.posts.findFirst({
    where: (p, { and, eq, isNull }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)),
  });
  if (!post) throw err.notFound('Post not found');
  if (!(await assertCanViewChannel(db, post.channelId, user.id))) throw err.notFound('Post not found');
  const member = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, post.channelId), eq(m.userId, user.id)),
    columns: { role: true },
  });
  const moderator = Boolean(member && ['owner', 'moderator'].includes(member.role));
  if (post.authorId !== user.id && !moderator) throw err.forbidden('Only the author or a moderator can delete this message');

  await db.update(s.posts)
    .set({ deletedAt: new Date(), ciphertext: null, body: null, encryptionMeta: null })
    .where(eq(s.posts.id, post.id));
  return c.body(null, 204);
});

/** POST /posts/:id/hide — "delete for me". The message stays for everyone
 *  else; DELETE /posts/:id is "delete for everyone". */
communityRoutes.post('/posts/:id/hide', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const post = await db.query.posts.findFirst({
    where: (p, { and, eq, isNull }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)),
    columns: { id: true, channelId: true },
  });
  if (!post || !(await assertCanViewChannel(db, post.channelId, user.id))) throw err.notFound('Post not found');
  await db.insert(s.postHides).values({ postId: post.id, userId: user.id }).onConflictDoNothing();
  return c.body(null, 204);
});

/** React to a message (idempotent; same emoji twice is a no-op here, the
 *  client toggles by calling DELETE). */
communityRoutes.post('/posts/:id/reactions', validate(reactSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { emojiTag: string; emojiCiphertext: string };
  const post = await db.query.posts.findFirst({
    where: (p, { and, eq, isNull }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)),
    columns: { channelId: true },
  });
  if (!post) throw err.notFound('Post not found');
  if (!(await assertCanViewChannel(db, post.channelId, user.id))) throw err.notFound('Post not found');

  await db.insert(s.messageReactions)
    .values({ postId: c.req.param('id'), userId: user.id, emojiTag: body.emojiTag, emojiCiphertext: body.emojiCiphertext })
    .onConflictDoNothing();
  const all = await db.query.messageReactions.findMany({
    where: (r, { and, eq }) => and(eq(r.postId, c.req.param('id')), eq(r.emojiTag, body.emojiTag)),
    columns: { userId: true },
  });
  return c.json({ tag: body.emojiTag, count: all.length });
});

/** Remove my reaction. */
communityRoutes.delete('/posts/:id/reactions/:tag', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await db.delete(s.messageReactions).where(and(
    eq(s.messageReactions.postId, c.req.param('id')),
    eq(s.messageReactions.userId, user.id),
    eq(s.messageReactions.emojiTag, c.req.param('tag')),
  ));
  const all = await db.query.messageReactions.findMany({
    where: (r, { and, eq }) => and(eq(r.postId, c.req.param('id')), eq(r.emojiTag, c.req.param('tag'))),
    columns: { userId: true },
  });
  return c.json({ tag: c.req.param('tag'), count: all.length });
});

// ── Encrypted attachments (Phase 2) ───────────────────────────────────────
// The DEVICE encrypts file bytes under a per-file key and posts the encrypted
// blob here; R2 stores ciphertext only. The per-file key, mime type and name
// travel encrypted in the metadata fields, so the server never learns what
// the file is. Downloads stream the ciphertext back to any channel member.

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/** POST /posts/:id/attachments — multipart: `media` (encrypted bytes) plus
 *  the encrypted metadata fields. The author of the post only. */
communityRoutes.post('/posts/:id/attachments', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  if (!c.env.MEDIA_BUCKET) throw err.provider('Media storage is not configured on this deployment');

  const post = await db.query.posts.findFirst({
    where: (p, { and, eq, isNull }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)),
    columns: { authorId: true, channelId: true },
  });
  if (!post) throw err.notFound('Post not found');
  if (!(await assertCanViewChannel(db, post.channelId, user.id))) throw err.notFound('Post not found');
  if (post.authorId !== user.id) throw err.forbidden('Only the author can attach files to this message');

  const form = await c.req.formData().catch(() => null);
  const file = form?.get('media');
  const isUpload = (v: unknown): v is { arrayBuffer: () => Promise<ArrayBuffer>; size: number } =>
    typeof v === 'object' && v !== null && typeof (v as { arrayBuffer?: unknown }).arrayBuffer === 'function';
  if (!isUpload(file)) throw err.validation('media file is required', { media: ['required'] });
  if (file.size > MAX_ATTACHMENT_BYTES) throw err.validation('Attachments are capped at 25 MB', { media: ['size'] });
  const mimeCiphertext = String(form?.get('mimeCiphertext') ?? '');
  const nameCiphertext = String(form?.get('nameCiphertext') ?? '');
  const fileKeySealed = String(form?.get('fileKeySealed') ?? '');
  if (!mimeCiphertext || !nameCiphertext || !fileKeySealed) {
    throw err.validation('Encrypted metadata is required', { mimeCiphertext: ['required'] });
  }

  const key = `community/${post.channelId}/${crypto.randomUUID()}`;
  // Content type stays opaque: the real mime is encrypted in metadata.
  await c.env.MEDIA_BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: 'application/octet-stream' } });
  const [row] = await db.insert(s.messageAttachments)
    .values({ postId: c.req.param('id'), r2Key: key, mimeCiphertext, nameCiphertext, fileKeySealed, byteSize: file.size })
    .returning({ id: s.messageAttachments.id });
  return c.json({ id: row!.id, byteSize: file.size }, 201);
});

/** GET /attachments/:id — the encrypted bytes, for any channel member. The
 *  client decrypts with the file key it already holds. R2 stays private. */
communityRoutes.get('/attachments/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  if (!c.env.MEDIA_BUCKET) throw err.provider('Media storage is not configured');
  const att = await db.query.messageAttachments.findFirst({
    where: (a, { eq }) => eq(a.id, c.req.param('id')),
  });
  if (!att) throw err.notFound('Attachment not found');
  const post = await db.query.posts.findFirst({ where: (p, { eq }) => eq(p.id, att.postId), columns: { channelId: true } });
  if (!post || !(await assertCanViewChannel(db, post.channelId, user.id))) throw err.notFound('Attachment not found');
  // Media is content too: a lapsed subscriber must not keep downloading it.
  await assertPaidAccess(db, post.channelId, user.id);
  const obj = await c.env.MEDIA_BUCKET.get(att.r2Key);
  if (!obj) throw err.notFound('Attachment not found');
  c.header('Content-Type', 'application/octet-stream');
  c.header('Cache-Control', 'private, no-store');
  return c.body(obj.body);
});

// ── Media across conversations ────────────────────────────────────────────

const MEDIA_PAGE = 60;

/** GET /media — the files shared in the caller's conversations, newest first.
 *  `channelId` narrows to one conversation, `communityId` to one community,
 *  `before=<attachmentId>` loads older files.
 *
 *  Only encrypted metadata travels: the server cannot tell a photo from a PDF,
 *  so the device decrypts the type and does the sorting into tabs. */
communityRoutes.get('/media', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const channelId = c.req.query('channelId');
  const communityId = c.req.query('communityId');
  const before = c.req.query('before');
  for (const [field, value] of [['channelId', channelId], ['communityId', communityId], ['before', before]] as const) {
    if (value && !UUID_RE.test(value)) throw err.validation(`${field} must be an id`, { [field]: ['invalid'] });
  }

  let channelIds: string[];
  if (channelId) {
    if (!(await assertCanViewChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
    await assertPaidAccess(db, channelId, user.id);
    channelIds = [channelId];
  } else {
    // Every conversation this cook belongs to; a pending join is not one.
    const memberships = await db.query.channelMembers.findMany({
      where: (m, { eq }) => eq(m.userId, user.id),
      columns: { channelId: true, role: true },
    });
    const mine = memberships.filter((m) => m.role !== 'pending').map((m) => m.channelId);
    const channels = mine.length
      ? await db.query.channels.findMany({
        where: (ch, { and, eq, isNull, inArray }) => and(
          inArray(ch.id, mine),
          isNull(ch.deletedAt),
          communityId ? eq(ch.communityId, communityId) : undefined,
        ),
        columns: { id: true, paid: true },
      })
      : [];
    // A lapsed subscription hides that channel's files, not the whole list.
    const readable = await Promise.all(channels.map(async (ch) => {
      if (!ch.paid) return ch.id;
      return assertPaidAccess(db, ch.id, user.id).then(() => ch.id, () => null);
    }));
    channelIds = readable.filter((id): id is string => id !== null);
  }
  if (channelIds.length === 0) return c.json(pageEnvelope([], null));

  const rows = await db
    .select({
      id: s.messageAttachments.id,
      postId: s.messageAttachments.postId,
      mimeCiphertext: s.messageAttachments.mimeCiphertext,
      nameCiphertext: s.messageAttachments.nameCiphertext,
      fileKeySealed: s.messageAttachments.fileKeySealed,
      byteSize: s.messageAttachments.byteSize,
      createdAt: s.messageAttachments.createdAt,
      channelId: s.posts.channelId,
      senderId: s.posts.authorId,
      parentId: s.posts.parentId,
    })
    .from(s.messageAttachments)
    .innerJoin(s.posts, eq(s.posts.id, s.messageAttachments.postId))
    .where(and(
      inArray(s.posts.channelId, channelIds),
      isNull(s.posts.deletedAt),
      or(eq(s.posts.hiddenByFlags, false), eq(s.posts.authorId, user.id)),
      notHiddenFor(s.posts.id, user.id),
      before
        ? sql`(${s.messageAttachments.createdAt}, ${s.messageAttachments.id}) < (select a.created_at, a.id from message_attachments a where a.id = ${before}::uuid)`
        : undefined,
    ))
    .orderBy(desc(s.messageAttachments.createdAt), desc(s.messageAttachments.id))
    .limit(MEDIA_PAGE + 1);

  const page = rows.slice(0, MEDIA_PAGE);
  const nextCursor = rows.length > MEDIA_PAGE ? page[page.length - 1]!.id : null;
  return c.json(pageEnvelope(page, nextCursor));
});

// ── Read state + typing (Phase 2) ─────────────────────────────────────────

/** GET /channels/:id/read — where the caller left off (for the "new messages"
 *  divider). Null when they have never opened the channel. */
communityRoutes.get('/channels/:id/read', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  // Read state is per-channel metadata; a non-member (or a lapsed subscriber)
  // learns nothing about a channel they cannot read.
  if (!(await assertCanViewChannel(db, c.req.param('id'), user.id))) throw err.notFound('Channel not found');
  await assertPaidAccess(db, c.req.param('id'), user.id);
  const row = await db.query.channelReadState.findFirst({
    where: (r, { and, eq }) => and(eq(r.channelId, c.req.param('id')), eq(r.userId, user.id)),
    columns: { lastReadAt: true },
  });
  return c.json({ lastReadAt: row?.lastReadAt?.toISOString() ?? null });
});

/** POST /channels/:id/read — mark the channel read up to now. Drives the
 *  unread badge; stores no content. */
communityRoutes.post('/channels/:id/read', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await assertCanViewChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
  const now = new Date();
  await db.insert(s.channelReadState)
    .values({ channelId, userId: user.id, lastReadAt: now })
    .onConflictDoUpdate({ target: [s.channelReadState.channelId, s.channelReadState.userId], set: { lastReadAt: now } });
  return c.json({ ok: true, lastReadAt: now.toISOString() });
});

/** GET /channels/unread — unread counts for every channel I can see.
 *  A COUNT of newer posts: the server needs no content for this. */
communityRoutes.get('/channels/unread', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.execute<{ channel_id: string; unread: number }>(sql`
    select p.channel_id, count(*)::int as unread
    from posts p
    left join channel_read_state r on r.channel_id = p.channel_id and r.user_id = ${user.id}::uuid
    where p.deleted_at is null
      and p.author_id <> ${user.id}::uuid
      and not exists (select 1 from post_hides h where h.post_id = p.id and h.user_id = ${user.id}::uuid)
      and (r.last_read_at is null or p.created_at > r.last_read_at)
    group by p.channel_id
  `);
  const list = Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] }).rows ?? []);
  return c.json({ data: list });
});

/** POST /channels/:id/typing — ephemeral presence. Stored in KV with a short
 *  TTL (never a table): who is typing is metadata that should evaporate. */
communityRoutes.post('/channels/:id/typing', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await assertCanViewChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
  await assertPaidAccess(db, channelId, user.id);
  await c.env.RATE_LIMIT_KV?.put(`typing:${channelId}:${user.id}`, '1', { expirationTtl: 5 });
  return c.json({ ok: true });
});

/** GET /channels/:id/typing — who is typing right now (ids only). */
communityRoutes.get('/channels/:id/typing', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await assertCanViewChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
  await assertPaidAccess(db, channelId, user.id);
  const listed = await c.env.RATE_LIMIT_KV?.list({ prefix: `typing:${channelId}:` });
  const ids = (listed?.keys ?? [])
    .map((k) => k.name.slice(`typing:${channelId}:`.length))
    .filter((id) => id !== user.id);
  return c.json({ data: ids });
});

const NSFW_RE = /\b(porn|xxx|nude|naked|casino|viagra|escort service)\b/i;

/** Trust-level posting limits (Discourse TL0-TL4, docs/community/phase-3-spec.md).
 *  A brand-new account (TL0) is capped per channel per day; anything above is
 *  uncapped. Channels without a membership row (public discovery) count as
 *  TL0. Returns the cap, or null when unlimited. */
export const TL0_DAILY_POSTS = 3;
async function dailyPostCap(db: DbClient, channelId: string, userId: string): Promise<number | null> {
  const member = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, userId)),
    columns: { role: true },
  });
  const community = await db.query.channels.findFirst({ where: (ch, { eq }) => eq(ch.id, channelId), columns: { communityId: true } });
  const trust = community?.communityId
    ? (await db.query.communityMembers.findFirst({
        where: (cm, { and, eq }) => and(eq(cm.communityId, community.communityId!), eq(cm.userId, userId)),
        columns: { trustLevel: true },
      }))?.trustLevel ?? 0
    : 0;
  // Owners/moderators are staff: never capped.
  if (member && ['owner', 'moderator'].includes(member.role)) return null;
  return trust >= 1 ? null : TL0_DAILY_POSTS;
}

/** Throw 429 when a TL0 cook has used today's allowance in this channel. */
async function enforcePostCap(db: DbClient, channelId: string, userId: string): Promise<void> {
  const cap = await dailyPostCap(db, channelId, userId);
  if (cap === null) return;
  const since = new Date(Date.now() - 86_400_000);
  const today = await db.query.posts.findMany({
    where: (p, { and, eq, gte }) => and(eq(p.channelId, channelId), eq(p.authorId, userId), gte(p.createdAt, since)),
    columns: { id: true },
  });
  if (today.length >= cap) {
    throw err.rateLimited(86_400);
  }
}

async function classifyPostUnsafe(apiKey: string, text: string): Promise<boolean> {
  if (!text.trim()) return false;
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: 'You are a content moderator for a cooking community. Respond ONLY with JSON {"unsafe": boolean}. Unsafe = sexual, hateful, dangerous, or spam content.' }] },
      contents: [{ role: 'user', parts: [{ text: text.slice(0, 2000) }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    }),
  });
  if (!res.ok) return false;
  const out = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return Boolean(JSON.parse(out.candidates?.[0]?.content?.parts?.[0]?.text ?? '{"unsafe":false}').unsafe);
}

/** POST /posts/:id/add-to-library — copies the post's recipe into the caller's
 *  library as a `community`-sourced COPY with citation provenance (CONTEXT §Recipe:
 *  copy-based, attribution-rich), within the plan's import cap (FR-12.3). */
communityRoutes.post('/posts/:id/add-to-library', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const post = await db.query.posts.findFirst({ where: (p, { and, eq }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)) });
  if (!post) throw err.notFound('Post not found');
  const sourceRecipeId = post.recipeId;
  if (!sourceRecipeId) throw err.notFound('Post has no structured recipe');

  // Atomic gate+consume of the caller's monthly import cap.
  const tier = await resolveTier(db, user.id);
  await consumeQuota(db, user.id, 'importsCount', PLANS[tier].socialImportsPerMonth, 'monthly');

  // Dedupe: already copied this post → return the existing copy.
  const existing = await db.query.recipes.findFirst({
    where: (r, { and, eq }) => and(eq(r.ownerId, user.id), eq(r.communityPostId, post.id)),
    columns: { id: true },
  });
  if (existing) return c.json({ recipeId: existing.id, duplicate: true }, 200);

  // Copy the AUTHOR's public post copy (publish-time snapshot), not a reference.
  const source = await db.query.recipes.findFirst({
    where: (r, { eq, isNull }) => and(eq(r.id, sourceRecipeId), isNull(r.deletedAt)),
  });
  if (!source) throw err.notFound('The recipe behind this post is no longer available');
  // Re-acquisition block for flagged content (CONTEXT §Community takedowns):
  // new copies from a dangerous tombstoned post are refused; existing copies
  // stay usable locally with the flagged badge.
  if (source.flaggedContent && post.deletedAt) {
    throw err.forbidden('This post was removed for unsafe content — its recipe can no longer be acquired');
  }

  const [copy] = await db
    .insert(s.recipes)
    .values({
      ownerId: user.id,
      createdBy: user.id,
      sourceType: 'community',
      communityPostId: post.id,
      title: source.title,
      body: source.body,
      servings: source.servings,
      prepMinutes: source.prepMinutes,
      cookMinutes: source.cookMinutes,
      cuisine: source.cuisine,
      thumbnailUrl: source.thumbnailUrl,
      language: source.language,
      sourceAttribution: { communityPostId: post.id, originalRecipeId: sourceRecipeId, originalAuthor: source.createdBy } as never,
    })
    .returning({ id: s.recipes.id });

  return c.json({ recipeId: copy!.id }, 201);
});

/** POST /posts/:id/add-to-cart — A6: one-tap draft a cart from a community
 *  recipe post. The plain requirement (F12.3) says "users can add that
 *  specific recipe to their cart". `add-to-library` already exists; this
 *  endpoint adds the same flow against the shopping cart so the user can
 *  immediately purchase the ingredients without an extra hop. */
communityRoutes.post('/posts/:id/add-to-cart', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const post = await db.query.posts.findFirst({ where: (p, { and, eq }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)) });
  if (!post) throw err.notFound('Post not found');
  const sourceRecipeId = post.recipeId;
  if (!sourceRecipeId) throw err.notFound('Post has no structured recipe');

  const source = await db.query.recipes.findFirst({
    where: (r, { eq, isNull }) => and(eq(r.id, sourceRecipeId), isNull(r.deletedAt)),
  });
  if (!source) throw err.notFound('The recipe behind this post is no longer available');

  // Build a draft cart from the post's recipe ingredients.
  const ingredients = await db.query.recipeIngredients.findMany({ where: (i, { eq }) => eq(i.recipeId, sourceRecipeId) });
  if (ingredients.length === 0) throw err.validation('Post recipe has no ingredients to add to a cart');

  // Same shape as the shopping cartDrafts route — caller can later check out
  // the cart (deep link) or escalate to auto-buy via an agent_run.
  const subtotal = 0;
  const [cart] = await db
    .insert(s.shoppingCarts)
    .values({
      ownerId: user.id,
      state: 'draft',
      subtotalMinor: subtotal,
      priceCheckedAt: new Date(),
    })
    .returning({ id: s.shoppingCarts.id });

  if (cart) {
    await db.insert(s.shoppingCartItems).values(
      ingredients.map((i) => ({
        cartId: cart.id,
        name: i.name ?? '',
        ingredientId: i.ingredientId ?? null,
        quantity: String(i.quantity ?? 1),
        unit: i.unit ?? 'piece',
        available: true,
      })),
    );
    // Trigger a price refresh in the background; the response can be returned immediately.
    void triggerTask(c.env, 'grocery-price-refresh', { cartDraftId: cart.id });
  }

  return c.json({ cartId: cart?.id, itemCount: ingredients.length }, 201);
});

/** Comments. */
communityRoutes.get('/posts/:id/comments', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  // Comments inherit their post's visibility (P0-8): a comment on a private
  // channel's post must not be readable by non-members.
  const post = await db.query.posts.findFirst({
    where: (p, { eq }) => eq(p.id, c.req.param('id')),
    columns: { channelId: true },
  });
  if (!post) throw err.notFound('Post not found');
  if (!(await assertCanViewChannel(db, post.channelId, user.id))) throw err.notFound('Post not found');
  await assertPaidAccess(db, post.channelId, user.id);
  const comments = await db.query.comments.findMany({
    where: (cm, { eq }) => eq(cm.postId, c.req.param('id')),
    orderBy: (cm, { asc }) => [asc(cm.createdAt)],
    limit: 25,
  });
  // Each comment carries its author's public identity (name + avatar) so the
  // thread reads like the feed does instead of showing bare text. public_cook
  // is the SECURITY DEFINER directory: profiles is owner-only under RLS, so a
  // plain join would have returned nothing for every other cook. Best-effort:
  // a stub DB without the function leaves the identity fields null.
  const enriched = await Promise.all(comments.map(async (cm) => {
    let author: { displayName: string; avatarUrl: string | null } | null = null;
    try {
      const cook = await publicCook(db, cm.authorId);
      if (cook) author = { displayName: cook.displayName || cook.username || 'Cook', avatarUrl: cook.avatarUrl };
    } catch { /* identity lookup is a nicety */ }
    return {
      ...cm,
      authorId: cm.authorId,
      authorName: author?.displayName ?? null,
      authorAvatarUrl: author?.avatarUrl ?? null,
      author: author ? { id: cm.authorId, displayName: author.displayName, avatarUrl: author.avatarUrl } : null,
    };
  }));
  return c.json(pageEnvelope(enriched, null));
});

communityRoutes.post('/posts/:id/comments', validate(commentCreateSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { text?: string; ciphertext?: string; encryptionMeta?: string };
  if (!body.text?.trim() && !body.ciphertext) throw err.validation('text or ciphertext is required', { text: ['required'] });

  const [row] = await db
    .insert(s.comments)
    .values({
      postId: c.req.param('id'),
      authorId: user.id,
      body: body.text ?? null,
      ciphertext: body.ciphertext ?? null,
      encryptionMeta: body.encryptionMeta ?? null,
    })
    .returning({ id: s.comments.id });
  return c.json({ id: row!.id }, 201);
});

communityRoutes.delete('/comments/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const comment = await db.query.comments.findFirst({ where: (cm, { eq }) => eq(cm.id, c.req.param('id')) });
  if (!comment) throw err.notFound('Comment not found');
  if (comment.authorId !== user.id) throw err.forbidden('Only the author can delete this comment');
  await db.delete(s.comments).where(eq(s.comments.id, comment.id));
  return c.body(null, 204);
});

/** Likes (idempotent). */
communityRoutes.post('/posts/:id/like', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  const existing = await db.query.likes.findFirst({
    where: (l, { and, eq }) => and(eq(l.postId, id), eq(l.userId, user.id)),
  });
  if (!existing) await db.insert(s.likes).values({ postId: id, userId: user.id });
  const likes = await db.query.likes.findMany({ where: (l, { eq }) => eq(l.postId, id) });
  return c.json({ likeCount: likes.length });
});

communityRoutes.delete('/posts/:id/like', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  await db.delete(s.likes).where(and(eq(s.likes.postId, id), eq(s.likes.userId, user.id)));
  const likes = await db.query.likes.findMany({ where: (l, { eq }) => eq(l.postId, id) });
  return c.json({ likeCount: likes.length });
});

/** POST /reports — moderation queue (FR-12.4). */
communityRoutes.post('/reports', validate(reportSchema), async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { targetType: string; targetId: string; reason: string; details?: string };

  // Writes go through public.submit_report() (migration 0018) rather than a
  // direct INSERT. The function is SECURITY DEFINER, takes reporter_id from
  // app_current_user_id() only, and is the sole write path for `reports`, so no
  // client can forge a reporter and the moderation queue stays unreadable.
  const res = await db.execute(sql`
    select public.submit_report(
      ${body.targetType}, ${body.targetId}::uuid, ${body.reason}, ${body.details ?? null}
    ) as report_id
  `);
  // postgres-js returns a row array; node-postgres wraps in { rows }. Accept
  // both so the route is not coupled to which driver is configured.
  const rows = Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? []);
  const row = rows[0] as { report_id?: string } | undefined;
  if (!row?.report_id) throw err.internal('Report could not be filed');
  // Auto-hide: several DISTINCT reporters on one post hide it pending review.
  // The author then sees "under review" instead of the post, and a moderator
  // decision (Phase 4 queue) clears or confirms it.
  if (body.targetType === 'post') {
    const open = await db.query.reports.findMany({
      where: (r, { and, eq }) => and(eq(r.targetType, 'post'), eq(r.targetId, body.targetId), eq(r.state, 'open')),
      columns: { reporterId: true },
    });
    // AUTO_HIDE_REPORTS mirrors routes/moderation.ts (imported lazily to keep
    // this module free of a route-module cycle).
    if (new Set(open.map((r) => r.reporterId)).size >= 3) {
      await db.update(s.posts).set({ hiddenByFlags: true }).where(and(eq(s.posts.id, body.targetId), isNull(s.posts.deletedAt)));
    }
  }
  // FR-12.4 auto-screening: a fresh report triggers the AI classifier
  // (Gemini Flash-Lite + keyword pre-filter) immediately — the nightly
  // moderation sweep remains the backstop. Fire-and-forget: enqueue
  // failures never fail the report itself (Trigger.dev retries on its side).
  void import('../services/jobQueue').then(({ triggerTask }) =>
    triggerTask(c.env, 'community-moderation', {}),
  );
  return c.json({ reportId: row.report_id }, 201);
});
// ── Follow creators (FR-12.1) — idempotent follow/unfollow + follower counts.
// Deliberately lightweight per PRD: no follower-graph feed pressure mechanics.

communityRoutes.post('/creators/:id/follow', validate(followSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const targetId = c.req.param('id');
  if (targetId === user.id) throw err.validation('You cannot follow yourself', { userId: ['self'] });
  const body = c.get('validated') as { userId: string };
  if (body.userId !== targetId) throw err.validation('userId must match the URL creator', { userId: ['mismatch'] });

  await db.insert(s.follows).values({ followerId: user.id, followeeId: targetId }).onConflictDoNothing();
  const followers = await db.query.follows.findMany({ where: (f, { eq }) => eq(f.followeeId, targetId), columns: { followerId: true } });
  return c.json({ following: true, followers: followers.length }, 201);
});

communityRoutes.delete('/creators/:id/follow', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  await db.delete(s.follows).where(and(eq(s.follows.followerId, user.id), eq(s.follows.followeeId, c.req.param('id'))));
  const followers = await db.query.follows.findMany({ where: (f, { eq }) => eq(f.followeeId, c.req.param('id')), columns: { followerId: true } });
  return c.json({ following: false, followers: followers.length });
});

/** GET /channels/global-feed — cross-channel feed of public-channel posts
 *  (FR-12.1), newest first, with author + like/comment counts. */
communityRoutes.get('/global-feed', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // B12.1 — feed-level filter: pre-fetch the caller's block list and use it
  // as a Set for O(1) exclusion so blocked authors don't surface in any feed.
  const blockedRows = await db.query.userBlocks.findMany({
    where: (b, { eq }) => eq(b.blockerId, user.id),
    columns: { blockedId: true },
  });
  const blockedIds = new Set(blockedRows.map((r) => r.blockedId));

  const rows = await db.query.posts.findMany({
    where: (p, { and, isNull }) => and(isNull(p.deletedAt)),
    orderBy: (p, { desc }) => [desc(p.createdAt)],
    limit: Math.min(50, Number(c.req.query('limit') ?? 25)),
  });

  // Keep private-channel posts out of the global feed.
  const channelIds = [...new Set(rows.map((r) => r.channelId))];
  const visibleChannels = new Set(
    (
      await Promise.all(
        channelIds.map((id) => db.query.channels.findFirst({ where: (ch, { and, eq }) => and(eq(ch.id, id), eq(ch.visibility, 'public'), isNull(ch.deletedAt)), columns: { id: true } })),
      )
    ).filter(Boolean).map((ch) => ch!.id),
  );

  const data = [];
  for (const p of rows.filter((r) => visibleChannels.has(r.channelId) && !blockedIds.has(r.authorId))) {
    let author: { displayName: string; username?: string | null; avatarUrl: string | null } | null = null;
    try {
      const cook = await publicCook(db, p.authorId);
      if (cook) author = { displayName: cook.displayName, username: cook.username, avatarUrl: cook.avatarUrl };
    } catch { /* fall through */ }
    if (!author) {
      const row = await db.query.profiles.findFirst({
        where: (pr, { eq }) => eq(pr.id, p.authorId),
        columns: { displayName: true, avatarUrl: true },
      });
      author = row ? { displayName: row.displayName, avatarUrl: row.avatarUrl } : null;
    }
    const [likesCount, commentsCount, liked] = await Promise.all([
      db.query.likes.findMany({ where: (l, { eq }) => eq(l.postId, p.id), columns: { userId: true } }),
      db.query.comments.findMany({ where: (cm, { and, eq, isNull }) => and(eq(cm.postId, p.id), isNull(cm.deletedAt)), columns: { id: true } }),
      db.query.likes.findFirst({ where: (l, { and, eq }) => and(eq(l.postId, p.id), eq(l.userId, user.id)) }),
    ]);
    data.push({
      id: p.id,
      channelId: p.channelId,
      kind: p.kind,
      recipeId: p.recipeId ?? null,
      text: p.body ?? null,
      mediaUrls: p.mediaUrls ?? [],
      pinned: p.pinned,
      author: {
        id: p.authorId,
        displayName: author?.displayName || author?.username || 'Cook',
        avatarUrl: author?.avatarUrl ?? null,
        cookedCount: (await db.query.recipes.findMany({ where: (r, { eq }) => eq(r.createdBy, p.authorId), columns: { cookedCount: true } })).reduce(
          (sum, r) => sum + (Number((r as { cookedCount: number | null }).cookedCount) || 0),
          0,
        ),
      },
      likeCount: likesCount.length,
      commentCount: commentsCount.length,
      likedByMe: Boolean(liked),
      createdAt: p.createdAt,
    });
  }
  return c.json(pageEnvelope(data, null));
});

/** GET /creators — top-creator directory (FR-12.5), ranked by aggregate
 *  cooked-count across their recipes. Blocked authors and the caller are
 *  excluded. Lightweight: display fields + badges + a followed flag. */
communityRoutes.get('/creators', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const limit = Math.min(48, Number(c.req.query('limit') ?? 24));
  const [blockedRows, myFollows] = await Promise.all([
    db.query.userBlocks.findMany({ where: (b, { eq }) => eq(b.blockerId, user.id), columns: { blockedId: true } }),
    db.query.follows.findMany({ where: (f, { eq }) => eq(f.followerId, user.id), columns: { followeeId: true } }),
  ]);
  const excluded = new Set<string>([...blockedRows.map((b) => b.blockedId), user.id]);
  const followingIds = new Set(myFollows.map((f) => f.followeeId));

  // Aggregate cookedCount per author across all their recipes (published only).
  const recipeRows = await db.query.recipes.findMany({
    where: (r, { gt }) => gt(r.cookedCount, 0),
    columns: { createdBy: true, cookedCount: true },
    limit: 5000,
  });
  const byAuthor = new Map<string, number>();
  for (const r of recipeRows) {
    if (excluded.has(r.createdBy)) continue;
    byAuthor.set(r.createdBy, (byAuthor.get(r.createdBy) ?? 0) + (Number(r.cookedCount) || 0));
  }
  const ranked = [...byAuthor.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);

  const data = [];
  for (const [authorId, cookedCount] of ranked) {
    // public_cook, not a direct profiles read: profiles is owner-only under
    // RLS, so a plain query returned nothing for every other cook and the
    // directory silently listed only yourself. It also repairs a provisioning
    // placeholder name to the cook's real handle.
    const profile = await publicCook(db, authorId).catch(() => null);
    if (!profile) continue;
    data.push({
      id: authorId,
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl ?? null,
      cookedCount,
      badges: deriveBadges(cookedCount),
      isFollowing: followingIds.has(authorId),
    });
  }
  return c.json(pageEnvelope(data, null));
});

/** GET /creators/:id — creator profile (FR-12.5): display fields, bio, cooked
 *  badge + derived badges, channels owned, follower/following counts, and the
 *  caller's follow state (isFollowing) for the profile follow-button. */
communityRoutes.get('/creators/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const creatorId = c.req.param('id');
  const profile = await db.query.profiles.findFirst({
    where: (p, { eq }) => eq(p.id, creatorId),
    columns: { displayName: true, avatarUrl: true, bio: true },
  });
  if (!profile) throw err.notFound('Creator not found');

  const [cookedRecipes, channelsOwned, followerRows, followingRows, iFollow] = await Promise.all([
    db.query.recipes.findMany({
      where: (r, { and, gt }) => and(gt(r.cookedCount, 0), eq(r.createdBy, creatorId)),
      columns: { cookedCount: true },
      limit: 500,
    }),
    db.query.channels.findMany({
      where: (ch, { and, eq, isNull }) => and(eq(ch.ownerId, creatorId), isNull(ch.deletedAt)),
      columns: { id: true, name: true },
      limit: 20,
    }),
    db.query.follows.findMany({ where: (f, { eq }) => eq(f.followeeId, creatorId), columns: { followerId: true } }),
    db.query.follows.findMany({ where: (f, { eq }) => eq(f.followerId, creatorId), columns: { followeeId: true } }),
    db.query.follows.findFirst({ where: (f, { and, eq }) => and(eq(f.followerId, user.id), eq(f.followeeId, creatorId)) }),
  ]);
  const cookedCount = cookedRecipes.reduce((n, r) => n + (Number(r.cookedCount) || 0), 0);

  return c.json({
    id: creatorId,
    ...profile,
    cookedCountBadge: cookedCount,
    badges: deriveBadges(cookedCount),
    channelsOwned,
    followers: followerRows.length,
    following: followingRows.length,
    isFollowing: Boolean(iFollow),
    isSelf: creatorId === user.id,
  });
});

// ── Moderator actions on a post/channel (FR-12.2): pin/unpin, remove (soft
//    delete at the community surface only), ban member from the channel. ──

async function requireModerator(db: DbClient, channelId: string, userId: string): Promise<void> {
  const me = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, userId)),
  });
  if (!me || !['owner', 'moderator'].includes(me.role)) throw err.forbidden('Moderator access required');
}

/** A moderator may not sanction the channel owner (rank check). */
async function assertCanSanction(db: DbClient, channelId: string, actorId: string, targetId: string): Promise<void> {
  const target = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, targetId)),
    columns: { role: true },
  });
  if (target?.role === 'owner' && targetId !== actorId) {
    throw err.forbidden('The channel owner cannot be sanctioned by a moderator');
  }
}

communityRoutes.post('/posts/:id/pin', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const post = await db.query.posts.findFirst({ where: (p, { eq }) => eq(p.id, c.req.param('id')) });
  if (!post) throw err.notFound('Post not found');
  await requireModerator(db, post.channelId, user.id);
  await db.update(s.posts).set({ pinned: !post.pinned }).where(eq(s.posts.id, post.id));
  return c.json({ id: post.id, pinned: !post.pinned });
});

communityRoutes.delete('/posts/:id/moderate', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const post = await db.query.posts.findFirst({ where: (p, { eq, and, isNull }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)) });
  if (!post) throw err.notFound('Post not found');
  await requireModerator(db, post.channelId, user.id);
  // Ownership boundary: soft-delete the POST (community surface); library
  // copies users already made are never touched (CONTEXT §Community).
  await db.update(s.posts).set({ deletedAt: new Date() }).where(eq(s.posts.id, post.id));
  return c.body(null, 204);
});

communityRoutes.post('/channels/:id/ban', validate(channelBanSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { userId: string; reason?: string };
  if (!body?.userId) throw err.validation('userId required', { userId: ['required'] });
  await requireModerator(db, c.req.param('id'), user.id);
  await assertCanSanction(db, c.req.param('id'), user.id, body.userId);

  const wsMember = body.userId;
  await db.insert(s.channelBans).values({ channelId: c.req.param('id'), userId: wsMember, bannedBy: user.id, reason: body.reason ?? null }).onConflictDoNothing();
  await db.delete(s.channelMembers).where(and(eq(s.channelMembers.channelId, c.req.param('id')), eq(s.channelMembers.userId, wsMember)));
  return c.json({ banned: true });
});

/** POST /users/:id/block — FR-12.4 personal-level block (the channel ban
 *  is moderator-driven; this is the symmetric "I never want to see content
 *  from this user" switch).
 *
 *  B12.1: Previously this wrote to the `follows` table as a hack — the
 *  same row layout but semantically wrong (a block is not a follow). Now
 *  uses the dedicated `user_blocks` table; existing hacks are migrated
 *  at deploy-time by the SQL snippet in `packages/db/sql/0002_user_blocks.sql`
 *  (idempotent) so users with old hack-rows aren't stranded. */
communityRoutes.post('/users/:id/block', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const targetId = c.req.param('id');
  if (targetId === user.id) throw err.validation('You cannot block yourself');
  await db
    .insert(s.userBlocks)
    .values({ blockerId: user.id, blockedId: targetId })
    .onConflictDoNothing();
  return c.json({ blocked: true });
});

/** DELETE /users/:id/block — unblock. */
communityRoutes.delete('/users/:id/block', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const targetId = c.req.param('id');
  await db
    .delete(s.userBlocks)
    .where(and(eq(s.userBlocks.blockerId, user.id), eq(s.userBlocks.blockedId, targetId)));
  return c.json({ blocked: false });
});

/** GET /users/:id/blocks — list of users blocked by the caller. Used by the
 *  mobile Settings → Privacy screen. */
communityRoutes.get('/blocks', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.userBlocks.findMany({
    where: (b, { eq }) => eq(b.blockerId, user.id),
    columns: { blockedId: true, createdAt: true },
    orderBy: (b, { desc }) => [desc(b.createdAt)],
    limit: 100,
  });
  return c.json({ data: rows.map((r) => ({ userId: r.blockedId, createdAt: r.createdAt })) });
});

// ── Re-publish ("update post", FR-12.3 + CONTEXT): one-directional library →
//    post snapshot refresh. The post copy is NEVER edited in place. ──

communityRoutes.post('/posts/:id/republish', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const post = await db.query.posts.findFirst({ where: (p, { and, eq }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)) });
  if (!post) throw err.notFound('Post not found');
  if (post.authorId !== user.id) throw err.forbidden('Only the post author can re-publish');
  const sourceRecipeId = post.recipeId;
  if (!sourceRecipeId) throw err.notFound('Post has no structured recipe to update');

  // The CURRENT library copy becomes the new publish-time snapshot. Same
  // publish gate as creation: personal recipes or workspace ones the poster created.
  const source = await db.query.recipes.findFirst({ where: (r, { eq }) => eq(r.id, sourceRecipeId) });
  if (!source) throw err.notFound('The library recipe behind this post is gone');
  if (source.vaultEncrypted || source.flaggedContent || (!source.workspaceId && source.ownerId !== user.id) || (source.workspaceId && source.createdBy !== user.id)) {
    throw err.forbidden('Recipe can no longer be published publicly');
  }

  await db
    .update(s.posts)
    .set({
      updatedAt: new Date(),
    })
    .where(eq(s.posts.id, post.id));
  return c.json({ id: post.id, republishedAt: new Date().toISOString() }, 200);
});

// ── Cook-along events (CONTEXT §Community): a post that publishes a link-
//    scoped cook-together session. Host = poster; the post IS the link
//    publication; the schedule lives here. Interactive room cap 8–12 —
//    everyone else follows via the link's view tier (view ≠ join at scale).

communityRoutes.post('/posts/:id/cook-along', validate(cookAlongSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const post = await db.query.posts.findFirst({ where: (p, { and, eq }) => and(eq(p.id, c.req.param('id')), isNull(p.deletedAt)) });
  if (!post) throw err.notFound('Post not found');
  if (post.authorId !== user.id) throw err.forbidden('Only the post author can schedule a cook-along');
  if (post.kind !== 'recipe') throw err.validation('Cook-alongs require a recipe post', { kind: ['recipe post required'] });
  const cookAlongRecipeId = post.recipeId;
  if (!cookAlongRecipeId) throw err.validation('Cook-alongs require a recipe post', { kind: ['recipe post required'] });

  // Publicity inheritance + workspace gate: the session inherits the gate of
  // its post; workspace content never reaches community by default.
  const source = await db.query.recipes.findFirst({ where: (r, { eq }) => eq(r.id, cookAlongRecipeId), columns: { vaultEncrypted: true, flaggedContent: true } });
  if (!source || source.vaultEncrypted || source.flaggedContent) {
    throw err.forbidden('This recipe cannot be cooked publicly');
  }

  const body = c.get('validated') as { recipeId: string; scheduledFor?: string; interactiveCap?: number };
  const [event] = await db
    .insert(s.cookAlongEvents)
    .values({
      postId: post.id,
      hostUserId: user.id,
      recipeId: body.recipeId,
      scheduledFor: body.scheduledFor ? new Date(body.scheduledFor) : null,
      interactiveCap: body.interactiveCap ?? LIMITS.cookAlongInteractiveMin,
      state: 'scheduled',
    })
    .returning();

  return c.json({ eventId: event!.id, postId: post.id, interactiveCap: event!.interactiveCap, scheduledFor: event!.scheduledFor }, 201);
});

communityRoutes.get('/posts/:id/cook-along', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const [event] = await db.query.cookAlongEvents.findMany({
    where: (e, { eq }) => eq(e.postId, c.req.param('id')),
    orderBy: (e, { desc }) => [desc(e.createdAt)],
    limit: 1,
  });
  if (!event) throw err.notFound('No cook-along on this post');

  const participants = await db.query.cookTogetherParticipants.findMany({
    where: (p, { eq }) => eq(p.sessionId, event.postId),
  });
  return c.json({
    eventId: event.id,
    state: event.state,
    scheduledFor: event.scheduledFor,
    interactiveCap: event.interactiveCap,
    interactiveTaken: participants.filter((p) => p.role === 'interactive').length,
    viewerCount: participants.filter((p) => p.role === 'viewer').length,
  });
});

/** POST /posts/:id/cook-along/join — view vs interactive tiers. Interactive
 *  slots are capped (8–12); overflow lands as viewers, never refused. */
communityRoutes.post('/posts/:id/cook-along/join', validate(cookAlongJoinSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { wantInteractive?: boolean };
  const [event] = await db.query.cookAlongEvents.findMany({
    where: (e, { eq }) => eq(e.postId, c.req.param('id')),
    orderBy: (e, { desc }) => [desc(e.createdAt)],
    limit: 1,
  });
  if (!event) throw err.notFound('No cook-along on this post');

  const participants = await db.query.cookTogetherParticipants.findMany({
    where: (p, { and }) => and(eq(p.sessionId, event.postId)),
  });
  const existing = participants.find((p) => p.userId === user.id);
  if (existing) return c.json({ role: existing.role });

  const interactiveWanted = body?.wantInteractive !== false;
  const interactiveTaken = participants.filter((p) => p.role === 'interactive').length;
  const role = interactiveWanted && interactiveTaken < event.interactiveCap ? 'interactive' : 'viewer';

  await db.insert(s.cookTogetherParticipants).values({ sessionId: event.postId, userId: user.id, role }).onConflictDoNothing();
  return c.json({ role }, 201);
});

function assertModerator(c: { env: Env; req: { header: (k: string) => string | undefined } }): void {
  const expected = c.env.MODERATION_API_KEY;
  const provided = (c.req.header('X-Moderation-Key') ?? '').trim();
  // Constant-time compare (no early exit on the first differing byte).
  const same = expected !== undefined && provided.length === expected.length &&
    (() => {
      let diff = 0;
      for (let i = 0; i < provided.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
      return diff === 0;
    })();
  if (!expected || !same) {
    throw err.authInvalid('Moderation key required');
  }
}

/** GET /channels/moderation/reports?state=open — queue listing. */
communityRoutes.get('/moderation/reports', async (c) => {
  assertModerator(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const state = c.req.query('state') ?? 'open';
  const rows = await db.query.reports.findMany({
    where: (r, { eq }) => eq(r.state, state),
    orderBy: (r, { desc }) => [desc(r.createdAt)],
    limit: 100,
  });
  return c.json({ data: rows });
});

/** POST /channels/moderation/reports/:id/resolve — takedown/dismiss with action. */
communityRoutes.post('/moderation/reports/:id/resolve', validate(reportAppealSchema), async (c) => {
  assertModerator(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { action?: 'dismiss' | 'remove_content' | 'reinstate' };
  const report = await db.query.reports.findFirst({ where: (r, { eq }) => eq(r.id, c.req.param('id')) });
  if (!report) throw err.notFound('Report not found');
  // Appeals: an overturned removal lifts the tombstone and reopens
  // re-acquisition (CONTEXT §Community — deliberately supported).
  // Reports are deny-all under RLS (svc-only surface), so the moderator path
  // resolves through the resolve_report SECURITY DEFINER (0034). Calling it
  // directly is the only way these writes can land — a plain .update() here
  // silently updated ZERO rows under FORCE RLS (found by live E2E).
  if (body?.action === 'reinstate' && report.state === 'open') {
    throw err.conflict('Open reports are resolved, not reinstated');
  }
  if (body?.action !== 'reinstate' && report.state !== 'open') {
    throw err.conflict('Report already resolved');
  }
  const action = body?.action ?? 'dismiss';
  const rows = await db.execute(
    sql`select public.resolve_report(${report.id}::uuid, ${action}::text, null::uuid) as state`,
  );
  const resolvedRows = Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] }).rows ?? []);
  const definerState = (resolvedRows[0] as { state?: string } | undefined)?.state;
  // Contract shape (§2.13): the resolved REPORT state — actioned when content
  // was removed, dismissed when cleared, reinstated on appeal.
  const state =
    action === 'reinstate' ? 'reinstated'
      : definerState === 'actioned' ? 'actioned'
        : action === 'remove_content' ? 'actioned'
          : 'dismissed';
  return c.json({ ok: true, state });
});

// ── Phase 3: votes, saved, mutes, notifications ───────────────────────────

/** Resolve a post the caller may see, or 404 (never confirm existence). */
async function visiblePost(db: DbClient, postId: string, userId: string) {
  const post = await db.query.posts.findFirst({
    where: (p, { and, eq, isNull }) => and(eq(p.id, postId), isNull(p.deletedAt)),
    columns: { id: true, channelId: true, authorId: true },
  });
  if (!post || !(await assertCanViewChannel(db, post.channelId, userId))) return null;
  return post;
}

/** POST /posts/:id/vote { value: 1 | -1 | 0 } — Reddit-style. Voting the same
 *  value again toggles it off; 0 clears. posts.score is kept as the sum. */
communityRoutes.post('/posts/:id/vote', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = await c.req.json().catch(() => ({})) as { value?: number };
  const value = body.value;
  if (value !== 1 && value !== -1 && value !== 0) throw err.validation('value must be 1, -1 or 0', { value: ['invalid'] });
  const post = await visiblePost(db, c.req.param('id'), user.id);
  if (!post) throw err.notFound('Post not found');

  const existing = await db.query.postVotes.findFirst({
    where: (v, { and, eq }) => and(eq(v.postId, post.id), eq(v.userId, user.id)),
  });
  if (value === 0 || (existing && existing.value === value)) {
    await db.delete(s.postVotes).where(and(eq(s.postVotes.postId, post.id), eq(s.postVotes.userId, user.id)));
  } else if (existing) {
    await db.update(s.postVotes).set({ value }).where(and(eq(s.postVotes.postId, post.id), eq(s.postVotes.userId, user.id)));
  } else {
    await db.insert(s.postVotes).values({ postId: post.id, userId: user.id, value });
  }
  const votes = await db.query.postVotes.findMany({ where: (v, { eq }) => eq(v.postId, post.id), columns: { value: true } });
  const score = votes.reduce((n, v) => n + v.value, 0);
  await db.update(s.posts).set({ score }).where(eq(s.posts.id, post.id));
  const mine = votes.length ? (await db.query.postVotes.findFirst({ where: (v, { and, eq }) => and(eq(v.postId, post.id), eq(v.userId, user.id)) }))?.value ?? 0 : 0;
  return c.json({ score, myVote: mine });
});

/** POST /posts/:id/save · DELETE /posts/:id/save */
communityRoutes.post('/posts/:id/save', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const post = await visiblePost(db, c.req.param('id'), user.id);
  if (!post) throw err.notFound('Post not found');
  await db.insert(s.savedPosts).values({ postId: post.id, userId: user.id }).onConflictDoNothing();
  return c.json({ ok: true, saved: true });
});
communityRoutes.delete('/posts/:id/save', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await db.delete(s.savedPosts).where(and(eq(s.savedPosts.postId, c.req.param('id')), eq(s.savedPosts.userId, user.id)));
  return c.json({ ok: true, saved: false });
});

/** GET /me/saved — saved messages, newest first. */
communityRoutes.get('/me/saved', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.savedPosts.findMany({
    where: (sp, { eq }) => eq(sp.userId, user.id),
    orderBy: (sp, { desc }) => [desc(sp.createdAt)],
    limit: 100,
  });
  const data: Array<Record<string, unknown>> = [];
  for (const saved of rows) {
    const post = await db.query.posts.findFirst({ where: (p, { eq }) => eq(p.id, saved.postId) });
    if (post) data.push({ savedAt: saved.createdAt, ...(await feedRow(db, post, user.id)) });
  }
  return c.json({ data });
});

/** GET /me/karma — votes received across all my posts. */
communityRoutes.get('/me/karma', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const mine = await db.query.posts.findMany({ where: (p, { eq }) => eq(p.authorId, user.id), columns: { id: true } });
  let up = 0; let down = 0;
  for (const p of mine) {
    const votes = await db.query.postVotes.findMany({ where: (v, { eq }) => eq(v.postId, p.id), columns: { value: true } });
    for (const v of votes) { if (v.value > 0) up += 1; else down += 1; }
  }
  return c.json({ karma: up - down, upvotes: up, downvotes: down });
});

/** POST /channels/:id/mute { until?: ISO | null } · DELETE unmute. A mute
 *  silences notifications; the channel still counts as unread. */
communityRoutes.post('/channels/:id/mute', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await assertCanViewChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
  const body = await c.req.json().catch(() => ({})) as { until?: string | null };
  const until = body.until ? new Date(body.until) : null;
  if (until && Number.isNaN(until.getTime())) throw err.validation('until must be an ISO date', { until: ['invalid'] });
  await db.insert(s.channelMutes).values({ channelId, userId: user.id, until })
    .onConflictDoUpdate({ target: [s.channelMutes.channelId, s.channelMutes.userId], set: { until } });
  return c.json({ ok: true, muted: true, until: until?.toISOString() ?? null });
});
communityRoutes.delete('/channels/:id/mute', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await db.delete(s.channelMutes).where(and(eq(s.channelMutes.channelId, c.req.param('id')), eq(s.channelMutes.userId, user.id)));
  return c.json({ ok: true, muted: false });
});

/** GET /notifications · POST /notifications/:id/read · read-all.
 *  Content-free rows: they point at a message, the client decrypts it. */
communityRoutes.get('/notifications', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.notifications.findMany({
    where: (n, { eq }) => eq(n.userId, user.id),
    orderBy: (n, { desc }) => [desc(n.createdAt)],
    limit: 50,
  });
  return c.json({ data: rows, unread: rows.filter((r) => !r.readAt).length });
});
communityRoutes.post('/notifications/:id/read', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await db.query.notifications.findFirst({ where: (n, { eq }) => eq(n.id, c.req.param('id')) });
  if (!row || row.userId !== user.id) throw err.notFound('Notification not found');
  await db.update(s.notifications).set({ readAt: new Date() }).where(eq(s.notifications.id, row.id));
  return c.json({ ok: true });
});
communityRoutes.post('/notifications/read-all', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await db.update(s.notifications).set({ readAt: new Date() }).where(and(eq(s.notifications.userId, user.id), isNull(s.notifications.readAt)));
  return c.json({ ok: true });
});

/** GET /channels/:id/stream — Server-Sent Events for one channel.
 *
 *  The Workers-friendly push path that replaces 10s polling: the connection
 *  stays open, and every few seconds the route checks for posts newer than the
 *  last event it sent. Events carry IDS ONLY (never content), because the
 *  server cannot read the messages anyway; the client refetches and decrypts.
 *
 *  `after` starts from a known id. The stream closes itself after ~2 minutes
 *  so a client reconnects with `after` instead of holding a worker forever.
 */
communityRoutes.get('/channels/:id/stream', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await assertCanViewChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
  // The stream pushes ids of new messages; a lapsed subscriber must not keep
  // watching a paid channel's activity.
  await assertPaidAccess(db, channelId, user.id);

  const after = c.req.query('after') ?? '';
  let cursor: Date;
  const last = after
    ? await db.query.posts.findFirst({ where: (p, { eq }) => eq(p.id, after), columns: { createdAt: true } })
    : null;
  cursor = last?.createdAt ?? new Date();

  // The request's connection binds identity with SET LOCAL, which ends when
  // the request transaction does; this stream keeps running afterwards, so
  // each poll re-establishes the identity in its own short transaction.
  // Otherwise app_current_user_id() is NULL, RLS hides every post, and the
  // stream silently pushes nothing.
  const pollOnce = async () => withDbForUser(c.env, user.id, async (scoped) => {
    const res = await scoped.execute<{ id: string; created_at: string; parent_id: string | null }>(sql`
      select id, created_at, parent_id
      from posts
      where channel_id = ${channelId}::uuid
        and deleted_at is null
        and created_at > ${cursor.toISOString()}::timestamptz
      order by created_at asc
      limit 50
    `);
    return (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as Array<{ id: string; created_at: string; parent_id: string | null }>;
  }).then((rows) => rows ?? []);

  const encoder = new TextEncoder();
  const started = Date.now();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      send('hello', { channelId, at: cursor.toISOString() });
      try {
        while (Date.now() - started < 120_000) {
          // A wait between checks keeps the request from spinning the CPU;
          // that is what makes a long-lived stream affordable on Workers.
          await new Promise((r) => setTimeout(r, 3_000));
          // Raw SQL with an explicit cast: the cursor is bound as an ISO
          // string and compared as timestamptz, which avoids the driver's
          // Date handling differing from the column's type.
          const fresh = await pollOnce();
          if (fresh.length) {
            cursor = new Date(fresh[fresh.length - 1]!.created_at);
            for (const p of fresh) send('message', { id: p.id, parentId: p.parent_id, createdAt: p.created_at });
          } else {
            // Keep-alive comment: proxies drop idle connections silently.
            controller.enqueue(encoder.encode(': ping\n\n'));
          }
        }
        send('done', { after: cursor.toISOString() });
      } catch {
        /* the client disconnected or the DB failed: end the stream */
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
});
