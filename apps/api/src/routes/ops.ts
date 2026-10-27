// Route domain: B2B ops — B1 cloud-kitchen consistency + B2 dish costing
// (new_features.md §9.8). All reads are workspace-scoped (membership checked
// against workspace_members) and plan-gated (complianceDashboard / dishCosting).
// Compliance ROWS are written by the partner session finalize path (partner.ts);
// dish-cost snapshots by the savings-sweep worker. This domain only reads +
// org-administers.
import { Hono } from 'hono';
import { and, desc, eq, gte, lt } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { resolveTier } from '../middleware/entitlement';
import { trackEvent } from '../lib/metrics';
import { renderOpsPdf } from '../services/pdf';
import { PLANS, createOrgSchema, orgOutletSchema, dishCostQuerySchema, ANALYTICS_EVENTS } from '@choply/shared';

export const opsRoutes = new Hono<{ Bindings: Env }>();

/** Membership gate: any workspace row for this user (owner included). */
async function assertWorkspaceMember(db: DbClient, workspaceId: string, userId: string) {
  const member = await db.query.workspaceMembers.findFirst({
    where: (wm, { and, eq }) => and(eq(wm.workspaceId, workspaceId), eq(wm.userId, userId)),
  });
  if (!member) throw err.forbidden('You are not a member of this workspace');
  return member;
}

async function gate(db: DbClient, userId: string, key: 'complianceDashboard' | 'dishCosting') {
  const tier = await resolveTier(db, userId);
  // Literal entitlement reads (CI guard: every matrix key enforced explicitly).
  const allowed =
    key === 'complianceDashboard' ? PLANS[tier].complianceDashboard : PLANS[tier].dishCosting;
  if (!allowed) {
    throw err.entitlementPlan('This dashboard requires a Team or Enterprise workspace plan');
  }
}

// ── Organizations (B1 enterprise grouping) ──

/** POST /orgs — create an org; the creator is owner + first member. */
opsRoutes.post('/orgs', idempotency(), validate(createOrgSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { name: string };
  const [org] = await db.insert(s.organizations).values({ name: body.name, ownerId: user.id }).returning();
  await db.insert(s.organizationMembers).values({ orgId: org!.id, userId: user.id, role: 'owner' });
  return c.json({ id: org!.id, name: org!.name }, 201);
});

/** GET /orgs — orgs the user owns or belongs to. */
opsRoutes.get('/orgs', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const memberships = await db.query.organizationMembers.findMany({
    where: (om, { eq }) => eq(om.userId, user.id),
  });
  const out = [];
  for (const m of memberships) {
    const org = await db.query.organizations.findFirst({
      where: (o, { eq }) => eq(o.id, m.orgId),
    });
    if (!org) continue;
    const outlets = await db.query.organizationOutlets.findMany({
      where: (oo, { eq }) => eq(oo.orgId, org.id),
    });
    out.push({ id: org.id, name: org.name, role: m.role, outletCount: outlets.length });
  }
  return c.json({ data: out });
});

/** POST /orgs/:id/outlets — attach a workspace the user owns as an outlet. */
opsRoutes.post('/orgs/:id/outlets', validate(orgOutletSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const org = await db.query.organizations.findFirst({
    where: (o, { and, eq }) => and(eq(o.id, c.req.param('id')), eq(o.ownerId, user.id)),
  });
  if (!org) throw err.notFound('Organization not found');
  const body = c.get('validated') as { workspaceId: string };
  const ws = await db.query.workspaces.findFirst({
    where: (w, { and, eq }) => and(eq(w.id, body.workspaceId), eq(w.ownerId, user.id)),
  });
  if (!ws) throw err.validation('You can only attach workspaces you own', { workspaceId: ['not yours'] });

  await db.insert(s.organizationOutlets).values({ orgId: org.id, workspaceId: ws.id }).onConflictDoNothing();
  return c.json({ orgId: org.id, workspaceId: ws.id }, 201);
});

