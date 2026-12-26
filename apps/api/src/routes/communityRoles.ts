// Route domain: community roles, settings, removal requests and channel show.
//
//   GET   /channels/:id                     one channel + viewer's role + settings
//   PATCH /channels/:id                     owner/admin: name, desc, role settings
//   POST  /channels/:id/members             owner/admin (or member when allowed) adds a cook
//   PATCH /channels/:id/members/:userId     owner/admin promotes/demotes member <-> admin
//   DELETE /channels/:id/members/:userId    owner/admin removes a cook directly
//   GET   /channels/:id/removal-requests    owner/admin: pending removal requests
//   POST  /channels/:id/removal-requests    member requests a removal (reason required)
//   POST  /channels/:id/removal-requests/:id/approve   level 1 owner, level 2 first admin
//   POST  /channels/:id/removal-requests/:id/reject    owner or first admin
//   POST  /channels/:id/invites             owner/admin, or a member who may add people
//   GET   /channels/:id/invites             who made each link; the link itself only to
//                                           its creator, or every member of an open channel
//   DELETE /channels/invites/:inviteId      its creator, owner or admin: revoke
//   POST  /channels/join/:token             accept a channel invite link
//   GET   /channel-invites/preview/:token   what a link points at (no join yet)
//   PATCH /communities/:id                  owner/manager: role settings + details
//   GET   /channel-members/roles?..."       (not needed; roles come from member lists)
//
// Security: every route re-checks the caller's role from the database; role
// changes and removals go through SECURITY DEFINER functions that repeat the
// check (0050). Invite tokens are stored only as SHA-256 hashes
// (lib/inviteTokens.ts), and a channel invite row carries its channel id, so a
// token can only ever resolve to the channel it was minted for.
import { Hono } from 'hono';
import { eq, sql, type SQL } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import {
  channelMemberRoleSchema,
  channelMemberRoleUpdateSchema,
  communitySettingsSchema,
  removalRequestSchema,
} from '@choply/shared';
import { publicCook } from './communitySpaces';
import { mintInviteToken, rebuildInviteToken, sha256Hex } from '../lib/inviteTokens';

export const communityRolesRoutes = new Hono<{ Bindings: Env }>();

/** Rows out of a definer function, whatever shape the driver returns. */
function sqlRows<T>(res: unknown): T[] {
  return (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as T[];
}

async function scalar<T>(db: DbClient, query: SQL, key: string): Promise<T | undefined> {
  const res = await db.execute(query);
  return (sqlRows<Record<string, unknown>>(res)[0]?.[key] as T | undefined);
}

/** UI word 'admin' is the stored 'moderator' role. */
function normalizeRole(role: string): 'member' | 'moderator' | 'owner' {
  if (role === 'admin') return 'moderator';
  if (role === 'owner' || role === 'moderator') return role;
  return 'member';
}

/** Public-facing role label: 'moderator' reads as 'admin' to cooks. */
export function publicRole(role: string | null | undefined): string | null {
  if (!role) return null;
  return role === 'moderator' ? 'admin' : role;
}

async function myChannelRole(db: DbClient, channelId: string, userId: string): Promise<string | null> {
  const row = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, userId)),
    columns: { role: true },
  });
  return row?.role ?? null;
}

/** Is this cook a manager of the channel (its owner, a channel owner/admin, or
 *  a community owner/manager for a community channel)? Read through the tables
 *  the caller can already see under RLS, never a hidden row. */
async function canManageChannel(db: DbClient, channelId: string, userId: string): Promise<boolean> {
  const ch = await db.query.channels.findFirst({
    where: (c, { eq }) => eq(c.id, channelId),
    columns: { ownerId: true, communityId: true },
  });
  if (!ch) return false;
  if (ch.ownerId === userId) return true;
  const role = await myChannelRole(db, channelId, userId);
  if (role === 'owner' || role === 'moderator') return true;
  if (!ch.communityId) return false;
  const community = await db.query.communities.findFirst({
    where: (cm, { eq }) => eq(cm.id, ch.communityId!),
    columns: { ownerId: true },
  });
  if (community?.ownerId === userId) return true;
  const member = await db.query.communityMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.communityId, ch.communityId!), eq(m.userId, userId)),
    columns: { role: true },
  });
  return member?.role === 'owner' || member?.role === 'moderator';
}

