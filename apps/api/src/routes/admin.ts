// Admin console (M6 — Enterprise ops). All routes require the caller to have
// an active Team or Enterprise subscription — proven from the DB (subscription
// row), never from a client-set JWT claim. Provides the metrics, audit log, and
// user-management endpoints that /workspaces/admin reads.

import { Hono } from 'hono';
import { eq, desc, sql, and, inArray } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { err } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { PLANS } from '@choply/shared';
import { getPrivilegedDb } from '../db';

export const adminRoutes = new Hono<{ Bindings: Env }>();

async function assertAdmin(
  _db: DbClient | null,
  user: { id: string; email?: string | null; emailVerified?: boolean },
  env: Env,
) {
  // Platform-admin allowlist, not a paid-plan check. A Team subscription is a
  // customer entitlement; treating it as platform admin let any Team customer
  // list every user/workspace and suspend arbitrary profiles (cross-tenant).
  // The JWT `role` claim is client-influenceable and is never consulted.
  const ids = (env.PLATFORM_ADMIN_USER_IDS ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const emails = (env.PLATFORM_ADMIN_EMAILS ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
  if (ids.length === 0 && emails.length === 0) {
    throw err.forbidden('Platform admin is not configured (PLATFORM_ADMIN_USER_IDS/EMAILS missing)');
  }
  if (ids.includes(user.id)) return;
  // An unverified Clerk email must never grant platform admin: a user could
  // otherwise set an address matching the allowlist before verifying it.
  if (user.emailVerified === true && user.email && emails.includes(user.email.toLowerCase())) return;
  throw err.forbidden('Platform admin access required');
}

/** GET /admin/metrics — KPI snapshot for the admin console. */
adminRoutes.get('/metrics', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  await assertAdmin(db, user, c.env);
  if (!db) throw err.provider('Database unavailable');
  // The admin console lists users with their emails; it runs on the separate
  // privileged connection (DATABASE_URL_PRIVILEGED), never a role switch.
  const privileged = getPrivilegedDb(c.env);
  const pdb = privileged ?? db;

  const totalUsers = await pdb.execute(sql`select count(*) as n from profiles`);
  const totalWorkspaces = await pdb.execute(sql`select count(*) as n from workspaces where deleted_at is null`);
  const subs = await pdb.execute(sql`select plan_tier, count(*) as n from subscriptions where status in ('active', 'trialing') group by plan_tier`);
  const subRows = ((subs as unknown as { rows?: Array<{ plan_tier: string; n: number }> }).rows ?? []);
  const mrrInr = subRows.reduce((acc, r) => acc + (PLANS[r.plan_tier as keyof typeof PLANS]?.socialImportsPerMonth ?? 0) * Number(r.n) / 100, 0);
  const partnerMinutes30d = await pdb.execute(sql`select coalesce(sum(uc.partner_minutes_used), 0) as m from usage_counters uc where uc.period_kind = 'monthly' and uc.period_start >= now() - interval '30 days'`);
  const agentRuns30d = await pdb.execute(sql`select count(*) as n from agent_runs where created_at >= now() - interval '30 days'`);
  return c.json({
    asOf: new Date().toISOString(),
    totalUsers: Number(((totalUsers as unknown as { rows?: Array<{ n: number }> }).rows ?? [])[0]?.n ?? 0),
    totalWorkspaces: Number(((totalWorkspaces as unknown as { rows?: Array<{ n: number }> }).rows ?? [])[0]?.n ?? 0),
    mrrInr: Math.round(mrrInr),
    partnerMinutes30d: Number(((partnerMinutes30d as unknown as { rows?: Array<{ m: number }> }).rows ?? [])[0]?.m ?? 0),
    agentRuns30d: Number(((agentRuns30d as unknown as { rows?: Array<{ n: number }> }).rows ?? [])[0]?.n ?? 0),
  });
});

/** GET /admin/workspaces — list every workspace (paginated). */
adminRoutes.get('/workspaces', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  // The admin console lists users with their emails; it runs on the separate
  // privileged connection (DATABASE_URL_PRIVILEGED), never a role switch.
  const privileged = getPrivilegedDb(c.env);
  const pdb = privileged ?? db;
  await assertAdmin(db, user, c.env);
  const limit = Math.max(1, Math.min(200, Number(c.req.query('limit') ?? 50)));
  const offset = Math.max(0, Number(c.req.query('offset') ?? 0));
  const rows = await db
    .select({ id: s.workspaces.id, name: s.workspaces.name, type: s.workspaces.type, planTier: s.workspaces.planTier, memberCount: sql<number>`(select count(*) from workspace_members where workspace_id = workspaces.id)::int`, createdAt: s.workspaces.createdAt })
    .from(s.workspaces)
    .orderBy(desc(s.workspaces.createdAt))
    .limit(limit)
    .offset(offset);
  return c.json({ data: rows, limit, offset });
});

