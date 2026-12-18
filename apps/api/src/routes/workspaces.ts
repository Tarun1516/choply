// Route domain: workspaces — CRUD, members, invites, join requests, roles,
// audit log (API spec §2.10, F7). Permission enforcement via middleware +
// workspaceRole() with a permission option.
import { Hono } from 'hono';
import { eq, and, isNull, sql } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err, ApiError } from '../middleware/errors';
import { workspaceRole, BUILTIN_ROLE_PERMISSIONS, BUILTIN_ROLE_PERMISSIONS_KEYS } from '../middleware/workspaceRole';
import { audit, notifyInbox } from '../services/workspaceEvents';
import { sendEmail, workspaceInviteEmail } from '../services/email';
import { resolveTier } from '../middleware/entitlement';
import { extraWorkspaceBalance, consumeExtraWorkspaceSlot } from '../services/billingService';
import { triggerTask } from '../services/jobQueue';
import { trackEvent } from '../lib/metrics';
import { verifyRecentClerkSession } from '../lib/clerk';
import {
  PLANS, createWorkspaceSchema, updateWorkspaceSchema, inviteSchema, joinRequestSchema, createRoleSchema, roleChangeSchema, LIMITS, directInviteSchema, ownershipTransferSchema, deleteWorkspaceSchema, ANALYTICS_EVENTS,
} from '@choply/shared';

export const workspaceRoutes = new Hono<{ Bindings: Env }>();

/** Resource-scoped permission check for routes whose path carries an invite /
 * join-request id rather than a workspace id. The global workspaceRole()
 * middleware only authorizes a workspace that is in scope (X-Workspace-Id or a
 * :id param); without this, /invites/:id and /join-requests/:id were reachable
 * by any authenticated user who knew the resource UUID. */
async function assertWorkspacePermission(
  db: import('@choply/db').DbClient,
  userId: string,
  workspaceId: string,
  permission: string,
): Promise<void> {
  const member = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, workspaceId), eq(m.userId, userId)),
  });
  if (!member) throw err.wsForbidden();
  const builtin = BUILTIN_ROLE_PERMISSIONS[member.roleKey] as readonly string[] | undefined;
  let perms: readonly string[] = builtin ?? [];
  if (!builtin) {
    const custom = await db.query.workspaceRoles.findFirst({
      where: (r, { and, eq }) => and(eq(r.workspaceId, workspaceId), eq(r.key, member.roleKey)),
    });
    perms = (custom?.permissions as string[] | null) ?? [];
  }
  if (!perms.includes(permission)) throw err.wsRoleRequired(permission);
}

/** Role assignment guard shared by direct-add, invite-create and invite-accept.
 *  `members.manage` is held by admins, so without this an admin could invite
 *  or add an owner — a privilege escalation the PATCH role-change path
 *  already blocks. Custom roles must also exist in the workspace. */
async function assertRoleAssignable(
  db: import('@choply/db').DbClient,
  workspaceId: string,
  workspaceOwnerId: string,
  actorId: string,
  role: string,
): Promise<void> {
  if (role === 'owner' && workspaceOwnerId !== actorId) {
    throw err.forbidden('Only the owner can grant the owner role');
  }
  if (!BUILTIN_ROLE_PERMISSIONS[role]) {
    const custom = await db.query.workspaceRoles.findFirst({
      where: (r, { and, eq }) => and(eq(r.workspaceId, workspaceId), eq(r.key, role)),
      columns: { key: true },
    });
    if (!custom) throw err.validation(`Unknown role '${role}' for this workspace`, { role: ['unknown'] });
  }
}

/** POST /workspaces — plan-gated creation (§9.7). */
workspaceRoutes.post('/', validate(createWorkspaceSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  // §9.7: the plan flag governs, with team/enterprise honoured explicitly
  // (their flag is already true, this is belt-and-braces for a plan matrix
  // edit). Plans without the flag may still create one workspace per paid
  // `extra_workspace` slot — the balance is spent here.
  const planAllowsWorkspace = PLANS[tier].canCreateWorkspace || tier === 'team' || tier === 'ai_pro_plus';
  const paidSlotAvailable = planAllowsWorkspace ? false : await extraWorkspaceBalance(db, user.id) > 0;
  if (!planAllowsWorkspace && !paidSlotAvailable) {
    throw err.entitlementPlan('Workspaces require Pro or higher (FR-7.1) — or buy an extra workspace slot');
  }

  const body = c.get('validated') as { name: string; type: string; avatarUrl?: string };
  const [ws] = await db
    .insert(s.workspaces)
    .values({ name: body.name, type: body.type, avatarUrl: body.avatarUrl ?? null, ownerId: user.id, seatsIncluded: PLANS[tier].seatsPerWorkspace, planTier: tier })
    .returning();

  // Paid slot spent only now that the row exists, so a failed insert does not
  // burn the buyer's credit.
  if (!planAllowsWorkspace && paidSlotAvailable) await consumeExtraWorkspaceSlot(db, user.id);

  // Seed the four built-in roles. `has_workspace_permission()` (RLS, docs/10
  // §3.3) resolves permissions by joining workspace_members → workspace_roles
  // on role_key; with no rows present that join always returns false and every
  // RLS policy silently denies. These rows ARE the RBAC backstop.
  await db.insert(s.workspaceRoles).values(
    BUILTIN_ROLE_PERMISSIONS_KEYS.map((key) => ({
      workspaceId: ws!.id,
      key,
      name: key.charAt(0).toUpperCase() + key.slice(1),
      permissions: BUILTIN_ROLE_PERMISSIONS[key] as unknown as string[],
      isBuiltin: true,
    })),
  );

  await db.insert(s.workspaceMembers).values({ workspaceId: ws!.id, userId: user.id, roleKey: 'owner', joinedVia: 'direct' });
  await db.update(s.profiles).set({ homeWorkspaceId: ws!.id }).where(eq(s.profiles.id, user.id));
  await audit(db, { workspaceId: ws!.id, actorId: user.id, action: 'ws.created', target: { name: ws!.name, type: ws!.type } });

  return c.json({ id: ws!.id, name: ws!.name, type: ws!.type, plan: ws!.planTier, seats: ws!.seatsIncluded, role: 'owner' }, 201);
});