/** Is the caller a non-pending member of the channel (directly, or via its
 *  community)? Used for the member-permission branches. */
async function isChannelMember(db: DbClient, channelId: string, userId: string): Promise<boolean> {
  const ch = await db.query.channels.findFirst({
    where: (c, { eq }) => eq(c.id, channelId),
    columns: { communityId: true },
  });
  if (!ch) return false;
  const role = await myChannelRole(db, channelId, userId);
  if (role && role !== 'pending') return true;
  if (!ch.communityId) return false;
  const member = await db.query.communityMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.communityId, ch.communityId!), eq(m.userId, userId)),
    columns: { userId: true },
  });
  return Boolean(member);
}

/** Is the cook the channel's owner or (for a community channel) the community owner? */
async function isChannelOwner(db: DbClient, channelId: string, userId: string): Promise<boolean> {
  const ch = await db.query.channels.findFirst({
    where: (c, { eq }) => eq(c.id, channelId),
    columns: { ownerId: true, communityId: true },
  });
  if (!ch) return false;
  if (ch.ownerId === userId) return true;
  if (!ch.communityId) return false;
  const community = await db.query.communities.findFirst({
    where: (cm, { eq }) => eq(cm.id, ch.communityId!),
    columns: { ownerId: true },
  });
  return community?.ownerId === userId;
}

/** "The first admin apart from the owner": the earliest-joined moderator. */
async function firstAdmin(db: DbClient, channelId: string): Promise<string | null> {
  const ch = await db.query.channels.findFirst({
    where: (c, { eq }) => eq(c.id, channelId),
    columns: { ownerId: true },
  });
  const mods = await db.query.channelMembers.findMany({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.role, 'moderator')),
    columns: { userId: true, createdAt: true },
    orderBy: (m, { asc }) => [asc(m.createdAt)],
  });
  return mods.find((m) => m.userId !== ch?.ownerId)?.userId ?? null;
}

/** Devices with a sealed conversation key vs. member devices (best-effort:
 *  an older database without the 0051 helper returns zeroes). */
async function keyCoverage(db: DbClient, channelId: string): Promise<{ memberDevices: number; sealedDevices: number }> {
  try {
    const res = await db.execute(sql`select member_devices, sealed_devices from channel_key_coverage(${channelId}::uuid)`);
    const row = sqlRows<{ member_devices?: number; sealed_devices?: number }>(res)[0];
    return { memberDevices: Number(row?.member_devices ?? 0), sealedDevices: Number(row?.sealed_devices ?? 0) };
  } catch {
    return { memberDevices: 0, sealedDevices: 0 };
  }
}

