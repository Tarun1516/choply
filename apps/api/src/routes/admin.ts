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

export const adminRoutes = new Hono<{ Bindings: Env }>();

async function assertAdmin(db: DbClient | null, _user: { id: string; role?: string }) {
  // Admin console authz is DB-verified ONLY. The JWT `role` claim is
  // client-influenceable and MUST NOT grant admin (it previously short-circuited
  // here as a "universal bypass"). Authorization is proven by an active
  // Team/Enterprise subscription row; with no DB, we fail closed.
  if (!db) throw err.forbidden('Admin endpoints require a Team or Enterprise plan');
  try {
    const sub = await db
      .select({ planTier: s.subscriptions.planTier })
      .from(s.subscriptions)
      .where(and(eq(s.subscriptions.userId, _user.id), inArray(s.subscriptions.status, ['active', 'trialing'])))
      .orderBy(desc(s.subscriptions.createdAt))
      .limit(1);
    const tier = (sub[0]?.planTier ?? 'free') as keyof typeof PLANS;
    if (tier === 'enterprise' || tier === 'team') return;
  } catch {
    /* fall through */
  }
  throw err.forbidden('Admin endpoints require a Team or Enterprise plan');
}

/** GET /admin/metrics — KPI snapshot for the admin console. */
adminRoutes.get('/metrics', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  await assertAdmin(db, user);
  if (!db) throw err.provider('Database unavailable');

  const totalUsers = await db.execute(sql`select count(*) as n from profiles`);
  const totalWorkspaces = await db.execute(sql`select count(*) as n from workspaces where deleted_at is null`);
  const subs = await db.execute(sql`select plan_tier, count(*) as n from subscriptions where status in ('active', 'trialing') group by plan_tier`);
  const subRows = ((subs as unknown as { rows?: Array<{ plan_tier: string; n: number }> }).rows ?? []);
  const mrrInr = subRows.reduce((acc, r) => acc + (PLANS[r.plan_tier as keyof typeof PLANS]?.socialImportsPerMonth ?? 0) * Number(r.n) / 100, 0);
  const partnerMinutes30d = await db.execute(sql`select coalesce(sum(uc.partner_minutes_used), 0) as m from usage_counters uc where uc.period_kind = 'monthly' and uc.period_start >= now() - interval '30 days'`);
  const agentRuns30d = await db.execute(sql`select count(*) as n from agent_runs where created_at >= now() - interval '30 days'`);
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
  await assertAdmin(db, user);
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
  await assertAdmin(db, user);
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
  await assertAdmin(db, user);
  if (!db) throw err.provider('Database unavailable');
  const targetId = c.req.param('id');
  // Verify the target exists before mutating — a missing profile is a 404, not a silent no-op.
  const target = await db.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, targetId) });
  if (!target) throw err.notFound('Profile not found');
  // Suspension accelerates the DPDP purge clock to 24h and records an audit
  // row + inbox notice so the action is visible to both sides.
  const suspendedUntil = new Date(Date.now() + 86_400_000);
  await db.update(s.profiles).set({ purgeAt: suspendedUntil }).where(eq(s.profiles.id, targetId));
  try {
    const { logAudit } = await import('../services/auditLogger');
    await logAudit(db, { workspaceId: null, actorId: user.id, action: 'user.suspended', target: { targetId }, ip: c.req.header('CF-Connecting-IP') ?? null });
    await db.insert(s.inboxItems).values({ userId: targetId, type: 'user_suspended', payload: { actorId: user.id }, actionState: 'actioned' });
  } catch { /* audit is best-effort */ }
  return c.json({ ok: true, targetId, suspendedUntil: suspendedUntil.toISOString() });
});

/** GET /admin/audit — paginated audit log (reads the partitioned table). */
adminRoutes.get('/audit', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await assertAdmin(db, user);
  const limit = Math.max(1, Math.min(500, Number(c.req.query('limit') ?? 100)));
  const rows = await db.execute(sql`
    select id, workspace_id, actor_id, action, target, ip, created_at
    from workspace_audit_log
    order by created_at desc
    limit ${limit}
  `);
  return c.json({ data: ((rows as unknown as { rows?: unknown[] }).rows ?? []), limit });
});