/** GET /workspaces — caller's memberships. */
workspaceRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const memberships = await db.query.workspaceMembers.findMany({ where: (m, { eq }) => eq(m.userId, user.id) });
  const workspaces = await Promise.all(
    memberships.map(async (m) => {
      const ws = await db.query.workspaces.findFirst({
        where: (w, { and, eq }) => and(eq(w.id, m.workspaceId), isNull(w.deletedAt)),
      });
      return ws
        ? { id: ws.id, name: ws.name, type: ws.type, plan: ws.planTier, seats: ws.seatsIncluded, role: m.roleKey }
        : null;
    }),
  );
  return c.json({ data: workspaces.filter(Boolean) });
});

/** GET /workspaces/search?name= — join-request discovery (FR-7.4). */
workspaceRoutes.get('/search', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const name = c.req.query('name');
  if (!name) throw err.validation('name is required', { name: ['required'] });

  const rows = await db.query.workspaces.findMany({
    where: (w, { and, eq, ilike }) => and(eq(w.searchable, true), isNull(w.deletedAt), ilike(w.name, `${name}%`)),
    limit: 10,
    columns: { id: true, name: true, type: true },
  });

  const withCounts = await Promise.all(
    rows.map(async (r) => {
      const members = await db.query.workspaceMembers.findMany({ where: (m, { eq }) => eq(m.workspaceId, r.id), columns: { userId: true } });
      return { id: r.id, name: r.name, type: r.type, memberCount: members.length, joinPolicy: 'request' as const };
    }),
  );
  return c.json({ data: withCounts });
});

/** GET /workspaces/:id — detail + caller's role/permissions. */
workspaceRoutes.get('/:id', workspaceRole({ membershipOnly: true , param: 'id' }), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const ws = await db.query.workspaces.findFirst({
    where: (w, { and, eq }) => and(eq(w.id, c.req.param('id')), isNull(w.deletedAt)),
  });
  if (!ws) throw err.notFound('Workspace not found');

  const member = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, ws.id), eq(m.userId, user.id)),
  });
  if (!member) throw err.wsForbidden();

  const role = member.roleKey;
  return c.json({
    id: ws.id,
    name: ws.name,
    type: ws.type,
    plan: ws.planTier,
    seats: ws.seatsIncluded,
    me: { role, permissions: BUILTIN_ROLE_PERMISSIONS[role] ?? ['recipes.read', 'pantry.read', 'calendar.read'] },
  });
});

workspaceRoutes.get('/:id/members', workspaceRole({ membershipOnly: true , param: 'id' }), async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');

  const members = await db.query.workspaceMembers.findMany({ where: (m, { eq }) => eq(m.workspaceId, wsId) });
  const rows = await Promise.all(
    members.map(async (m) => {
      const profile = await db.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, m.userId), columns: { displayName: true, avatarUrl: true } });
      return {
        userId: m.userId,
        displayName: profile?.displayName ?? null,
        avatarUrl: profile?.avatarUrl ?? null,
        role: m.roleKey,
        customRoleId: null,
        joinedAt: m.createdAt,
        invitedBy: m.invitedBy ?? null,
      };
    }),
  );
  return c.json({ data: rows });
});

/** POST /workspaces/:id/members — direct add by Owner (FR-7.2).
 *  Seat re-check runs inside a transaction with SELECT … FOR UPDATE on the
 *  workspace row so concurrent accepts cannot oversell seats (docs/10 §3.4). */
workspaceRoutes.post('/:id/members', workspaceRole({ permission: 'members.manage' , param: 'id' }), validate(directInviteSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');

  const body = c.get('validated') as { userId?: string; email?: string; role: string };
  if (!body.userId && !body.email) throw err.validation('userId or email is required');

  let targetId = body.userId;
  if (!targetId && body.email) {
    const profile = await db.query.profiles.findFirst({ where: (p, { eq }) => eq(p.email, body.email!), columns: { id: true } });
    targetId = profile?.id;
    if (!profile) throw err.notFound('No user with that email');
  }
  targetId = targetId!;

  const existing = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, wsId), eq(m.userId, targetId)),
  });
  if (existing) throw new ApiError('MEMBER_EXISTS', 'User is already a member');

  const roleWorkspace = await db.query.workspaces.findFirst({
    where: (w, { and, eq }) => and(eq(w.id, wsId), isNull(w.deletedAt)),
    columns: { ownerId: true },
  });
  if (!roleWorkspace) throw err.notFound('Workspace not found');
  const assignedRole = body.role ?? 'member';
  await assertRoleAssignable(db, wsId, roleWorkspace.ownerId, user.id, assignedRole);

  await db.transaction(async (tx) => {
    // Lock the seat counter source of record for the duration of the add.
    await tx.execute(sql`select id from workspaces where id = ${wsId}::uuid for update`);
    const ws = await tx.query.workspaces.findFirst({ where: (w, { eq }) => eq(w.id, wsId), columns: { seatsIncluded: true, type: true, planTier: true } });
    // §9.7 declares `homeWorkspaceMembers` separately from `seatsPerWorkspace`.
    // They coincide on Pro (2/2) but diverge elsewhere — AI Pro+ is 5/5 while
    // Team is unlimited members / 10 seats per workspace — so a home workspace
    // needs its own check rather than relying on the seat counter.
    if (ws && ws.type === 'home' && !ws.planTier) {
      /* planTier-less legacy row: fall through to the seat check */
    }
    const ownerTier = await resolveTier(tx as unknown as typeof db, user.id);
    if (ws?.type === 'home') {
      const memberCount = await tx.query.workspaceMembers.findMany({ where: (m, { eq }) => eq(m.workspaceId, wsId), columns: { userId: true } });
      const cap = PLANS[ownerTier].homeWorkspaceMembers;
      if (cap >= 0 && memberCount.length + 1 > cap) {
        throw err.entitlementPlan(`A home workspace holds up to ${cap} members on ${ownerTier} (FR-7.2)`);
      }
    }

    const count = await tx.query.workspaceMembers.findMany({ where: (m, { eq }) => eq(m.workspaceId, wsId), columns: { userId: true } });
    if (count.length >= (ws?.seatsIncluded ?? 2)) throw new ApiError('WS_SEAT_LIMIT', 'Workspace seats exhausted (extra seats ₹149/mo)');
    await tx.insert(s.workspaceMembers).values({ workspaceId: wsId, userId: targetId!, roleKey: assignedRole, invitedBy: user.id, joinedVia: 'direct' });
  });

  await audit(db, { workspaceId: wsId, actorId: user.id, action: 'member.added', target: { memberId: targetId, role: assignedRole } });
  await notifyInbox(db, [{ userId: targetId, type: 'ws_member_added', payload: { workspaceId: wsId } }]);
  return c.json({ ok: true }, 201);
});