/** Channel brief + settings + viewer capabilities, shared by GET and PATCH. */
async function channelDetail(db: DbClient, channelId: string, userId: string) {
  const ch = await db.query.channels.findFirst({
    where: (c, { and: a, eq: e, isNull: n }) => a(e(c.id, channelId), n(c.deletedAt)),
  });
  if (!ch) return null;
  const role = await myChannelRole(db, channelId, userId);
  const manager = await canManageChannel(db, channelId, userId);
  const owner = await isChannelOwner(db, channelId, userId);
  const member = role !== null && role !== 'pending';
  const isFirstAdmin = role === 'moderator' && owner === false && (await firstAdmin(db, channelId)) === userId;
  const members = await db.query.channelMembers.findMany({
    where: (m, { eq: e }) => e(m.channelId, channelId),
    columns: { userId: true, role: true },
  });
  const mute = await db.query.channelMutes?.findFirst({
    where: (m, { and: a, eq: e }) => a(e(m.channelId, channelId), e(m.userId, userId)),
    columns: { until: true },
  });
  const muted = Boolean(mute && (!mute.until || mute.until > new Date()));
  // A public channel that approves people is readable, but not yet postable.
  const joinRequired = Boolean(ch.joinApproval) && ch.visibility === 'public' && !manager && !member;
  return {
    muted,
    joinRequired,
    joinPending: role === 'pending',
    /** Null while muted means "for ever". */
    mutedUntil: muted && mute?.until ? mute.until.toISOString() : null,
    id: ch.id,
    name: ch.name,
    description: ch.description,
    coverUrl: ch.coverUrl,
    visibility: ch.visibility,
    kind: ch.kind,
    communityId: ch.communityId,
    ownerId: ch.ownerId,
    memberCount: members.filter((m) => m.role !== 'pending').length,
    membersCanAdd: ch.membersCanAdd,
    membersCanRemove: ch.membersCanRemove,
    readOnlyMembers: ch.readOnlyMembers,
    // "Anyone can message": membersCanPost=false (or the legacy
    // readOnlyMembers=true) means only the owner and admins may post.
    membersCanPost: ch.membersCanPost,
    // Public channels only: people who join by themselves wait for approval.
    joinApproval: ch.joinApproval,
    // Sealed-key coverage (0051): memberDevices = devices of current members;
    // sealedDevices = sealed envelopes stored for this channel. When the two
    // differ, some device has not received the key yet — the device that holds
    // it can share automatically instead of the cook seeing a dead-end banner.
    keyCoverage: await keyCoverage(db, channelId),
    viewerRole: publicRole(role),
    canManage: manager,
    isOwner: owner,
    isFirstAdmin,
    canAdd: manager || (member && ch.membersCanAdd),
    // Whether the invite-link section has anything to offer this cook.
    canInvite: ch.kind !== 'dm' && (manager || (member && ch.membersCanAdd)),
    linksOpenToMembers: ch.visibility === 'public' && !ch.joinApproval,
    canRemove: owner || role === 'moderator' || (member && ch.membersCanRemove),
    canPost: !joinRequired && ((ch.membersCanPost && !ch.readOnlyMembers) || manager),
  };
}

/** GET /channels/:id — one channel's details + the viewer's role + settings. */
communityRolesRoutes.get('/channels/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const detail = await channelDetail(db, c.req.param('id'), user.id);
  if (!detail) throw err.notFound('Channel not found');
  return c.json(detail);
});

/** PATCH /channels/:id — owner/admin: rename or change role settings. */
communityRolesRoutes.patch('/channels/:id', validate(communitySettingsSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await canManageChannel(db, channelId, user.id))) throw err.forbidden('Only the owner or an admin can change channel settings');
  const body = c.get('validated') as { name?: string; description?: string; membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean; membersCanPost?: boolean; joinApproval?: boolean };
  const patch: Record<string, unknown> = {};
  if (body.joinApproval !== undefined) patch.joinApproval = body.joinApproval;
  if (body.name !== undefined) {
    const name = body.name.trim();
    if (!name) throw err.validation('Channel name is required', { name: ['required'] });
    patch.name = name;
  }
  if (body.description !== undefined) patch.description = body.description.trim() || null;
  if (body.membersCanAdd !== undefined) patch.membersCanAdd = body.membersCanAdd;
  if (body.membersCanRemove !== undefined) patch.membersCanRemove = body.membersCanRemove;
  if (body.readOnlyMembers !== undefined) patch.readOnlyMembers = body.readOnlyMembers;
  // membersCanPost is the positive switch. Writing it also keeps the legacy
  // readOnlyMembers flag in step so the two never disagree on a later read.
  if (body.membersCanPost !== undefined) {
    patch.membersCanPost = body.membersCanPost;
    patch.readOnlyMembers = !body.membersCanPost;
  } else if (body.readOnlyMembers !== undefined) {
    patch.membersCanPost = !body.readOnlyMembers;
  }
  if (Object.keys(patch).length) {
    await db.update(s.channels).set(patch).where(eq(s.channels.id, channelId));
  }
  return c.json(await channelDetail(db, channelId, user.id));
});

/** POST /channels/:id/members — add a cook by role.
 *  Manager (owner/admin) always may; a plain member may add a member only
 *  when the channel's `membersCanAdd` setting is on. Admins can add other
 *  admins; only the owner may hand out ownership. */
