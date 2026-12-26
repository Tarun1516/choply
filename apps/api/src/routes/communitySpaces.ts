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
import { z } from 'zod';
import { and, eq, isNull, or, ilike, inArray, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { mintInviteToken, rebuildInviteToken, sha256Hex } from '../lib/inviteTokens';
import { createChannelSchema, createCommunitySchema, createGroupSchema, directMessageSchema, updateDmPolicySchema } from '@choply/shared';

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

/** Mint one invite link for a freshly created private channel.
 *
 *  Each private channel gets its OWN token: the invite row carries this
 *  channel's id, so the link can only ever join this channel (no IDOR across
 *  channels or communities), and revoking it leaves every other channel's
 *  link untouched. The token is returned once and stored only as a hash.
 *  Best-effort: a failure here must not fail channel creation (the link can
 *  be minted later from the channel's settings). */
async function mintChannelInvite(env: Env | undefined, db: DbClient, channelId: string, createdBy: string): Promise<string | null> {
  try {
    const id = crypto.randomUUID();
    const token = await mintInviteToken(env, 'channel', id);
    await db.insert(s.channelInvites)
      .values({ id, channelId, tokenHash: await sha256Hex(token), createdBy })
      .onConflictDoNothing();
    return `choply://community/join-channel/${token}`;
  } catch {
    return null;
  }
}

/** Public cook identity (display name + avatar) for community surfaces.
 *
 *  `profiles` is owner-only under RLS, so a plain query returns null for every
 *  other cook — which is why a DM could not resolve its recipient and post
 *  author names rendered as a generic word. `public_cook` is a SECURITY
 *  DEFINER function that exposes exactly id/name/avatar and nothing else
 *  (no email, phone or vault metadata). */
export async function publicCook(
  db: DbClient,
  id: string,
): Promise<{ id: string; username: string | null; displayName: string; avatarUrl: string | null } | null> {
  const res = await db.execute(sql`select id, username, display_name, avatar_url from public_cook(${id}::uuid)`);
  const rows = Array.isArray(res) ? res : ((res as { rows?: Array<Record<string, unknown>> }).rows ?? []);
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  // A profile row always exists for a cook the app has seen, but public_cook
  // returns no row for an id with no profile (deleted account, stub DB): fall
  // through to null so callers keep their own fallback instead of showing the
  // placeholder "Cook" as if it were a name.
  return {
    id: String(row.id),
    username: (row.username as string | null) ?? null,
    // The stored name can be the provisioning placeholder (the email
    // local-part, which for a Google sign-in is often literally "cook").
    // A real username always beats a placeholder; "Cook" stays only as the
    // last resort when the profile has neither.
    displayName: realDisplayName(row.display_name, row.username),
    avatarUrl: (row.avatar_url as string | null) ?? null,
  };
}

/** Names the server invents when it has no real one (mirrors the mobile
 *  session's isPlaceholderName: provisioning writes the email local-part). */
const PLACEHOLDER_NAMES = new Set(['', 'cook', 'choply cook', 'dev cook']);

function realDisplayName(displayName: unknown, username: unknown): string {
  const name = typeof displayName === 'string' ? displayName.trim() : '';
  const handle = typeof username === 'string' ? username.trim() : '';
  if (!PLACEHOLDER_NAMES.has(name.toLowerCase())) return name;
  if (handle) return handle;
  return name || 'Cook';
}

async function searchCookDirectory(
  db: DbClient,
  query: string,
  limit: number,
): Promise<Array<{ id: string; username: string | null; displayName: string; avatarUrl: string | null }>> {
  const res = await db.execute(sql`select id, username, display_name, avatar_url from search_cooks(${query}, ${limit})`);
  const rows = Array.isArray(res) ? res : ((res as { rows?: Array<Record<string, unknown>> }).rows ?? []);
  return rows.map((r) => ({
    id: String(r.id),
    username: (r.username as string | null) ?? null,
    displayName: String(r.display_name ?? 'Cook'),
    avatarUrl: (r.avatar_url as string | null) ?? null,
  }));
}

async function dmTitle(db: DbClient, channel: ChannelRow, viewerId: string): Promise<string> {
  // The other cook comes from the stable pair key first: in request mode the
  // recipient is not a member yet, so the member list alone would render a
  // generic "Direct message" instead of their name.
  let other = channel.directKey?.split(':').find((id) => id !== viewerId);
  if (!other) {
    const members = await db.query.channelMembers.findMany({
      where: (m, { eq: e }) => e(m.channelId, channel.id),
      columns: { userId: true },
    });
    other = members.map((m) => m.userId).find((id) => id !== viewerId);
  }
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
  // For a 1:1 DM, expose the other cook's id so the group composer can offer
  // friends / DM contacts as members without a second lookup.
  let peerId: string | null = null;
  if (ch.kind === 'dm') {
    peerId = ch.directKey?.split(':').find((id) => id !== userId) ?? null;
    if (!peerId) {
      const members = await db.query.channelMembers.findMany({
        where: (m, { eq: e }) => e(m.channelId, ch.id),
        columns: { userId: true },
      });
      peerId = members.map((m) => m.userId).find((id) => id !== userId) ?? null;
    }
  }
  return {
    id: ch.id,
    name,
    description: ch.description,
    coverUrl: ch.coverUrl,
    visibility: ch.visibility,
    kind: ch.kind,
    communityId: ch.communityId,
    peerId,
    memberCount: await memberCount(db, ch.id),
    isMember: Boolean(membership && membership.role !== 'pending'),
    role: membership?.role ?? null,
    // "Anyone can message" flag: the sidebar/hub can show a channel as
    // announcement-only without a second round-trip.
    membersCanPost: ch.kind === 'channel' ? (ch.membersCanPost && !ch.readOnlyMembers) : true,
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
      memberCount: (await db.query.communityMembers.findMany({
        where: (m, { eq: e }) => e(m.communityId, cm.id),
        columns: { userId: true },
      })).length,
      channels: (await db.query.channels.findMany({
        where: (ch, { and: a, eq: e, isNull: n }) => a(e(ch.communityId, cm.id), n(ch.deletedAt)),
        columns: { id: true },
      })).length,
      // Role settings: only for people who may change them (owner/manager).
      ...(cm.ownerId === user.id || ['owner', 'moderator'].includes(mine.get(cm.id) ?? '')
        ? { membersCanAdd: cm.membersCanAdd, membersCanRemove: cm.membersCanRemove, readOnlyMembers: cm.readOnlyMembers }
        : {}),
    })),
  );
  return c.json({ data });
});