/** POST /workspaces/:id/invites — email invite, 7-day TTL (FR-7.3). */
workspaceRoutes.post('/:id/invites', workspaceRole({ permission: 'members.invite' , param: 'id' }), validate(inviteSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');

  const body = c.get('validated') as { email: string; role: string };
  const inviteWorkspace = await db.query.workspaces.findFirst({
    where: (w, { and, eq }) => and(eq(w.id, wsId), isNull(w.deletedAt)),
    columns: { ownerId: true },
  });
  if (!inviteWorkspace) throw err.notFound('Workspace not found');
  await assertRoleAssignable(db, wsId, inviteWorkspace.ownerId, user.id, body.role);
  const [invite] = await db
    .insert(s.workspaceInvites)
    .values({
      workspaceId: wsId,
      email: body.email,
      roleKey: body.role,
      invitedBy: user.id,
      expiresAt: new Date(Date.now() + LIMITS.inviteTtlDays * 86_400_000),
      status: 'pending',
    })
    .returning();

  await audit(db, { workspaceId: wsId, actorId: user.id, action: 'invite.sent', target: { email: body.email, role: body.role } });
  // FR-7.3: the invitee receives push + inbox. If the email already belongs
  // to a Choply account, write their inbox row now (type 'ws_invite' matches
  // the push copy table); otherwise the row is written when they sign up
  // with this email (see POST /invites/:id/accept lookup + me.ts signup
  // backfill). Email delivery itself is handled out-of-band by the
  // notification service.
  const invitee = await db.query.profiles.findFirst({
    where: (p, { eq }) => eq(p.email, body.email),
    columns: { id: true },
  });
  const inboxRows: Array<{ userId: string; type: string; payload: Record<string, unknown> }> = [
    { userId: user.id, type: 'ws_invite_created', payload: { workspaceId: wsId, inviteId: invite!.id, email: body.email } },
  ];
  if (invitee) {
    inboxRows.push({
      userId: invitee.id,
      type: 'ws_invite',
      payload: { workspaceId: wsId, inviteId: invite!.id, invitedBy: user.id },
    });
  }
  await notifyInbox(db, inboxRows);

  // FR-7.3: deliver the invitation by email (soft-fails when Resend is not
  // configured — the in-app invite remains valid either way).
  const [workspaceRow, inviter] = await Promise.all([
    db.query.workspaces.findFirst({ where: (w, { eq }) => eq(w.id, wsId), columns: { name: true } }),
    db.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, user.id), columns: { displayName: true, email: true } }),
  ]);
  const emailResult = await sendEmail(
    c.env,
    workspaceInviteEmail({
      to: body.email,
      workspaceName: workspaceRow?.name ?? 'a Choply workspace',
      inviterName: inviter?.displayName ?? inviter?.email ?? 'A teammate',
      role: body.role,
      inviteId: invite!.id,
      appBaseUrl: c.env.APP_BASE_URL ?? 'http://localhost:8081',
    }),
  );
  if (!emailResult.sent) console.warn('[invite] email not delivered:', emailResult.reason);

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.wsInviteSent, { workspace_id: c.req.param('id') });
  return c.json({ inviteId: invite!.id, expiresAt: invite!.expiresAt, emailSent: emailResult.sent }, 201);
});

/** GET /workspaces/:id/invites — Owner/Admin pending-invite list (FR-7.3). */
workspaceRoutes.get('/:id/invites', workspaceRole({ permission: 'members.invite' , param: 'id' }), async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.workspaceInvites.findMany({
    where: (i, { and, eq }) => and(eq(i.workspaceId, c.req.param('id')), eq(i.status, 'pending')),
    orderBy: (i, { desc }) => [desc(i.createdAt)],
    limit: 50,
  });
  return c.json({
    data: rows.map((r) => ({ id: r.id, email: r.email, role: r.roleKey, expiresAt: r.expiresAt, createdAt: r.createdAt })),
  });
});

/** POST /workspaces/invites/:id/resend — extends a pending invite's TTL. */
workspaceRoutes.post('/invites/:id/resend', workspaceRole({ permission: 'members.invite' }), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const invite = await db.query.workspaceInvites.findFirst({ where: (i, { eq }) => eq(i.id, c.req.param('id')) });
  if (!invite) throw err.notFound('Invite not found');
  await assertWorkspacePermission(db, user.id, invite.workspaceId, 'members.invite');
  if (invite.status !== 'pending') throw err.conflict('Invite already resolved');

  const expiresAt = new Date(Date.now() + LIMITS.inviteTtlDays * 86_400_000);
  await db.update(s.workspaceInvites).set({ expiresAt }).where(eq(s.workspaceInvites.id, invite.id));
  await audit(db, { workspaceId: invite.workspaceId, actorId: user.id, action: 'invite.resent', target: { email: invite.email } });
  return c.json({ inviteId: invite.id, expiresAt });
});