communityRolesRoutes.post('/channels/:id/members', validate(channelMemberRoleSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const body = c.get('validated') as { userId: string; role: string };
  const role = normalizeRole(body.role);
  if (role === 'owner') throw err.forbidden('Ownership transfers are not supported here');
  const manager = await canManageChannel(db, channelId, user.id);
  const myRole = await myChannelRole(db, channelId, user.id);
  const member = await isChannelMember(db, channelId, user.id);
  const ch = await db.query.channels.findFirst({ where: (x, { eq: e }) => e(x.id, channelId), columns: { membersCanAdd: true, ownerId: true } });
  if (!ch) throw err.notFound('Channel not found');
  if (!manager) {
    if (!(member && ch.membersCanAdd && role === 'member')) {
      throw err.forbidden(myRole ? 'Only the owner or an admin can add members' : 'Only the owner or an admin can add members');
    }
  }
  if (body.userId === user.id) throw err.validation('You are already here', { userId: ['self'] });
  await db.execute(sql`select channel_add_member(${channelId}::uuid, ${body.userId}::uuid, ${role}::text)`);
  // Make the added channel's community visible to them too.
  const cook = await publicCook(db, body.userId);
  return c.json({ ok: true, userId: body.userId, role: publicRole(role), displayName: cook?.displayName ?? 'Cook', username: cook?.username ?? null }, 201);
});

/** PATCH /channels/:id/members/:userId — promote/demote member <-> admin. */
communityRolesRoutes.patch('/channels/:id/members/:userId', validate(channelMemberRoleUpdateSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const targetId = c.req.param('userId');
  const body = c.get('validated') as { role: 'member' | 'moderator' | 'admin' };
  const role = normalizeRole(body.role);
  if (role === 'owner') throw err.forbidden('The owner role cannot be changed');
  if (targetId === user.id) throw err.forbidden('You cannot change your own role');
  const manager = await canManageChannel(db, channelId, user.id);
  if (!manager) throw err.forbidden('Only the owner or an admin can change roles');
  await db.execute(sql`select channel_set_member_role(${channelId}::uuid, ${targetId}::uuid, ${role}::text)`);
  return c.json({ ok: true, userId: targetId, role: publicRole(role) });
});

/** DELETE /channels/:id/members/:userId — direct removal by the owner or an
 *  admin. Members with the removal setting use the request flow instead. */
communityRolesRoutes.delete('/channels/:id/members/:userId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const targetId = c.req.param('userId');
  const manager = await canManageChannel(db, channelId, user.id);
  if (!manager) {
    throw err.forbidden('Only the owner or an admin can remove members');
  }
  if (targetId === user.id) throw err.validation('Use leave to remove yourself', { userId: ['self'] });
  await db.execute(sql`select channel_remove_member(${channelId}::uuid, ${targetId}::uuid)`);
  return c.body(null, 204);
});

// ── Removal requests (two-level approval) ───────────────────────────────────

/** GET /channels/:id/removal-requests — the owner and admins see pending
 *  requests; the first admin also sees the ones awaiting their level-2 vote. */
communityRolesRoutes.get('/channels/:id/removal-requests', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const role = await myChannelRole(db, channelId, user.id);
  const owner = await isChannelOwner(db, channelId, user.id);
  if (!owner && role !== 'owner' && role !== 'moderator') throw err.forbidden('Only the owner or an admin can view removal requests');
  const rows = await db.query.memberRemovalRequests.findMany({
    where: (r, { and, eq }) => and(eq(r.channelId, channelId), eq(r.status, 'pending')),
    orderBy: (r, { desc }) => [desc(r.createdAt)],
    limit: 100,
  });
  const data = await Promise.all(rows.map(async (r) => {
    const [requester, target, lvl1] = await Promise.all([
      publicCook(db, r.requestedBy),
      publicCook(db, r.targetId),
      r.level1By ? publicCook(db, r.level1By) : Promise.resolve(null),
    ]);
    const awaiting: 'owner' | 'first_admin' | 'done' =
      r.level1By === null ? 'owner' : r.level2By === null ? 'first_admin' : 'done';
    return {
      id: r.id,
      channelId: r.channelId,
      targetId: r.targetId,
      targetName: target?.displayName ?? 'Cook',
      requestedBy: r.requestedBy,
      requesterName: requester?.displayName ?? 'Cook',
      reason: r.reason,
      status: r.status,
      level1By: r.level1By,
      level1ByName: lvl1?.displayName ?? null,
      level1At: r.level1At,
      level2By: r.level2By,
      level2At: r.level2At,
      awaiting,
      createdAt: r.createdAt,
    };
  }));
  return c.json({ data, viewer: { isOwner: owner, isFirstAdmin: (await firstAdmin(db, channelId)) === user.id, role: publicRole(role) } });
});

