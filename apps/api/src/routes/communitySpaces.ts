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
export async function publicCook(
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
    where: (ch, { and: a, eq: e, isNull: n }) => a(e(ch.communityId, community.id), e(ch.visibility, 'public'), n(ch.deletedAt)),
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

  await db
    .insert(s.communityMembers)
    .values({ communityId, userId: body.userId, role: body.role })
    .onConflictDoUpdate({ target: [s.communityMembers.communityId, s.communityMembers.userId], set: { role: body.role } });

  const channels = await db.query.channels.findMany({
    where: (ch, { and: a, eq: e, isNull: n }) => a(e(ch.communityId, communityId), n(ch.deletedAt)),
    columns: { id: true, visibility: true },
  });
  for (const ch of channels) {
    if (ch.visibility !== 'public' && body.role === 'member') continue;
    await ensureMembership(db, ch.id, body.userId, body.role === 'member' ? 'member' : 'moderator');
  }
  return c.json({ ok: true, userId: body.userId, role: body.role }, 201);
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

/** 32 random bytes, base64url: unguessable, and safe in a URL. */
function newInviteToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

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
  const token = newInviteToken();
  const expiresAt = body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86_400_000) : null;
  const [row] = await db.insert(s.communityInvites)
    .values({ communityId, tokenHash: await sha256Hex(token), createdBy: user.id, expiresAt, maxUses: body.maxUses ?? null })
    .returning({ id: s.communityInvites.id });
  return c.json({ id: row!.id, token, expiresAt: expiresAt?.toISOString() ?? null, maxUses: body.maxUses ?? null }, 201);
});

/** GET /communities/:id/invites — managers see active invites (no tokens). */
communitySpaceRoutes.get('/communities/:id/invites', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const communityId = c.req.param('id');
  if (!(await communityManagerRole(db, communityId, user.id))) {
    throw err.forbidden('Only an owner or manager can list invites');
  }
  const rows = await db.query.communityInvites.findMany({
    where: (i, { and, eq, isNull }) => and(eq(i.communityId, communityId), isNull(i.revokedAt)),
    orderBy: (i, { desc }) => [desc(i.createdAt)],
    limit: 100,
  });
  // token_hash is deliberately never serialized.
  return c.json({
    data: rows.map((r) => ({ id: r.id, expiresAt: r.expiresAt, maxUses: r.maxUses, uses: r.uses, createdAt: r.createdAt })),
  });
});

/** DELETE /communities/invites/:inviteId — revoke (manager of that community). */
communitySpaceRoutes.delete('/communities/invites/:inviteId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const invite = await db.query.communityInvites.findFirst({ where: (i, { eq }) => eq(i.id, c.req.param('inviteId')) });
  if (!invite) throw err.notFound('Invite not found');
  if (!(await communityManagerRole(db, invite.communityId, user.id))) {
    throw err.forbidden('Only an owner or manager can revoke invites');
  }
  await db.update(s.communityInvites).set({ revokedAt: new Date() }).where(eq(s.communityInvites.id, invite.id));
  return c.body(null, 204);
});

/** POST /communities/join/:token — accept an invite link. */
communitySpaceRoutes.post('/communities/join/:token', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  // The stored value is a HASH: look up by the hash of the presented token,
  // never by the token itself.
  const presentedHash = await sha256Hex(c.req.param('token'));
  const invite = await db.query.communityInvites.findFirst({
    where: (i, { eq }) => eq(i.tokenHash, presentedHash),
  });
  // One error for every failure mode (unknown, revoked, expired, used up):
  // distinguishing them would confirm that a guessed token once existed.
  const usable = invite
    && !invite.revokedAt
    && (!invite.expiresAt || invite.expiresAt.getTime() > Date.now())
    && (invite.maxUses === null || invite.uses < invite.maxUses);
  if (!invite || !usable) throw err.notFound('This invite is invalid or has expired');

  await db.insert(s.communityMembers)
    .values({ communityId: invite.communityId, userId: user.id, role: 'member' })
    .onConflictDoNothing();
  await db.update(s.communityInvites).set({ uses: invite.uses + 1 }).where(eq(s.communityInvites.id, invite.id));

  const channels = await db.query.channels.findMany({
    where: (ch, { and: a, eq: e, isNull: n }) => a(e(ch.communityId, invite.communityId), e(ch.visibility, 'public'), n(ch.deletedAt)),
    columns: { id: true },
  });
  for (const ch of channels) await ensureMembership(db, ch.id, user.id, 'member');
  return c.json({ ok: true, communityId: invite.communityId });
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
    // The creator is the conversation's owner: a plain 'member' could never
    // moderate it (sanctions, queue, pinning) even though they opened it.
    await ensureMembership(db, existing.id, user.id, existing.ownerId === user.id ? 'owner' : 'member');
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
  await ensureMembership(db, row.id, user.id, 'owner');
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