/** GET /orgs/:id/comparison — cross-outlet compliance comparison (Enterprise). */
opsRoutes.get('/orgs/:id/comparison', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await gate(db, user.id, 'complianceDashboard');
  const org = await db.query.organizations.findFirst({
    where: (o, { and, eq }) => and(eq(o.id, c.req.param('id')), eq(o.ownerId, user.id)),
  });
  if (!org) throw err.notFound('Organization not found');

  const outlets = await db.query.organizationOutlets.findMany({
    where: (oo, { eq }) => eq(oo.orgId, org.id),
  });
  const out = [];
  for (const outlet of outlets) {
    const rows = await db.query.sessionCompliance.findMany({
      where: (sc, { eq }) => eq(sc.workspaceId, outlet.workspaceId),
      orderBy: (sc, { desc }) => [desc(sc.computedAt)],
      limit: 200,
    });
    const avg = rows.length
      ? rows.reduce((a, r) => a + Number(r.score ?? 0), 0) / rows.length
      : null;
    const ws = await db.query.workspaces.findFirst({
      where: (w, { eq }) => eq(w.id, outlet.workspaceId),
      columns: { name: true },
    });
    out.push({
      workspaceId: outlet.workspaceId,
      workspaceName: ws?.name ?? null,
      sessions: rows.length,
      avgScore: avg != null ? Number(avg.toFixed(3)) : null,
    });
  }
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.complianceViewed, { scope: 'org' });
  return c.json({ orgId: org.id, outlets: out });
});

// ── B1 consistency dashboard ──

/** GET /ops/compliance?workspaceId=&from=&to= — per-cook/per-dish rows. */
opsRoutes.get('/compliance', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await gate(db, user.id, 'complianceDashboard');
  const workspaceId = c.req.query('workspaceId');
  if (!workspaceId) throw err.validation('workspaceId is required', { workspaceId: ['required'] });
  await assertWorkspaceMember(db, workspaceId, user.id);

  const rows = await db.query.sessionCompliance.findMany({
    where: (sc, { and, eq }) => {
      const conds = [eq(sc.workspaceId, workspaceId)];
      const from = c.req.query('from');
      if (from) conds.push(gte(sc.computedAt, new Date(from)));
      const to = c.req.query('to');
      if (to) conds.push(lt(sc.computedAt, new Date(to)));
      return and(...conds);
    },
    orderBy: (sc, { desc }) => [desc(sc.computedAt)],
    limit: 200,
  });

  // Rollups: per cook and per dish (numeric aggregates only — never recipe
  // plaintext; the E2E invariant holds at the dashboard too).
  const byCook = new Map<string, { cookUserId: string; sessions: number; scoreSum: number; onPathSum: number }>();
  const byDish = new Map<string, { recipeId: string; sessions: number; scoreSum: number }>();
  for (const r of rows) {
    const c1 = byCook.get(r.cookUserId) ?? { cookUserId: r.cookUserId, sessions: 0, scoreSum: 0, onPathSum: 0 };
    c1.sessions += 1;
    c1.scoreSum += Number(r.score ?? 0);
    c1.onPathSum += Number(r.onPathRate ?? 0);
    byCook.set(r.cookUserId, c1);
    if (r.recipeId) {
      const c2 = byDish.get(r.recipeId) ?? { recipeId: r.recipeId, sessions: 0, scoreSum: 0 };
      c2.sessions += 1;
      c2.scoreSum += Number(r.score ?? 0);
      byDish.set(r.recipeId, c2);
    }
  }
  const avg = (n: number, d: number) => (d > 0 ? Number((n / d).toFixed(3)) : null);
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.complianceViewed, { scope: 'workspace' });
  return c.json({
    data: rows.map((r) => ({
      sessionId: r.sessionId,
      recipeId: r.recipeId,
      cookUserId: r.cookUserId,
      onPathRate: r.onPathRate != null ? Number(r.onPathRate) : null,
      durationDeltaSec: r.durationDeltaSec,
      substitutionCount: r.substitutionCount,
      score: r.score != null ? Number(r.score) : null,
      computedAt: r.computedAt,
    })),
    byCook: [...byCook.values()].map((c1) => ({
      cookUserId: c1.cookUserId,
      sessions: c1.sessions,
      avgScore: avg(c1.scoreSum, c1.sessions),
      avgOnPathRate: avg(c1.onPathSum, c1.sessions),
    })),
    byDish: [...byDish.values()].map((c2) => ({
      recipeId: c2.recipeId,
      sessions: c2.sessions,
      avgScore: avg(c2.scoreSum, c2.sessions),
    })),
  });
});