/** POST /communities — creator becomes owner and first member. */
communitySpaceRoutes.post('/communities', validate(createCommunitySchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as {
    name: string; description?: string; iconUrl?: string; visibility?: string;
    membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean;
  };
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
      membersCanAdd: body.membersCanAdd ?? false,
      membersCanRemove: body.membersCanRemove ?? false,
      readOnlyMembers: body.readOnlyMembers ?? false,
    })
    .returning();
  if (!row) throw err.internal('Community was not created');
  await db.insert(s.communityMembers).values({ communityId: row.id, userId: user.id, role: 'owner' }).onConflictDoNothing();
  return c.json({
    id: row.id, name: row.name, description: row.description, visibility: row.visibility,
    membersCanAdd: row.membersCanAdd, membersCanRemove: row.membersCanRemove, readOnlyMembers: row.readOnlyMembers,
  }, 201);
});

communitySpaceRoutes.post('/communities/:id/join', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const community = await db.query.communities.findFirst({ where: (cm, { eq: e }) => e(cm.id, c.req.param('id')) });
  if (!community) throw err.notFound('Community not found');
  // A PRIVATE community is access-based: a stranger cannot self-join it.
  // Without this check anyone who guessed an id became a member (and could
  // read its channels), which made "private" a label rather than a boundary.
  // Entry is by invitation from an owner/manager: POST /communities/:id/members.
  if (community.visibility !== 'public' && community.ownerId !== user.id) {
    throw err.forbidden('This community is private — ask an owner to invite you');
  }
  await db
    .insert(s.communityMembers)
    .values({ communityId: community.id, userId: user.id, role: 'member' })
    .onConflictDoNothing();
  // Joining a community makes its public channels visible in the sidebar.
  const channels = await db.query.channels.findMany({
    where: (ch, { and: a, eq: e, isNull: n }) => a(e(ch.communityId, community.id), e(ch.visibility, 'public'), e(ch.joinApproval, false), n(ch.deletedAt)),
    columns: { id: true },
  });
  for (const ch of channels) await ensureMembership(db, ch.id, user.id, 'member');
  return c.json({ ok: true });
});

