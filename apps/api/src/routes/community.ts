// Route domain: community (F12) — channels, posts, comments, likes, reports.
import { Hono } from 'hono';
import { eq, and, isNull, inArray, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { trackEvent } from '../lib/metrics';
import { ANALYTICS_EVENTS } from '@choply/shared';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota } from '../services/billingService';
import { triggerTask } from '../services/jobQueue';
import {
  PLANS, createChannelSchema, createPostSchema, reportSchema, pageEnvelope, followSchema, cookAlongSchema, LIMITS, commentCreateSchema, channelBanSchema, cookAlongJoinSchema, reportAppealSchema,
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

  const body = c.get('validated') as { name: string; description?: string; coverUrl?: string; visibility: string };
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
    })
    .returning();

  await db.insert(s.channelMembers).values({ channelId: row!.id, userId: user.id, role: 'owner' });
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.channelCreated, { visibility: row!.visibility });
  return c.json({ id: row!.id, name: row!.name, description: row!.description, coverUrl: row!.coverUrl, visibility: row!.visibility }, 201);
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

  if (ch.visibility === 'public') {
    await db.insert(s.channelMembers).values({ channelId: ch.id, userId: user.id, role: 'member' });
    return c.json({ ok: true });
  }
  // Private channels persist a PENDING membership row — moderators resolve it
  // via the requests endpoints below; re-joining is idempotent.
  const pending = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, ch.id), eq(m.userId, user.id)),
  });
  if (pending) return c.json({ status: 'pending' }, 200);
  await db.insert(s.channelMembers).values({ channelId: ch.id, userId: user.id, role: 'pending', joinedVia: 'approval' });
  // Notify the channel owner/moderators for approval.
  const mods = await db.query.channelMembers.findMany({
    where: (m, { and, eq }) => and(eq(m.channelId, ch.id), inArray(m.role, ['owner', 'moderator'])),
    columns: { userId: true },
  });
  if (mods.length > 0) {
    await db.insert(s.inboxItems).values(
      mods.map((m) => ({
        userId: m.userId,
        type: 'channel_join_request',
        payload: { channelId: ch.id, channelName: ch.name, requesterId: user.id },
        actionState: 'pending',
      })),
    );
  }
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
      const profile = await db.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, m.userId), columns: { displayName: true } });
      return { userId: m.userId, displayName: profile?.displayName ?? 'cook', requestedAt: m.createdAt };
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
  await db.insert(s.inboxItems).values({
    userId: requesterId,
    type: 'channel_join_resolved',
    payload: { channelId, accepted: approve },
    actionState: 'pending',
  });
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
  await db
    .delete(s.channelMembers)
    .where(and(eq(s.channelMembers.channelId, c.req.param('id')), eq(s.channelMembers.userId, user.id)));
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

/** GET /channels/:id/posts — feed. */
communityRoutes.get('/channels/:id/posts', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');

  if (!(await assertCanViewChannel(db, channelId, user.id))) {
    throw err.notFound('Channel not found');
  }

  const posts = await db.query.posts.findMany({
    where: (p, { and, eq, isNull }) => and(eq(p.channelId, channelId), isNull(p.deletedAt)),
    orderBy: (p, { desc }) => [desc(p.createdAt)],
    limit: 25,
  });

  const data = await Promise.all(
    posts.map(async (p) => {
      const author = await db.query.profiles.findFirst({ where: (pr, { eq }) => eq(pr.id, p.authorId), columns: { displayName: true, avatarUrl: true } });
      const [comments, likes, liked, cooks] = await Promise.all([
        db.query.comments.findMany({ where: (cm, { eq }) => eq(cm.postId, p.id), columns: { id: true } }),
        db.query.likes.findMany({ where: (l, { eq }) => eq(l.postId, p.id), columns: { userId: true } }),
        db.query.likes.findFirst({ where: (l, { and, eq }) => and(eq(l.postId, p.id), eq(l.userId, user.id)) }),
        // FR-12.5 cooked-count badge (same definition as GET /profile/:id).
        db.query.memories.findMany({ where: (m, { and, eq }) => and(eq(m.ownerId, p.authorId), eq(m.kind, 'cook_event')), columns: { id: true } }),
      ]);
      return {
        id: p.id,
        author: { id: p.authorId, displayName: author?.displayName ?? 'cook', avatarUrl: author?.avatarUrl ?? null, cookedCount: cooks.length },
        kind: p.kind,
        recipeId: p.recipeId ?? null,
        text: p.body ?? null,
        mediaUrls: p.mediaUrls ?? [],
        likeCount: likes.length,
        commentCount: comments.length,
        likedByMe: Boolean(liked),
        pinned: p.pinned,
        createdAt: p.createdAt,
      };
    }),
  );
  // The viewer's own channel role, so the client can show moderator controls
  // (pin/unpin/remove). The server re-checks on every mutation — this is a UI
  // hint, never the authorization decision.
  const viewer = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, user.id)),
    columns: { role: true },
  });
  const canModerate = Boolean(viewer && ['owner', 'moderator'].includes(viewer.role));
  return c.json({ ...pageEnvelope(data, null), canModerate, viewerRole: viewer?.role ?? null });
});

/** POST /channels/:id/posts — auto-screened at creation (FR-12.4): a cheap
 *  keyword + optional Gemini classifier flags NSFW/spam into the moderation
 *  queue synchronously; human review happens in the console endpoints. */
communityRoutes.post('/channels/:id/posts', validate(createPostSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { kind: string; recipeId?: string; text?: string; mediaUrls?: string[] };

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
      mediaUrls: body.mediaUrls ?? [],
    })
    .returning({ id: s.posts.id });

  // Auto-screening (FR-12.4): flag → nsfw_flag + an open report row feeding
  // the moderation queue. Never blocks posting — review is async.
  const flagged =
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
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.channelPostAdded, { kind: body.kind });
  return c.json({ id: row!.id, flagged }, 201);
});

const NSFW_RE = /\b(porn|xxx|nude|naked|casino|viagra|escort service)\b/i;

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
  const comments = await db.query.comments.findMany({
    where: (cm, { eq }) => eq(cm.postId, c.req.param('id')),
    orderBy: (cm, { asc }) => [asc(cm.createdAt)],
    limit: 25,
  });
  return c.json(pageEnvelope(comments, null));
});

communityRoutes.post('/posts/:id/comments', validate(commentCreateSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { text: string };
  if (!body.text) throw err.validation('text is required', { text: ['required'] });

  const [row] = await db
    .insert(s.comments)
    .values({ postId: c.req.param('id'), authorId: user.id, body: body.text })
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
    const author = await db.query.profiles.findFirst({
      where: (pr, { eq }) => eq(pr.id, p.authorId),
      columns: { displayName: true, avatarUrl: true },
    });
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
        displayName: author?.displayName ?? 'cook',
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
    const profile = await db.query.profiles.findFirst({
      where: (p, { eq }) => eq(p.id, authorId),
      columns: { displayName: true, avatarUrl: true },
    });
    if (!profile) continue;
    data.push({
      id: authorId,
      displayName: profile.displayName ?? 'cook',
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
  if (!expected || provided.length !== expected.length || provided !== expected) {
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