/** DELETE /workspaces/invites/:id — revoke a pending invite (FR-7.3). */
workspaceRoutes.delete('/invites/:id', workspaceRole({ permission: 'members.invite' }), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const invite = await db.query.workspaceInvites.findFirst({ where: (i, { eq }) => eq(i.id, c.req.param('id')) });
  if (!invite) throw err.notFound('Invite not found');
  await assertWorkspacePermission(db, user.id, invite.workspaceId, 'members.invite');
  if (invite.status !== 'pending') throw err.conflict('Invite already resolved');

  await db.update(s.workspaceInvites).set({ status: 'revoked', resolvedAt: new Date(), resolvedBy: user.id }).where(eq(s.workspaceInvites.id, invite.id));
  await audit(db, { workspaceId: invite.workspaceId, actorId: user.id, action: 'invite.revoked', target: { email: invite.email } });
  return c.body(null, 204);
});

/** PATCH /workspaces/:id/members/:userId/role — role change (FR-7.2/§9.7).
 *  Owners set any role; Admins may not touch Owners. Audited + both parties
 *  notified via inbox → push fan-out. */
workspaceRoutes.patch('/:id/members/:userId/role', workspaceRole({ permission: 'members.manage' , param: 'id' }), validate(roleChangeSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');
  const targetId = c.req.param('userId');
  const body = c.get('validated') as { role: string };

  const ws = await db.query.workspaces.findFirst({ where: (w, { and, eq }) => and(eq(w.id, wsId), isNull(w.deletedAt)) });
  if (!ws) throw err.notFound('Workspace not found');
  if (targetId === ws.ownerId && body.role !== 'owner') {
    throw err.forbidden('Transfer ownership instead of demoting the owner');
  }
  if (body.role === 'owner' && ws.ownerId !== user.id) {
    throw err.forbidden('Only the owner can grant the owner role');
  }

  const target = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, wsId), eq(m.userId, targetId)),
  });
  if (!target) throw err.notFound('Member not found');

  // Custom roles must exist in this workspace (built-ins pass through).
  if (!BUILTIN_ROLE_PERMISSIONS[body.role]) {
    const custom = await db.query.workspaceRoles.findFirst({
      where: (r, { and, eq }) => and(eq(r.workspaceId, wsId), eq(r.key, body.role)),
    });
    if (!custom) throw err.validation(`Unknown role '${body.role}' for this workspace`, { role: ['unknown'] });
  }

  await db.update(s.workspaceMembers).set({ roleKey: body.role }).where(and(eq(s.workspaceMembers.workspaceId, wsId), eq(s.workspaceMembers.userId, targetId)));
  await audit(db, { workspaceId: wsId, actorId: user.id, action: 'role.change', target: { memberId: targetId, fromRole: target.roleKey, toRole: body.role } });
  await notifyInbox(db, [
    { userId: targetId, type: 'ws_role_changed', payload: { workspaceId: wsId, role: body.role } },
    { userId: ws.ownerId, type: 'ws_role_changed', payload: { workspaceId: wsId, memberId: targetId, role: body.role } },
  ]);
  return c.json({ ok: true, memberId: targetId, role: body.role });
});