/** Managers of a community: its owner, or a member with the owner/manager role. */
async function communityManagerRole(db: DbClient, communityId: string, userId: string): Promise<'owner' | 'manager' | null> {
  const community = await db.query.communities.findFirst({
    where: (cm, { eq: e }) => e(cm.id, communityId),
    columns: { ownerId: true },
  });
  if (!community) return null;
  if (community.ownerId === userId) return 'owner';
  const member = await db.query.communityMembers.findFirst({
    where: (m, { and: a, eq: e }) => a(e(m.communityId, communityId), e(m.userId, userId)),
    columns: { role: true },
  });
  return member?.role === 'owner' || member?.role === 'moderator' ? 'manager' : null;
}

/** GET /communities/:id/members — the roster, for members and managers.
 *  Private communities are invite-only, so an invite UI needs to show who is
 *  already in before adding someone. */
communitySpaceRoutes.get('/communities/:id/members', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const communityId = c.req.param('id');
  const community = await db.query.communities.findFirst({ where: (cm, { eq: e }) => e(cm.id, communityId) });
  if (!community) throw err.notFound('Community not found');
  const member = await db.query.communityMembers.findFirst({
    where: (m, { and: a, eq: e }) => a(e(m.communityId, communityId), e(m.userId, user.id)),
    columns: { role: true },
  });
  const canSee = community.visibility === 'public' || community.ownerId === user.id || Boolean(member);
  if (!canSee) throw err.notFound('Community not found');

  const rows = await db.query.communityMembers.findMany({
    where: (m, { eq: e }) => e(m.communityId, communityId),
    limit: 200,
  });
  const data = await Promise.all(
    rows.map(async (m) => {
      const cook = await publicCook(db, m.userId);
      return { userId: m.userId, role: m.role, displayName: cook?.displayName ?? 'Cook', avatarUrl: cook?.avatarUrl ?? null };
    }),
  );
  return c.json({ data, canManage: Boolean(await communityManagerRole(db, communityId, user.id)) });
});

const addCommunityMemberSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(['member', 'moderator', 'owner']).default('member'),
});

/** POST /communities/:id/members — invite/add by role. Owners and managers
 *  only; this is the ONLY way into a private community. Adding also grants
 *  membership of the community's channels according to their visibility:
 *  public channels for any member, private ones only for the manager roles. */