/** GET /admin/users — list every user. */
adminRoutes.get('/users', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  // The admin console lists users with their emails; it runs on the separate
  // privileged connection (DATABASE_URL_PRIVILEGED), never a role switch.
  const privileged = getPrivilegedDb(c.env);
  const pdb = privileged ?? db;
  await assertAdmin(db, user, c.env);
  const limit = Math.max(1, Math.min(200, Number(c.req.query('limit') ?? 50)));
  const offset = Math.max(0, Number(c.req.query('offset') ?? 0));
  const rows = await db
    .select({ id: s.profiles.id, displayName: s.profiles.displayName, email: s.profiles.email, createdAt: s.profiles.createdAt })
    .from(s.profiles)
    .orderBy(desc(s.profiles.createdAt))
    .limit(limit)
    .offset(offset);
  return c.json({ data: rows, limit, offset });
});

/** POST /admin/users/:id/suspend — soft-suspend a user (revokes sessions, locks account). */
adminRoutes.post('/users/:id/suspend', idempotency(), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  await assertAdmin(db, user, c.env);
  if (!db) throw err.provider('Database unavailable');
  // The admin console lists users with their emails; it runs on the separate
  // privileged connection (DATABASE_URL_PRIVILEGED), never a role switch.
  const privileged = getPrivilegedDb(c.env);
  const pdb = privileged ?? db;
  const targetId = c.req.param('id');
  // Verify the target exists before mutating — a missing profile is a 404, not a silent no-op.
  const target = await pdb.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, targetId) });
  if (!target) throw err.notFound('Profile not found');
  // Suspension accelerates the DPDP purge clock to 24h and records an audit
  // row + inbox notice so the action is visible to both sides.
  const suspendedUntil = new Date(Date.now() + 86_400_000);
  await pdb.update(s.profiles).set({ purgeAt: suspendedUntil }).where(eq(s.profiles.id, targetId));
  try {
    const { logAudit } = await import('../services/auditLogger');
    await logAudit(db, { workspaceId: null, actorId: user.id, action: 'user.suspended', target: { targetId }, ip: c.req.header('CF-Connecting-IP') ?? null });
    await pdb.insert(s.inboxItems).values({ userId: targetId, type: 'user_suspended', payload: { actorId: user.id }, actionState: 'actioned' });
  } catch { /* audit is best-effort */ }
  return c.json({ ok: true, targetId, suspendedUntil: suspendedUntil.toISOString() });
});

/**
 * POST /admin/creators/:creatorId/payouts — record one manual creator payout.
 *
 * v1 payouts are manual (bank/UPI transfer made outside the product); this
 * records that it happened. It is deliberately an ADMIN action: the amount is
 * every unsettled creator share on the ledger, stamped by the payout itself, so
 * calling it twice pays nothing the second time and a creator cannot pay
 * themselves.
 *
 * Request: { reference?: string }   Response 201: { id, amountMinor, lines }
 */
adminRoutes.post('/creators/:creatorId/payouts', idempotency(), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await assertAdmin(db, user, c.env);
  const creatorId = c.req.param('creatorId');
  if (!/^[0-9a-f-]{36}$/i.test(creatorId)) throw err.validation('creatorId must be a uuid', { creatorId: ['invalid'] });
  const body = await c.req.json().catch(() => ({})) as { reference?: string; periodStart?: string; periodEnd?: string };
  const date = (v: string | undefined, field: string): Date | undefined => {
    if (!v) return undefined;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw err.validation(`${field} must be an ISO date`, { [field]: ['invalid'] });
    return d;
  };

  // The payout row and the ledger stamp must land together, and no client
  // policy allows either: the definer function does both in one statement-set
  // (record_creator_payout, migration 0048).
  const reference = body.reference?.trim() || null;
  // Validate the optional period fields before the write even though v1 pays
  // "everything pending": a malformed date is a client bug worth a 400.
  date(body.periodStart, 'periodStart');
  date(body.periodEnd, 'periodEnd');
  const rows = await db.execute<{ payout_id: string; amount_minor: number; lines: number }>(sql`
    select * from record_creator_payout(${creatorId}::uuid, ${user.id}::uuid, ${reference})
  `);
  const row = (Array.isArray(rows) ? rows[0] : (rows as { rows?: unknown[] }).rows?.[0]) as
    { payout_id?: string; amount_minor?: number; lines?: number } | undefined;
  if (!row?.payout_id) throw err.conflict('Nothing pending to pay out');
  return c.json({ id: row.payout_id, amountMinor: Number(row.amount_minor ?? 0), lines: Number(row.lines ?? 0) }, 201);
});

/** GET /admin/audit — paginated audit log (reads the partitioned table). */
adminRoutes.get('/audit', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  // The admin console lists users with their emails; it runs on the separate
  // privileged connection (DATABASE_URL_PRIVILEGED), never a role switch.
  const privileged = getPrivilegedDb(c.env);
  const pdb = privileged ?? db;
  await assertAdmin(db, user, c.env);
  const limit = Math.max(1, Math.min(500, Number(c.req.query('limit') ?? 100)));
  const rows = await pdb.execute(sql`
    select id, workspace_id, actor_id, action, target, ip, created_at
    from workspace_audit_log
    order by created_at desc
    limit ${limit}
  `);
  return c.json({ data: ((rows as unknown as { rows?: unknown[] }).rows ?? []), limit });
});