/** POST /channels/:id/removal-requests — a member or admin asks to remove
 *  someone. Level 1 = the owner; level 2 = the first admin apart from the
 *  owner. The reason is mandatory and is shown to both approvers. An owner
 *  removes directly (DELETE /members/:userId) so no request is created. */
communityRolesRoutes.post('/channels/:id/removal-requests', validate(removalRequestSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const body = c.get('validated') as { targetId: string; reason: string };
  const ch = await db.query.channels.findFirst({ where: (x, { eq: e }) => e(x.id, channelId), columns: { membersCanRemove: true, ownerId: true } });
  if (!ch) throw err.notFound('Channel not found');
  const targetRole = await myChannelRole(db, channelId, body.targetId);
  if (!targetRole || targetRole === 'pending') throw err.notFound('Member not found');
  if (targetRole === 'owner') throw err.forbidden('The owner cannot be removed');
  if (body.targetId === user.id) throw err.validation('You cannot request your own removal', { targetId: ['self'] });
  const myRole = await myChannelRole(db, channelId, user.id);
  const owner = await isChannelOwner(db, channelId, user.id);
  const member = await isChannelMember(db, channelId, user.id);
  const allowed = owner || myRole === 'owner' || myRole === 'moderator' || (member && ch.membersCanRemove);
  if (!allowed) throw err.forbidden('This channel only lets the owner or admins request removals');
  // One pending request per target at a time.
  const existing = await db.query.memberRemovalRequests.findFirst({
    where: (r, { and, eq }) => and(eq(r.channelId, channelId), eq(r.targetId, body.targetId), eq(r.status, 'pending')),
  });
  if (existing) throw err.conflict('A removal request for this cook is already pending');
  const [row] = await db.insert(s.memberRemovalRequests)
    .values({ channelId, targetId: body.targetId, requestedBy: user.id, reason: body.reason.trim() })
    .returning({ id: s.memberRemovalRequests.id });
  if (!row) throw err.internal('Request was not created');
  await db.execute(sql`select notify_removal_progress(${row.id}::uuid)`);
  return c.json({ id: row.id, status: 'pending', requestedBy: user.id, targetId: body.targetId, reason: body.reason.trim() }, 201);
});

/** POST /channels/:id/removal-requests/:requestId/approve
 *  Level 1 is the owner; once approved, level 2 is the first admin. The
 *  request is auto-approved when a level is redundant: an admin's request
 *  skips level 2 if they ARE the first admin, and a request by the owner
 *  itself does not exist (owners remove directly). */