// ── B2 dish costing ──

/** GET /ops/dish-costs?workspaceId=&from=&to= — monthly rollups. */
opsRoutes.get('/dish-costs', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await gate(db, user.id, 'dishCosting');
  const workspaceId = c.req.query('workspaceId');
  if (!workspaceId) throw err.validation('workspaceId is required', { workspaceId: ['required'] });
  await assertWorkspaceMember(db, workspaceId, user.id);
  c.get('validated'); // query params validated by middleware when present

  const rows = await db.query.dishCostSnapshots.findMany({
    where: (dc, { and, eq }) => {
      const conds = [eq(dc.workspaceId, workspaceId)];
      const from = c.req.query('from');
      if (from) conds.push(gte(dc.periodStart, from));
      const to = c.req.query('to');
      if (to) conds.push(lt(dc.periodStart, to));
      return and(...conds);
    },
    orderBy: (dc, { desc }) => [desc(dc.periodStart)],
    limit: 200,
  });
  return c.json({
    data: rows.map((r) => ({
      recipeId: r.recipeId,
      periodStart: r.periodStart,
      costMinor: r.costMinor,
      servings: r.servings,
      costPerServingMinor: r.servings > 0 ? Math.round(r.costMinor / r.servings) : null,
      wasteMinor: r.wasteMinor,
      unpricedCount: r.unpricedCount,
      sessionCount: r.sessionCount,
    })),
  });
});

/** GET /ops/dish-costs.csv — CSV export (Team/Enterprise). */
opsRoutes.get('/dish-costs.csv', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await gate(db, user.id, 'dishCosting');
  const workspaceId = c.req.query('workspaceId');
  if (!workspaceId) throw err.validation('workspaceId is required', { workspaceId: ['required'] });
  await assertWorkspaceMember(db, workspaceId, user.id);

  const rows = await db.query.dishCostSnapshots.findMany({
    where: (dc, { eq }) => eq(dc.workspaceId, workspaceId),
    orderBy: (dc, { desc }) => [desc(dc.periodStart)],
    limit: 1000,
  });
  const lines = ['period_start,recipe_id,cost_inr,servings,cost_per_serving_inr,waste_inr,unpriced_count,sessions'];
  for (const r of rows) {
    lines.push([
      r.periodStart,
      r.recipeId,
      (r.costMinor / 100).toFixed(2),
      String(r.servings),
      r.servings > 0 ? (r.costMinor / 100 / r.servings).toFixed(2) : '',
      (r.wasteMinor / 100).toFixed(2),
      String(r.unpricedCount),
      String(r.sessionCount),
    ].join(','));
  }
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.opsReportExported, { format: 'csv' });
  return new Response(lines.join('\n'), {
    headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="choply-dish-costs.csv"' },
  });
});

/** GET /ops/dish-costs.pdf — PDF export via the shared ops renderer. */
opsRoutes.get('/dish-costs.pdf', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await gate(db, user.id, 'dishCosting');
  const workspaceId = c.req.query('workspaceId');
  if (!workspaceId) throw err.validation('workspaceId is required', { workspaceId: ['required'] });
  await assertWorkspaceMember(db, workspaceId, user.id);

  const rows = await db.query.dishCostSnapshots.findMany({
    where: (dc, { eq }) => eq(dc.workspaceId, workspaceId),
    orderBy: (dc, { desc }) => [desc(dc.periodStart)],
    limit: 500,
  });
  if (rows.length === 0) throw err.notFound('No dish-cost history yet');
  const pdf = renderOpsPdf(rows.map((r) => ({
    periodStart: r.periodStart,
    recipeId: r.recipeId,
    costMinor: r.costMinor,
    servings: r.servings,
    wasteMinor: r.wasteMinor,
    unpricedCount: r.unpricedCount,
  })));
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.opsReportExported, { format: 'pdf' });
  return new Response(pdf as unknown as BodyInit, {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="choply-dish-costs.pdf"' },
  });
});