/** POST /invites/:id/accept | /decline — invitee flow. */
workspaceRoutes.post('/invites/:id/accept', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const invite = await db.query.workspaceInvites.findFirst({ where: (i, { eq }) => eq(i.id, c.req.param('id')) });
  if (!invite) throw err.notFound('Invite not found');
  if (invite.expiresAt < new Date()) throw new ApiError('INVITE_EXPIRED', 'Invite has expired');
  if (invite.status !== 'pending') throw err.conflict('Invite already resolved');

  // Identity binding (docs/10 §3.4): the ACCEPTING user must be the invitee.
  // Previously this looked the profile up by `invite.email` and added THAT
  // profile, so any authenticated holder of an invite id could accept on
  // someone else's behalf. Compare the caller's own verified email
  // (citext-equivalent, case-insensitive) against the invite.
  const callerEmail = (user.email ?? '').trim().toLowerCase();
  const inviteEmail = String(invite.email).trim().toLowerCase();
  if (!callerEmail) throw err.forbidden('Account has no verified email');
  if (callerEmail !== inviteEmail) throw err.forbidden('Invite is addressed to a different account');

  // The profile to add is now unambiguously the caller's own.
  const profile = await db.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, user.id) });
  if (!profile) throw err.conflict('No profile for the authenticated account');

  // Same seat TOCTOU guard as the direct-add path (docs/10 §3.4).
  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from workspaces where id = ${invite.workspaceId}::uuid for update`);
    const ws = await tx.query.workspaces.findFirst({ where: (w, { eq }) => eq(w.id, invite.workspaceId), columns: { seatsIncluded: true, ownerId: true } });
    if (!ws) throw err.notFound('Workspace not found');
    // A pre-fix invite may carry role='owner'. Re-check at accept time so an
    // admin-created invite cannot mint a second owner.
    await assertRoleAssignable(
      tx as unknown as import('@choply/db').DbClient,
      invite.workspaceId,
      ws.ownerId,
      invite.invitedBy,
      invite.roleKey,
    );
    const count = await tx.query.workspaceMembers.findMany({ where: (m, { eq }) => eq(m.workspaceId, invite.workspaceId), columns: { userId: true } });
    if (count.length >= (ws.seatsIncluded ?? 2)) throw new ApiError('WS_SEAT_LIMIT', 'Workspace seats exhausted');
    await tx.insert(s.workspaceMembers).values({ workspaceId: invite.workspaceId, userId: profile.id, roleKey: invite.roleKey, joinedVia: 'invite' });
    await tx.update(s.workspaceInvites).set({ status: 'accepted', resolvedAt: new Date(), resolvedBy: user.id }).where(eq(s.workspaceInvites.id, invite.id));
  });

  // FR-7.3: BOTH parties get notified on accept.
  await audit(db, { workspaceId: invite.workspaceId, actorId: user.id, action: 'invite.accepted', target: { inviteeId: profile.id, email: invite.email } });
  await notifyInbox(db, [
    { userId: profile.id, type: 'ws_invite_accepted', payload: { workspaceId: invite.workspaceId } },
    { userId: invite.invitedBy, type: 'ws_invite_accepted', payload: { workspaceId: invite.workspaceId, inviteeEmail: invite.email } },
  ]);

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.wsInviteResolved, { workspace_id: invite.workspaceId, outcome: 'accept' });
  return c.json({ workspaceId: invite.workspaceId });
});

workspaceRoutes.post('/invites/:id/decline', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const invite = await db.query.workspaceInvites.findFirst({ where: (i, { eq }) => eq(i.id, c.req.param('id')) });
  if (!invite) throw err.notFound('Invite not found');
  if (invite.status !== 'pending') throw err.conflict('Invite already resolved');
  await db.update(s.workspaceInvites).set({ status: 'declined' }).where(eq(s.workspaceInvites.id, invite.id));

  // FR-7.3: on decline, notification goes to both owner and invitee only.
  const user = c.get('user');
  await audit(db, { workspaceId: invite.workspaceId, actorId: user.id, action: 'invite.declined', target: { email: invite.email } });
  await notifyInbox(db, [
    { userId: user.id, type: 'ws_invite_declined', payload: { workspaceId: invite.workspaceId } },
    { userId: invite.invitedBy, type: 'ws_invite_declined', payload: { workspaceId: invite.workspaceId, inviteeEmail: invite.email } },
  ]);
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.wsInviteResolved, { workspace_id: invite.workspaceId, outcome: 'decline' });
  return c.body(null, 204);
});

/** POST /workspaces/:id/join-requests — FR-7.4. */
workspaceRoutes.post('/:id/join-requests', workspaceRole({ membershipOnly: true , param: 'id' }), validate(joinRequestSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');

  const pending = await db.query.workspaceJoinRequests.findMany({
    where: (j, { and, eq }) => and(eq(j.workspaceId, wsId), eq(j.requesterId, user.id), eq(j.status, 'pending')),
    columns: { id: true },
  });
  if (pending.length >= LIMITS.joinRequestsPendingMax) throw err.conflict('Too many pending join requests');

  // Anti-spam rate limit (docs/06 §5.3): max N join requests per user per 24h.
  const dayAgo = new Date(Date.now() - 86_400_000);
  const recent = await db.query.workspaceJoinRequests.findMany({
    where: (j, { and, eq, gte }) => and(eq(j.requesterId, user.id), gte(j.createdAt, dayAgo)),
    columns: { id: true },
  });
  if (recent.length >= LIMITS.joinRequestsPerDay) throw err.rateLimited(86_400);

  const body = c.get('validated') as { message?: string };
  const [row] = await db
    .insert(s.workspaceJoinRequests)
    .values({ workspaceId: wsId, requesterId: user.id, message: body.message ?? null, status: 'pending' })
    .returning();

  // Notify every member holding members.approve (Owner/Admins).
  const approvers = await db
    .select({ userId: s.workspaceMembers.userId, roleKey: s.workspaceMembers.roleKey })
    .from(s.workspaceMembers)
    .where(eq(s.workspaceMembers.workspaceId, wsId));
  await audit(db, { workspaceId: wsId, actorId: user.id, action: 'join_request.sent' });
  await notifyInbox(db, approvers
    .filter((m) => (BUILTIN_ROLE_PERMISSIONS[m.roleKey] ?? []).includes('members.approve'))
    .map((m) => ({ userId: m.userId, type: 'ws_join_request', payload: { requestId: row!.id, requesterName: user.email ?? 'A cook' } })));

  return c.json({ requestId: row!.id }, 201);
});

workspaceRoutes.post('/join-requests/:id/accept', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const req = await db.query.workspaceJoinRequests.findFirst({ where: (j, { eq }) => eq(j.id, c.req.param('id')) });
  if (!req) throw err.notFound('Join request not found');
  // Mirror the invite path's guards (docs/10 §3.4): a resolved request must not
  // be re-accepted, and seats are re-checked under a row lock so concurrent
  // approvals cannot oversell the workspace.
  if (req.status !== 'pending') throw err.conflict('Request already resolved');

  const member = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, req.workspaceId), eq(m.userId, user.id)),
  });
  const perms = member ? BUILTIN_ROLE_PERMISSIONS[member.roleKey] ?? [] : [];
  if (!perms.includes('members.approve')) throw err.wsRoleRequired('members.approve');

  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from workspaces where id = ${req.workspaceId}::uuid for update`);
    const ws = await tx.query.workspaces.findFirst({ where: (w, { eq }) => eq(w.id, req.workspaceId), columns: { seatsIncluded: true } });
    const rows = await tx.query.workspaceMembers.findMany({ where: (m, { eq }) => eq(m.workspaceId, req.workspaceId), columns: { userId: true } });
    const already = rows.some((r) => r.userId === req.requesterId);
    if (!already && rows.length >= (ws?.seatsIncluded ?? 2)) throw new ApiError('WS_SEAT_LIMIT', 'Workspace seats exhausted');
    if (already) throw new ApiError('MEMBER_EXISTS', 'Requester is already a member');
    await tx.insert(s.workspaceMembers).values({ workspaceId: req.workspaceId, userId: req.requesterId, roleKey: 'member', joinedVia: 'request' });
    await tx.update(s.workspaceJoinRequests).set({ status: 'accepted', resolvedBy: user.id, resolvedAt: new Date() }).where(eq(s.workspaceJoinRequests.id, req.id));
  });

  await audit(db, { workspaceId: req.workspaceId, actorId: user.id, action: 'join_request.accepted', target: { requesterId: req.requesterId } });
  await notifyInbox(db, [
    { userId: req.requesterId, type: 'ws_join_resolved', payload: { workspaceId: req.workspaceId, accepted: true } },
    { userId: user.id, type: 'ws_join_resolved', payload: { workspaceId: req.workspaceId, requesterId: req.requesterId, accepted: true } },
  ]);
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.wsJoinRequestResolved, { workspace_id: req.workspaceId, outcome: 'accept' });

  return c.json({ workspaceId: req.workspaceId });
});