communitySpaceRoutes.post('/communities/:id/members', validate(addCommunityMemberSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const communityId = c.req.param('id');
  const manager = await communityManagerRole(db, communityId, user.id);
  if (!manager) throw err.forbidden('Only an owner or manager can add members');
  const body = c.get('validated') as { userId: string; role: 'member' | 'moderator' | 'owner' };
  // Role matrix (docs/community/phase-3-spec.md): a moderator may add members
  // and moderators, but only an owner can hand out ownership.
  if (body.role === 'owner' && manager !== 'owner') {
    throw err.forbidden('Only the owner can grant the owner role');
  }

  // The definer function re-checks the role matrix and does the cross-user
  // writes (community_members + the channels' channel_members rows) under
  // FORCE RLS, where the self-scoped insert policies would otherwise deny.
  const roleParam = body.role === 'moderator' ? 'admin' : body.role;
  await db.execute(sql`select community_add_member(${communityId}::uuid, ${body.userId}::uuid, ${roleParam}::text)`);
  return c.json({ ok: true, userId: body.userId, role: roleParam === 'admin' ? 'moderator' : roleParam }, 201);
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

// ── Invite links (Phase 3) ────────────────────────────────────────────────
// Public / private / invite-only: a private community is entered ONLY by a
// direct add or an invite link. The token is shown once and stored hashed.

const createInviteSchema = z.object({
  expiresInDays: z.number().int().min(1).max(365).optional(),
  maxUses: z.number().int().min(1).max(10_000).optional(),
});

/** May this cook create invite links? Managers always may; a member may once
 *  they reach TL2 (docs/community/phase-3-spec.md), which is what makes trust
 *  levels mean something. */
async function canCreateInvite(db: DbClient, communityId: string, userId: string): Promise<boolean> {
  if (await communityManagerRole(db, communityId, userId)) return true;
  const member = await db.query.communityMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.communityId, communityId), eq(m.userId, userId)),
    columns: { trustLevel: true },
  });
  return (member?.trustLevel ?? 0) >= 2;
}

/** POST /communities/:id/invites — managers and TL2+ members. Returns the
 *  token ONCE. */
communitySpaceRoutes.post('/communities/:id/invites', validate(createInviteSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const communityId = c.req.param('id');
  if (!(await canCreateInvite(db, communityId, user.id))) {
    throw err.forbidden('Invite links need an owner, manager or a trusted member (level 2)');
  }
  const body = c.get('validated') as { expiresInDays?: number; maxUses?: number };
  const id = crypto.randomUUID();
  const token = await mintInviteToken(c.env, 'community', id);
  const expiresAt = body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86_400_000) : null;
  const [row] = await db.insert(s.communityInvites)
    .values({ id, communityId, tokenHash: await sha256Hex(token), createdBy: user.id, expiresAt, maxUses: body.maxUses ?? null })
    .returning({ id: s.communityInvites.id });
  return c.json({ id: row!.id, token, link: communityLink(token), expiresAt: expiresAt?.toISOString() ?? null, maxUses: body.maxUses ?? null }, 201);
});

const communityLink = (token: string) => `choply://community/join/${token}`;

/** GET /communities/:id/invites — the log of active links: who made each one and
 *  how often it was used. In a public community every member may copy every
 *  link; in a private one only its creator gets the link itself (managers still
 *  see the entry, so they can revoke it). */
communitySpaceRoutes.get('/communities/:id/invites', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const communityId = c.req.param('id');
  const community = await db.query.communities.findFirst({
    where: (cm, { eq: e }) => e(cm.id, communityId),
    columns: { visibility: true },
  });
  if (!community) throw err.notFound('Community not found');
  const manager = await communityManagerRole(db, communityId, user.id);
  if (!manager && !(await db.query.communityMembers.findFirst({
    where: (m, { and: a, eq: e }) => a(e(m.communityId, communityId), e(m.userId, user.id)),
    columns: { userId: true },
  }))) {
    throw err.forbidden('Only members can see invite links');
  }
  const openToMembers = community.visibility === 'public';
  const rows = await db.query.communityInvites.findMany({
    where: (i, { and, eq, isNull }) => and(eq(i.communityId, communityId), isNull(i.revokedAt)),
    orderBy: (i, { desc }) => [desc(i.createdAt)],
    limit: 100,
  });
  const visible = rows.filter((r) => manager || openToMembers || r.createdBy === user.id);
  const names = new Map<string, string>();
  for (const id of new Set(visible.map((r) => r.createdBy))) {
    const cook = id ? await publicCook(db, id) : null;
    names.set(id, cook?.displayName || cook?.username || 'Cook');
  }
  // token_hash is deliberately never serialized.
  const data = await Promise.all(visible.map(async (r) => {
    const mine = r.createdBy === user.id;
    const token = mine || openToMembers
      ? await rebuildInviteToken(c.env, 'community', r.id, r.tokenHash)
      : null;
    return {
      id: r.id,
      expiresAt: r.expiresAt,
      maxUses: r.maxUses,
      uses: r.uses,
      createdAt: r.createdAt,
      createdByName: names.get(r.createdBy) ?? 'Cook',
      mine,
      working: true,
      canRevoke: Boolean(manager) || mine,
      link: token ? communityLink(token) : null,
    };
  }));
  return c.json({ data, audience: openToMembers ? 'members' : 'creator' });
});