communityRolesRoutes.post('/channels/:id/removal-requests/:requestId/approve', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const requestId = c.req.param('requestId');
  const req = await db.query.memberRemovalRequests.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, requestId), eq(r.channelId, channelId)),
  });
  if (!req) throw err.notFound('Removal request not found');
  if (req.status !== 'pending') throw err.conflict(`This request is already ${req.status}`);
  // The cook being removed never decides their own removal.
  if (req.targetId === user.id) throw err.forbidden('You cannot approve a request to remove yourself');
  const owner = await isChannelOwner(db, channelId, user.id);
  const firstAdminId = await firstAdmin(db, channelId);
  const isFirstAdmin = firstAdminId === user.id;

  if (req.level1By === null) {
    if (!owner) throw err.forbidden('Only the channel owner can approve the first level');
    if (req.requestedBy === user.id) throw err.forbidden('You cannot approve your own request');
    const patch: Record<string, unknown> = { level1By: user.id, level1At: new Date() };
    // An admin's own request already carries the admin-level approval when
    // they are the first admin, or when they are the only admin besides the
    // owner; otherwise level 2 needs the first admin.
    const requesterRole = await myChannelRole(db, channelId, req.requestedBy);
    if (requesterRole === 'moderator' && (isFirstAdmin || !firstAdminId)) {
      patch.level2By = user.id;
      patch.level2At = new Date();
      patch.status = 'approved';
    }
    await db.update(s.memberRemovalRequests).set(patch).where(eq(s.memberRemovalRequests.id, req.id));
  } else if (req.level2By === null) {
    // Level 2 belongs to the first admin apart from the owner. When that cook
    // is the requester or the target themselves (the request is about them),
    // the fallback is any other moderator, and the owner last, so a legitimate
    // request can never dead-end with no one able to decide it.
    let canLevel2 = isFirstAdmin;
    if (!canLevel2 && (firstAdminId === req.requestedBy || firstAdminId === req.targetId || !firstAdminId)) {
      const mods = await db.query.channelMembers.findMany({
        where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.role, 'moderator')),
        columns: { userId: true },
      });
      canLevel2 = mods.some((m) => m.userId === user.id && m.userId !== req.requestedBy && m.userId !== req.targetId);
      if (!canLevel2 && owner) canLevel2 = true;
    }
    if (!canLevel2) throw err.forbidden('Only the first admin can approve the second level');
    if (req.requestedBy === user.id) throw err.forbidden('You cannot approve your own request');
    await db.update(s.memberRemovalRequests)
      .set({ level2By: user.id, level2At: new Date(), status: 'approved' })
      .where(eq(s.memberRemovalRequests.id, req.id));
  } else {
    throw err.conflict('This request has already been approved');
  }

  const fresh = await db.query.memberRemovalRequests.findFirst({ where: (r, { eq: e }) => e(r.id, req.id) });
  // Notify BEFORE the removal: the approver was a channel moderator when they
  // voted, but the removal itself may drop their membership row (when the
  // target was another moderator), after which the notify definer's own
  // permission check would refuse.
  await db.execute(sql`select notify_removal_resolution(${req.id}::uuid)`);
  if (fresh?.status === 'approved') {
    await db.execute(sql`select channel_remove_member(${channelId}::uuid, ${fresh.targetId}::uuid)`);
  }
  if (fresh?.status === 'pending') {
    // Advance the notification to the next approver (level 2).
    await db.execute(sql`select notify_removal_progress(${req.id}::uuid)`);
  }
  return c.json({ ok: true, status: fresh?.status ?? 'pending', level1By: fresh?.level1By ?? null, level2By: fresh?.level2By ?? null });
});

/** POST /channels/:id/removal-requests/:requestId/reject — the owner may
 *  reject at either level; the first admin may reject at level 2. */
communityRolesRoutes.post('/channels/:id/removal-requests/:requestId/reject', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const requestId = c.req.param('requestId');
  const req = await db.query.memberRemovalRequests.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, requestId), eq(r.channelId, channelId)),
  });
  if (!req) throw err.notFound('Removal request not found');
  if (req.status !== 'pending') throw err.conflict(`This request is already ${req.status}`);
  const owner = await isChannelOwner(db, channelId, user.id);
  const isFirstAdmin = (await firstAdmin(db, channelId)) === user.id;
  if (!owner && !(isFirstAdmin && req.level1By !== null)) {
    throw err.forbidden('Only the owner can reject at the first level, and the first admin at the second');
  }
  await db.update(s.memberRemovalRequests).set({ status: 'rejected' }).where(eq(s.memberRemovalRequests.id, req.id));
  await db.execute(sql`select notify_removal_resolution(${req.id}::uuid)`);
  // Tell the requester the owner/admin said no.
  await db.insert(s.inboxItems).values({
    userId: req.requestedBy,
    type: 'channel_removal_resolved',
    payload: { requestId: req.id, channelId, status: 'rejected', targetId: req.targetId },
    actionState: 'resolved',
  });
  return c.json({ ok: true, status: 'rejected' });
});

// ── Channel invite links (unique per channel, hashed at rest) ────────────────

/** POST /channels/:id/invites — a link for THIS channel. The owner and admins
 *  always may; a member may where the channel lets members add people. A
 *  channel's invite can never join a different channel: the channel id lives on
 *  the invite row, and the accept function only uses that row's channel_id. */