workspaceRoutes.post('/join-requests/:id/decline', workspaceRole({ permission: 'members.approve' }), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const req = await db.query.workspaceJoinRequests.findFirst({ where: (j, { eq }) => eq(j.id, c.req.param('id')) });
  if (!req) throw err.notFound('Join request not found');
  await assertWorkspacePermission(db, user.id, req.workspaceId, 'members.approve');
  if (req.status !== 'pending') throw err.conflict('Request already resolved');
  await db.update(s.workspaceJoinRequests).set({ status: 'declined' }).where(eq(s.workspaceJoinRequests.id, req.id));

  await audit(db, { workspaceId: req.workspaceId, actorId: user.id, action: 'join_request.declined', target: { requesterId: req.requesterId } });
  await notifyInbox(db, [
    { userId: req.requesterId, type: 'ws_join_resolved', payload: { workspaceId: req.workspaceId, accepted: false } },
    { userId: user.id, type: 'ws_join_resolved', payload: { workspaceId: req.workspaceId, requesterId: req.requesterId, accepted: false } },
  ]);
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.wsJoinRequestResolved, { workspace_id: req.workspaceId, outcome: 'decline' });
  return c.body(null, 204);
});

/** GET /workspaces/:id/audit-log — Team+ (30-day retention, §9.7).
 *  FR-7.7 / docs/10 §3.1: reading the audit trail requires `audit.read`,
 *  which is Owner/Admin only. This route was `membershipOnly`, so ANY member
 *  (including the plain `member` role) could read the full B2B dispute trail. */
workspaceRoutes.get('/:id/audit-log', workspaceRole({ permission: 'audit.read', param: 'id' }), async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');

  const ws = await db.query.workspaces.findFirst({ where: (w, { eq }) => eq(w.id, wsId), columns: { planTier: true } });
  // FR-7.7 + PRD §9.7: audit log is a Team+ surface. The gate must follow the
  // caller's LIVE subscription, not the workspace's stored planTier: that column
  // is stamped from the creator's tier at creation and never downgraded, so a
  // lapsed Team subscription would keep exporting the full dispute trail.
  // Free/Pro/home tiers have no audit retention — reads are gated, and the
  // retention sweep purges their rows (see auditRetentionSweep.job.ts).
  const user = c.get('user');
  const liveTier = await resolveTier(db, user.id);
  if (liveTier !== 'team' && liveTier !== 'enterprise') {
    throw err.entitlementPlan('Audit log requires the Team plan');
  }
  const planTier = (ws?.planTier ?? liveTier) as keyof typeof PLANS;
  const retentionDays = PLANS[liveTier]?.auditRetentionDays ?? 0;
  const cutoff = retentionDays > 0 ? new Date(Date.now() - retentionDays * 86_400_000) : null;

  const rows = await db.query.workspaceAuditLog.findMany({
    where: (a, { and, eq, gte }) => {
      const conds = [eq(a.workspaceId, wsId)];
      if (cutoff) conds.push(gte(a.createdAt, cutoff));
      return and(...conds);
    },
    orderBy: (a, { desc }) => [desc(a.createdAt)],
    limit: 50,
  });
  return c.json({
    data: rows.map((r) => ({
      id: r.id,
      actorId: r.actorId,
      action: r.action,
      targetType: (r.target as { type?: string } | null)?.type ?? null,
      targetId: (r.target as { id?: string } | null)?.id ?? null,
      metadata: r.target,
      createdAt: r.createdAt,
    })),
    page: { nextCursor: null, hasMore: false },
  });
});

/** GET /workspaces/:id/roles — built-ins + custom bundles. */
workspaceRoutes.get('/:id/roles', workspaceRole({ membershipOnly: true , param: 'id' }), async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');

  const custom = await db.query.workspaceRoles.findMany({ where: (r, { eq }) => eq(r.workspaceId, wsId) });
  return c.json({
    data: [
      ...Object.entries(BUILTIN_ROLE_PERMISSIONS).map(([key, permissions]) => ({ id: key, key, name: key, permissions })),
      ...custom.map((r) => ({ id: r.key, key: r.key, name: r.name, permissions: r.permissions })),
    ],
  });
});

/** POST /workspaces/:id/roles — Team+ custom roles (§9.7). */
workspaceRoutes.post('/:id/roles', workspaceRole({ permission: 'members.manage' , param: 'id' }), validate(createRoleSchema), async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, c.get('user').id);
  // §9.7 declares `roles: 'basic' | 'full' | 'custom'`; custom authoring is
  // gated on the flag rather than a hardcoded tier list, so a plan-matrix edit
  // takes effect without touching this route.
  if (PLANS[tier].roles !== 'custom') throw err.entitlementPlan('Custom roles require the Team plan');

  const body = c.get('validated') as { name: string; permissions: string[] };
  const key = body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  const [row] = await db
    .insert(s.workspaceRoles)
    .values({ workspaceId: c.req.param('id'), key, name: body.name, permissions: body.permissions, isBuiltin: false })
    .returning();
  return c.json({ id: row!.key, key: row!.key, name: row!.name, permissions: row!.permissions }, 201);
});

/** DELETE /workspaces/:id/members/:userId — remove member or self-leave
 *  (FR-7.6). Owners cannot be removed (transfer first). Removal also deletes
 *  the leaver's recipe_key_envelopes for workspace recipes (docs/10 §2.6
 *  forward-only posture: membership row + grants go; history stays as-read).
 *  PowerSync buckets are keyed on workspace_members, so sync access stops
 *  implicitly when the row is deleted. */