/** DELETE /communities/invites/:inviteId — revoke (its creator or a manager). */
communitySpaceRoutes.delete('/communities/invites/:inviteId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const invite = await db.query.communityInvites.findFirst({ where: (i, { eq }) => eq(i.id, c.req.param('inviteId')) });
  if (!invite) throw err.notFound('Invite not found');
  if (invite.createdBy !== user.id && !(await communityManagerRole(db, invite.communityId, user.id))) {
    throw err.forbidden('Only its creator, an owner or a manager can revoke this link');
  }
  await db.update(s.communityInvites).set({ revokedAt: new Date() }).where(eq(s.communityInvites.id, invite.id));
  return c.body(null, 204);
});

/** POST /communities/join/:token — accept an invite link.
 *
 *  Resolution and membership happen inside one SECURITY DEFINER function:
 *  the invite row and a private community are not readable by a stranger under
 *  RLS, and the join writes another cook's membership rows. The token is
 *  presented as its HASH (the stored value), never as the token itself. */
communitySpaceRoutes.post('/communities/join/:token', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const token = c.req.param('token');
  if (!token || token.length > 200) throw err.notFound('This invite is invalid or has expired');
  const res = await db.execute(sql`select accept_community_invite(${await sha256Hex(token)}) as community_id`);
  const communityId = sqlRows<{ community_id: string | null }>(res)[0]?.community_id;
  // One error for every failure mode (unknown, revoked, expired, used up):
  // distinguishing them would confirm that a guessed token once existed.
  if (!communityId) throw err.notFound('This invite is invalid or has expired');
  return c.json({ ok: true, communityId });
});

/** GET /channels/:id/members — who is in this conversation, for mention
 *  autocomplete and member lists. Only for people who can view the channel. */
communitySpaceRoutes.get('/channels/:id/members', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const channel = await db.query.channels.findFirst({ where: (ch, { eq }) => eq(ch.id, channelId) });
  if (!channel || channel.deletedAt) throw err.notFound('Channel not found');
  const member = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, user.id)),
    columns: { role: true },
  });
  if (channel.visibility !== 'public' && channel.ownerId !== user.id && !member) throw err.notFound('Channel not found');
  const rows = await db.query.channelMembers.findMany({ where: (m, { eq }) => eq(m.channelId, channelId), limit: 500 });
  const ONLINE_WINDOW_MS = 5 * 60_000;
  const data = await Promise.all(rows.map(async (m) => {
    const cook = await publicCook(db, m.userId);
    // Presence is metadata only: the freshest device's last-seen timestamp.
    // A cook counts as online if they were seen in the last 5 minutes.
    const device = await db.query.devices.findFirst({
      where: (d, { and, eq, isNotNull }) => and(eq(d.userId, m.userId), isNotNull(d.lastSeenAt)),
      columns: { lastSeenAt: true },
      orderBy: (d, { desc }) => [desc(d.lastSeenAt)],
    });
    const lastSeenAt = device?.lastSeenAt ?? null;
    return {
      id: m.userId,
      displayName: cook?.displayName ?? 'Cook',
      username: cook?.username ?? null,
      avatarUrl: cook?.avatarUrl ?? null,
      role: m.role,
      lastSeenAt: lastSeenAt?.toISOString() ?? null,
      online: Boolean(lastSeenAt && Date.now() - lastSeenAt.getTime() < ONLINE_WINDOW_MS),
    };
  }));
  return c.json({ data });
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
  const roleBody = body as typeof body & { membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean; membersCanPost?: boolean };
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
      membersCanAdd: roleBody.membersCanAdd ?? false,
      membersCanRemove: roleBody.membersCanRemove ?? false,
      readOnlyMembers: roleBody.readOnlyMembers ?? false,
      membersCanPost: roleBody.membersCanPost ?? !(roleBody.readOnlyMembers ?? false),
    })
    .returning();
  if (!row) throw err.internal('Channel was not created');
  await ensureMembership(db, row.id, user.id, 'owner');
  // A private channel is reachable by invite: mint its unique link at
  // creation and return it ONCE so the creator can share it right away.
  const inviteLink = body.visibility === 'private' ? await mintChannelInvite(c.env, db, row.id, user.id) : null;
  return c.json({ ...(await channelBrief(db, row, user.id)), ...(inviteLink ? { inviteLink } : {}) }, 201);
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