communityRolesRoutes.post('/channels/:id/invites', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const ch = await db.query.channels.findFirst({
    where: (x, { eq: e }) => e(x.id, channelId),
    columns: { membersCanAdd: true, kind: true },
  });
  if (!ch) throw err.notFound('Channel not found');
  if (ch.kind === 'dm') throw err.forbidden('A direct conversation cannot be shared by link');
  const allowed = (await canManageChannel(db, channelId, user.id))
    || (ch.membersCanAdd === true && (await isChannelMember(db, channelId, user.id)));
  if (!allowed) throw err.forbidden('Only the owner or an admin can create invite links here');
  const id = crypto.randomUUID();
  const token = await mintInviteToken(c.env, 'channel', id);
  const [row] = await db.insert(s.channelInvites)
    .values({ id, channelId, tokenHash: await sha256Hex(token), createdBy: user.id })
    .returning({ id: s.channelInvites.id });
  if (!row) throw err.internal('Invite was not created');
  return c.json({ id: row.id, token, link: channelLink(token), expiresAt: null, maxUses: null }, 201);
});

const channelLink = (token: string) => `choply://community/join-channel/${token}`;

/** GET /channels/:id/invites — the log of this channel's active links: who made
 *  each one and how often it was used. In an open public channel every member
 *  may copy every link; where joining needs an invite or approval, only its
 *  creator gets the link itself (the owner and admins still see the entry, so
 *  they can revoke it). */
communityRolesRoutes.get('/channels/:id/invites', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  const ch = await db.query.channels.findFirst({
    where: (x, { eq: e }) => e(x.id, channelId),
    columns: { visibility: true, joinApproval: true, membersCanAdd: true },
  });
  if (!ch) throw err.notFound('Channel not found');
  const manager = await canManageChannel(db, channelId, user.id);
  const member = manager || (await isChannelMember(db, channelId, user.id));
  if (!member) throw err.forbidden('Only members can see invite links');
  const openToMembers = ch.visibility === 'public' && !ch.joinApproval;

  const rows = await db.query.channelInvites.findMany({
    where: (i, { and, eq, isNull }) => and(eq(i.channelId, channelId), isNull(i.revokedAt)),
    orderBy: (i, { desc }) => [desc(i.createdAt)],
    limit: 100,
  });
  const visible = rows.filter((r) => manager || openToMembers || r.createdBy === user.id);

  const creators = new Map<string, { name: string; working: boolean }>();
  for (const id of new Set(visible.map((r) => r.createdBy))) {
    const cook = await publicCook(db, id);
    // A member's link stops working once they may no longer add people.
    const working = (await canManageChannel(db, channelId, id))
      || (ch.membersCanAdd === true && (await isChannelMember(db, channelId, id)));
    creators.set(id, { name: cook?.displayName || cook?.username || 'Cook', working });
  }

  const data = await Promise.all(visible.map(async (r) => {
    const mine = r.createdBy === user.id;
    const token = mine || openToMembers
      ? await rebuildInviteToken(c.env, 'channel', r.id, r.tokenHash)
      : null;
    return {
      id: r.id,
      uses: r.uses,
      maxUses: r.maxUses,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
      createdByName: creators.get(r.createdBy)?.name ?? 'Cook',
      mine,
      working: creators.get(r.createdBy)?.working ?? false,
      canRevoke: manager || mine,
      link: token ? channelLink(token) : null,
    };
  }));
  return c.json({ data, audience: openToMembers ? 'members' : 'creator' });
});

/** DELETE /channels/invites/:inviteId — revoke a channel invite. */
communityRolesRoutes.delete('/channels/invites/:inviteId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const invite = await db.query.channelInvites.findFirst({ where: (i, { eq }) => eq(i.id, c.req.param('inviteId')) });
  if (!invite) throw err.notFound('Invite not found');
  if (invite.createdBy !== user.id && !(await canManageChannel(db, invite.channelId, user.id))) {
    throw err.forbidden('Only its creator, the owner or an admin can revoke this link');
  }
  await db.update(s.channelInvites).set({ revokedAt: new Date() }).where(eq(s.channelInvites.id, invite.id));
  return c.body(null, 204);
});

/** GET /channel-invites/preview/:token — what a link points at, before the
 *  cook accepts. One uniform 404 for unknown/expired/revoked tokens so a
 *  guessed token confirms nothing. */