workspaceRoutes.delete('/:id/members/:userId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');
  const targetId = c.req.param('userId');

  const ws = await db.query.workspaces.findFirst({
    where: (w, { and, eq }) => and(eq(w.id, wsId), isNull(w.deletedAt)),
  });
  if (!ws) throw err.notFound('Workspace not found');
  if (ws.ownerId === targetId && targetId !== user.id) throw err.forbidden('Owners cannot be removed — transfer ownership first');

  const actor = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, wsId), eq(m.userId, user.id)),
  });
  const selfLeave = user.id === targetId;
  if (!selfLeave) {
    const perms = actor ? BUILTIN_ROLE_PERMISSIONS[actor.roleKey] ?? [] : [];
    if (!perms.includes('members.manage')) throw err.wsRoleRequired('members.manage');
  }
  if (!actor && !selfLeave) throw err.wsForbidden();

  const target = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, wsId), eq(m.userId, targetId)),
  });
  if (!target) throw err.notFound('Member not found');

  await db.transaction(async (tx) => {
    await tx.delete(s.workspaceMembers).where(and(eq(s.workspaceMembers.workspaceId, wsId), eq(s.workspaceMembers.userId, targetId)));
    // Revoke every personal grant the leaver held on workspace-owned recipes.
    await tx.execute(sql`
      delete from recipe_key_envelopes e
      where e.principal_type = 'user'
        and e.principal_id = ${targetId}::uuid
        and e.recipe_id in (select id from recipes where workspace_id = ${wsId}::uuid)
    `);
    // Bump the workspace vault key epoch (docs/10 §2.6). The actual re-wrap
    // is client-side; this marker tells members to re-wrap on next unlock.
    await tx.update(s.workspaces).set({ vaultKeyEpoch: sql`coalesce(vault_key_epoch, 1) + 1` }).where(eq(s.workspaces.id, wsId));
    // ADR-0010 forward-only rotation bookkeeping: stamp the rotation epoch so
    // clients know to seal NEW content under a fresh key version. History
    // stays accepted-as-read under the old key — "you keep what you knew; you
    // get nothing new." The actual re-wrap is client-side (server never sees
    // keys); this epoch marker is what members' apps watch to rotate.
    await tx.execute(sql`
      insert into inbox_items (user_id, type, payload)
      select wm.user_id, 'ws_key_rotated', jsonb_build_object('workspaceId', ${wsId}::uuid, 'event', 'member_removed', 'memberId', ${targetId}::uuid)
      from workspace_members wm where wm.workspace_id = ${wsId}::uuid
    `);
    // Home-workspace pointer cleanup for home workspaces.
    await tx.update(s.profiles).set({ homeWorkspaceId: null }).where(and(eq(s.profiles.id, targetId), eq(s.profiles.homeWorkspaceId, wsId)));
  });

  await audit(db, {
    workspaceId: wsId,
    actorId: user.id,
    action: 'member.removed',
    target: { memberId: targetId, selfLeave },
  });
  // FR-7.6 / docs/10 §2.6: member removal MUST enqueue workspace key rotation.
  // The task existed and `workspace-key-rotation` was already in the TaskId
  // union, but nothing ever called `triggerTask`, so the rotation never ran and
  // the removal was not reflected in the key-rotation ledger (P0-11).
  void triggerTask(c.env, 'workspace-key-rotation', { workspaceId: wsId, memberId: targetId, reason: selfLeave ? 'self_leave' : 'member_removed' });
  // FR-7.3/7.6: BOTH parties are notified (self-leave included — the
  // owner must know someone left).
  if (selfLeave) {
    await notifyInbox(db, [
      { userId: targetId, type: 'ws_member_removed', payload: { workspaceId: wsId, selfLeave: true } },
      { userId: ws.ownerId, type: 'ws_member_removed', payload: { workspaceId: wsId, memberId: targetId, selfLeave: true } },
    ]);
  } else {
    await notifyInbox(db, [
      { userId: targetId, type: 'ws_member_removed', payload: { workspaceId: wsId, selfLeave: false } },
      { userId: ws.ownerId, type: 'ws_member_removed', payload: { workspaceId: wsId, memberId: targetId, selfLeave: false } },
    ]);
  }
  return c.body(null, 204);
});

/** POST /workspaces/:id/rotate-key — Owner-only explicit rotation
 *  (FR-6.4/7.6): bumps vaultKeyEpoch + notifies every remaining member to
 *  re-wrap their envelopes on next unlock. The actual key material lives on
 *  the client; the server only records that a rotation happened. */
workspaceRoutes.post('/:id/rotate-key', workspaceRole({ permission: 'members.manage' , param: 'id' }), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');
  const ws = await db.query.workspaces.findFirst({ where: (w, { and, eq }) => and(eq(w.id, wsId), isNull(w.deletedAt)) });
  if (!ws) throw err.notFound('Workspace not found');
  if (ws.ownerId !== user.id) throw err.forbidden('Only the owner can rotate the workspace vault key');

  const [row] = await db
    .update(s.workspaces)
    .set({ vaultKeyEpoch: sql`coalesce(vault_key_epoch, 1) + 1`, updatedAt: new Date() })
    .where(eq(s.workspaces.id, wsId))
    .returning({ epoch: s.workspaces.vaultKeyEpoch });
  await db.execute(sql`
    insert into inbox_items (user_id, type, payload)
    select wm.user_id, 'ws_key_rotated', jsonb_build_object('workspaceId', ${wsId}::uuid, 'event', 'explicit_rotation', 'epoch', ${row?.epoch ?? 1})
    from workspace_members wm where wm.workspace_id = ${wsId}::uuid
  `);
  await audit(db, { workspaceId: wsId, actorId: user.id, action: 'ws.key_rotated' });
  return c.json({ epoch: row?.epoch ?? 1 }, 200);
});

/** POST /workspaces/:id/members/:userId/transfer-owner — ADR-0008.
 *  Requires the Owner's recent Clerk session re-auth (Clerk-native;
 *  verifies a session active within the last 5 minutes) and moves
 *  role, billing ownership, and key-admin in one transaction. */