/** Rows out of a definer function, whatever shape the driver returns. */
function sqlRows<T>(res: unknown): T[] {
  return (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as T[];
}

/** POST /channels/dm { userId } — open a 1:1 conversation. Idempotent: the
 *  sorted pair key resolves to the same channel on every subsequent call.
 *
 *  Who may start one is the RECIPIENT's choice (user_settings.dm_policy):
 *    anyone  — any Choply cook
 *    mutual  — only cooks sharing a community or a channel/group
 *    request — the first message becomes a request the recipient accepts,
 *              declines, or blocks (DM requests list + inbox)
 *  A block in either direction always refuses. */
communitySpaceRoutes.post('/channels/dm', validate(directMessageSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { userId: string };
  const otherId = body.userId;
  if (otherId === user.id) throw err.validation('You cannot message yourself', { userId: ['self'] });

  const other = await publicCook(db, otherId);
  if (!other) throw err.notFound('Cook not found');

  // Blocking is symmetric: a blocked cook cannot reach the blocker, and the
  // blocker does not accidentally start a conversation with someone they blocked.
  const blocked = await db.execute(sql`select is_blocked_between(${otherId}::uuid) as blocked`);
  if (sqlRows<{ blocked: boolean }>(blocked)[0]?.blocked) {
    throw err.forbidden('You cannot message this cook');
  }

  const key = directKeyFor(user.id, otherId);
  const existing = await db.query.channels.findFirst({ where: (ch, { eq: e }) => e(ch.directKey, key) });
  if (existing) {
    // The creator is the conversation's owner: a plain 'member' could never
    // moderate it (sanctions, queue, pinning) even though they opened it.
    await ensureMembership(db, existing.id, user.id, existing.ownerId === user.id ? 'owner' : 'member');
    return c.json(await channelBrief(db, existing, user.id));
  }

  const policy = sqlRows<{ policy: string }>(
    await db.execute(sql`select dm_policy_of(${otherId}::uuid) as policy`),
  )[0]?.policy ?? 'anyone';
  const needsRequest = policy === 'request';
  if (policy === 'mutual') {
    const mutual = sqlRows<{ mutual: boolean }>(
      await db.execute(sql`select shares_audience_with(${otherId}::uuid) as mutual`),
    )[0]?.mutual;
    if (!mutual) {
      throw err.forbidden('This cook only accepts messages from people in their communities. Ask them to enable requests or join one of their communities.');
    }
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
  await ensureMembership(db, row.id, user.id, 'owner');

  if (needsRequest) {
    // The recipient is NOT added yet: their first message is a request to
    // accept. Adding them here would let the sender post into a channel the
    // recipient never agreed to.
    const [request] = await db.insert(s.dmRequests)
      .values({ channelId: row.id, senderId: user.id, recipientId: otherId })
      .returning({ id: s.dmRequests.id });
    if (request) await db.execute(sql`select notify_dm_request(${request.id}::uuid)`);
    return c.json({ ...(await channelBrief(db, row, user.id)), requestPending: true }, 201);
  }

  await addOtherMember(db, row.id, otherId);
  return c.json(await channelBrief(db, row, user.id), 201);
});

/** GET /users/search?q= — find a cook by username or display name to start a
 *  DM/group. Public identity only (username, name, avatar). */
communitySpaceRoutes.get('/users/search', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const q = (c.req.query('q') ?? '').trim();
  if (q.length < 2) return c.json({ data: [] });

  const data = await searchCookDirectory(db, q, 20);
  return c.json({ data });
});

// ── DM privacy ────────────────────────────────────────────────────────────────
// Who may start a DM with me: anyone | mutual | request. Stored in
// user_settings.dm_policy (own row, so the existing self policies cover it).

/** GET /me/dm-policy */
communitySpaceRoutes.get('/me/dm-policy', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await db.query.userSettings.findFirst({
    where: (us, { eq }) => eq(us.userId, user.id),
    columns: { dmPolicy: true },
  });
  return c.json({ dmPolicy: row?.dmPolicy ?? 'anyone' });
});