communityRolesRoutes.get('/channel-invites/preview/:token', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const token = c.req.param('token');
  if (!token || token.length > 200) throw err.notFound('This invite is invalid or has expired');
  const res = await db.execute(sql`select channel_id, name, kind, community_id from preview_channel_invite(${await sha256Hex(token)})`);
  const row = sqlRows<{ channel_id: string; name: string; kind: string; community_id: string | null }>(res)[0];
  if (!row) throw err.notFound('This invite is invalid or has expired');
  return c.json({ channelId: row.channel_id, name: row.name, kind: row.kind, communityId: row.community_id });
});

/** POST /channels/join/:token — accept a channel invite link. Joins ONLY the
 *  channel the token was minted for (its id is on the invite row). */
communityRolesRoutes.post('/channels/join/:token', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const token = c.req.param('token');
  if (!token || token.length > 200) throw err.notFound('This invite is invalid or has expired');
  const hash = await sha256Hex(token);
  const preview = sqlRows<{ channel_id: string | null }>(
    await db.execute(sql`select channel_id from preview_channel_invite(${hash})`),
  )[0]?.channel_id;
  const before = preview ? await myChannelRole(db, preview, user.id) : null;
  const res = await db.execute(sql`select accept_channel_invite(${hash}) as channel_id`);
  const channelId = sqlRows<{ channel_id: string | null }>(res)[0]?.channel_id;
  if (!channelId) throw err.notFound('This invite is invalid or has expired');
  // Where joining needs approval, a member's link files a request instead.
  const status = (await myChannelRole(db, channelId, user.id)) === 'pending' ? 'pending' : 'joined';
  if (status === 'pending' && before !== 'pending') {
    await db.execute(sql`select notify_channel_join_request(${channelId}::uuid)`);
  }
  return c.json({ ok: true, channelId, status });
});

// ── Community settings (owner / manager) ─────────────────────────────────────

/** PATCH /communities/:id — owner/manager edits role settings and details. */
communityRolesRoutes.patch('/communities/:id', validate(communitySettingsSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const communityId = c.req.param('id');
  const community = await db.query.communities.findFirst({ where: (cm, { eq: e }) => e(cm.id, communityId) });
  if (!community) throw err.notFound('Community not found');
  const member = await db.query.communityMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.communityId, communityId), eq(m.userId, user.id)),
    columns: { role: true },
  });
  const canManage = community.ownerId === user.id || member?.role === 'owner' || member?.role === 'moderator';
  if (!canManage) throw err.forbidden('Only an owner or manager can change community settings');
  const body = c.get('validated') as { name?: string; description?: string; membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean; membersCanPost?: boolean };
  const patch: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = body.name.trim();
    if (!name) throw err.validation('Community name is required', { name: ['required'] });
    patch.name = name;
  }
  if (body.description !== undefined) patch.description = body.description.trim() || null;
  if (body.membersCanAdd !== undefined) patch.membersCanAdd = body.membersCanAdd;
  if (body.membersCanRemove !== undefined) patch.membersCanRemove = body.membersCanRemove;
  if (body.readOnlyMembers !== undefined) patch.readOnlyMembers = body.readOnlyMembers;
  // membersCanPost is the positive switch. Writing it also keeps the legacy
  // readOnlyMembers flag in step so the two never disagree on a later read.
  if (body.membersCanPost !== undefined) {
    patch.membersCanPost = body.membersCanPost;
    patch.readOnlyMembers = !body.membersCanPost;
  } else if (body.readOnlyMembers !== undefined) {
    patch.membersCanPost = !body.readOnlyMembers;
  }
  if (Object.keys(patch).length) {
    await db.update(s.communities).set(patch).where(eq(s.communities.id, communityId));
  }
  const fresh = await db.query.communities.findFirst({ where: (cm, { eq: e }) => e(cm.id, communityId) });
  return c.json({
    id: fresh!.id,
    name: fresh!.name,
    description: fresh!.description,
    visibility: fresh!.visibility,
    membersCanAdd: fresh!.membersCanAdd,
    membersCanRemove: fresh!.membersCanRemove,
    readOnlyMembers: fresh!.readOnlyMembers,
  });
});