workspaceRoutes.post('/:id/members/:userId/transfer-owner', validate(ownershipTransferSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');
  const targetId = c.req.param('userId');

  const ws = await db.query.workspaces.findFirst({ where: (w, { and, eq }) => and(eq(w.id, wsId), isNull(w.deletedAt)) });
  if (!ws) throw err.notFound('Workspace not found');
  if (ws.ownerId !== user.id) throw err.forbidden('Only the owner can transfer ownership');

  const body = c.get('validated') as { password: string };
  if (!body.password || !user.clerkSub) throw err.validation('re-authentication is required to transfer ownership');
  const ok = await verifyRecentClerkSession(user.clerkSub, c.env).catch(() => false);
  if (!ok) throw err.authInvalid('Recent session re-authentication failed (sign in again to confirm)');

  const targetMember = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, wsId), eq(m.userId, targetId)),
  });
  if (!targetMember) throw err.notFound('Target member not found in this workspace');

  await db.transaction(async (tx) => {
    await tx.update(s.workspaces).set({ ownerId: targetId }).where(eq(s.workspaces.id, wsId));
    // Demote the outgoing owner to admin; promote the new owner. Custom roles
    // on the target are replaced by the owner builtin (key-admin envelope).
    await tx
      .update(s.workspaceMembers)
      .set({ roleKey: 'admin' })
      .where(and(eq(s.workspaceMembers.workspaceId, wsId), eq(s.workspaceMembers.userId, user.id)));
    await tx
      .update(s.workspaceMembers)
      .set({ roleKey: 'owner' })
      .where(and(eq(s.workspaceMembers.workspaceId, wsId), eq(s.workspaceMembers.userId, targetId)));
  });

  await audit(db, { workspaceId: wsId, actorId: user.id, action: 'ws.transferred', target: { fromOwner: user.id, toOwner: targetId } });
  await notifyInbox(db, [
    { userId: targetId, type: 'ws_ownership_transferred', payload: { workspaceId: wsId } },
    { userId: user.id, type: 'ws_ownership_transferred', payload: { workspaceId: wsId, transferredTo: targetId } },
  ]);
  return c.json({ ok: true, newOwnerId: targetId });
});

/** PATCH /workspaces/:id — settings.update (FR-7.1): rename, avatar,
 *  joinability. Owner + Admin only (docs/10 §3.2 — Editor/Member excluded).
 *  Gated on the workspace in the PATH (membership resolved directly), not on
 *  the X-Workspace-Id header — a settings edit always targets :id. */
workspaceRoutes.patch('/:id', validate(updateWorkspaceSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');

  const ws = await db.query.workspaces.findFirst({ where: (w, { and, eq }) => and(eq(w.id, wsId), isNull(w.deletedAt)) });
  if (!ws) throw err.notFound('Workspace not found');

  const member = await db.query.workspaceMembers.findFirst({
    where: (wm, { and, eq }) => and(eq(wm.workspaceId, wsId), eq(wm.userId, user.id)),
  });
  if (!member) throw err.wsForbidden();
  const perms = BUILTIN_ROLE_PERMISSIONS[member.roleKey] ?? ['recipes.read', 'pantry.read', 'calendar.read'];
  if (!perms.includes('members.manage')) throw err.wsRoleRequired('members.manage');

  const body = c.get('validated') as { name?: string; avatarUrl?: string | null; searchable?: boolean };
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (body.name !== undefined) patch.name = body.name.trim();
  if (body.avatarUrl !== undefined) patch.avatarUrl = body.avatarUrl;
  // Joinability (FR-6.4 search index) is Owner-only, matching workspace.delete.
  if (body.searchable !== undefined) {
    if (ws.ownerId !== user.id) throw err.forbidden('Only the owner can change workspace discoverability');
    patch.searchable = body.searchable;
  }

  const [updated] = await db.update(s.workspaces).set(patch).where(eq(s.workspaces.id, wsId)).returning();
  await audit(db, {
    workspaceId: wsId,
    actorId: user.id,
    action: 'ws.updated',
    target: { fields: Object.keys(patch).filter((f) => f !== 'updatedAt') },
  });
  return c.json({ id: updated!.id, name: updated!.name, avatarUrl: updated!.avatarUrl, searchable: updated!.searchable, type: updated!.type, plan: updated!.planTier });
});

/** DELETE /workspaces/:id — Owner only, 7-day soft-delete (FR-7.6). */
workspaceRoutes.delete('/:id', workspaceRole({ permission: 'billing.manage' , param: 'id' }), validate(deleteWorkspaceSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.req.param('id');

  const ws = await db.query.workspaces.findFirst({ where: (w, { and, eq }) => and(eq(w.id, wsId), isNull(w.deletedAt)) });
  if (!ws) throw err.notFound('Workspace not found');
  if (ws.ownerId !== user.id) throw err.forbidden('Only the workspace owner can delete it');

  // FR-7.6: deleting a workspace requires the Owner + typed confirmation
  // (the workspace name). Enforced server-side, not just in the UI.
  const body = c.get('validated') as { confirmName?: string };
  if (!body?.confirmName || body.confirmName.trim() !== ws.name) {
    throw err.validation('Type the workspace name to confirm deletion', { confirmName: ['must match the workspace name'] });
  }

  const purgeAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
  await db.update(s.workspaces).set({ deletedAt: new Date() }).where(eq(s.workspaces.id, ws.id));
  return c.json({ purgeAt }, 202);
});

/** POST /workspaces/:id/restore — Owner clears the soft-delete before the
 *  7-day purge sweep runs (ADR-0008 restorable-by-the-Owner window). */
workspaceRoutes.post('/:id/restore', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const ws = await db.query.workspaces.findFirst({ where: (w, { eq }) => eq(w.id, c.req.param('id')) });
  if (!ws) throw err.notFound('Workspace not found');
  if (ws.ownerId !== user.id) throw err.forbidden('Only the workspace owner can restore it');
  if (!ws.deletedAt) return c.json({ ok: true, restored: false, note: 'Workspace was not deleted' });

  await db.update(s.workspaces).set({ deletedAt: null }).where(eq(s.workspaces.id, ws.id));
  await audit(db, { workspaceId: ws.id, actorId: user.id, action: 'ws.restored' });
  return c.json({ ok: true, restored: true });
});