/** PATCH /me/dm-policy { dmPolicy } */
communitySpaceRoutes.patch('/me/dm-policy', validate(updateDmPolicySchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { dmPolicy: 'anyone' | 'mutual' | 'request' };
  await db
    .insert(s.userSettings)
    .values({ userId: user.id, dmPolicy: body.dmPolicy })
    .onConflictDoUpdate({ target: s.userSettings.userId, set: { dmPolicy: body.dmPolicy } });
  return c.json({ dmPolicy: body.dmPolicy });
});

// ── DM requests ──────────────────────────────────────────────────────────────
// A cook whose dm_policy is 'request' receives a first message as a pending
// request (channel + sender) instead of a conversation. Accepting opens the
// conversation, declining closes it, blocking adds the sender to user_blocks
// so they can never message again. The hub shows these under "Requests" and
// every one also lands in the inbox feed.

/** GET /dm-requests?outgoing=1 — pending requests to me (or that I sent). */
communitySpaceRoutes.get('/dm-requests', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const outgoing = c.req.query('outgoing') === '1';
  const rows = await db.query.dmRequests.findMany({
    where: (r, { and, eq }) => and(
      eq(outgoing ? r.senderId : r.recipientId, user.id),
      eq(r.status, 'pending'),
    ),
    orderBy: (r, { desc }) => [desc(r.createdAt)],
    limit: 100,
  });
  const data = await Promise.all(rows.map(async (r) => {
    const otherId = outgoing ? r.recipientId : r.senderId;
    const cook = await publicCook(db, otherId);
    return {
      id: r.id,
      channelId: r.channelId,
      userId: otherId,
      username: cook?.username ?? null,
      displayName: cook?.displayName ?? 'Cook',
      avatarUrl: cook?.avatarUrl ?? null,
      createdAt: r.createdAt,
    };
  }));
  return c.json({ data });
});

/** Count for the hub's Requests badge (one number, cheap to poll). */
communitySpaceRoutes.get('/dm-requests/count', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.dmRequests.findMany({
    where: (r, { and, eq }) => and(eq(r.recipientId, user.id), eq(r.status, 'pending')),
    columns: { id: true },
  });
  return c.json({ pending: rows.length });
});

/** POST /dm-requests/:id/accept|decline|block */
for (const action of ['accept', 'decline', 'block'] as const) {
  communitySpaceRoutes.post(`/dm-requests/:id/${action}`, async (c) => {
    const user = c.get('user');
    const db = c.get('db');
    if (!db) throw err.provider('Database unavailable');
    const requestId = c.req.param('id');
    const request = await db.query.dmRequests.findFirst({
      where: (r, { and, eq }) => and(eq(r.id, requestId), eq(r.recipientId, user.id)),
      columns: { id: true, channelId: true },
    });
    if (!request) throw err.notFound('Request not found');
    const fn = action === 'accept' ? 'accept_dm_request' : action === 'decline' ? 'decline_dm_request' : 'block_dm_request';
    const res = await db.execute(sql`select ${sql.raw(fn)}(${request.id}::uuid) as channel_id`);
    const channelId = sqlRows<{ channel_id: string }>(res)[0]?.channel_id ?? request.channelId;
    return c.json({ ok: true, channelId, action });
  });
}
