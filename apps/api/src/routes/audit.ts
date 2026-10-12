// Audit log (per-workspace, paginated, exportable). For Enterprise, reads
// the partitioned table workspace_audit_log_partitioned; for Team/Free,
// reads the non-partitioned workspace_audit_log.

import { Hono } from 'hono';
import { eq, desc, sql, and } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@choply/db';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { logAudit } from '../services/auditLogger';
import { validate } from '../middleware/validate';
import {
  auditRetentionSchema,
} from '@choply/shared';

export const auditRoutes = new Hono<{ Bindings: Env }>();

/** GET /audit — paginated audit log for the caller's workspaces. */
auditRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = c.get('workspaceId');
  const limit = Math.max(1, Math.min(500, Number(c.req.query('limit') ?? 100)));
  const offset = Math.max(0, Number(c.req.query('offset') ?? 0));
  const where = workspaceId
    ? eq(s.workspaceAuditLog.workspaceId, workspaceId)
    : sql`workspace_id in (select workspace_id from workspace_members where user_id = ${user.id}::uuid)`;
  const rows = await db
    .select()
    .from(s.workspaceAuditLog)
    .where(where)
    .orderBy(desc(s.workspaceAuditLog.createdAt))
    .limit(limit)
    .offset(offset);
  return c.json({ data: rows, limit, offset });
});

/** GET /audit/export — CSV download of the caller's workspace audit. */
auditRoutes.get('/export', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = c.get('workspaceId');
  if (!workspaceId) throw err.validation('workspaceId is required for export');
  const rows = await db
    .select()
    .from(s.workspaceAuditLog)
    .where(eq(s.workspaceAuditLog.workspaceId, workspaceId))
    .orderBy(desc(s.workspaceAuditLog.createdAt))
    .limit(10_000);
  const header = 'id,workspace_id,actor_id,action,ip,created_at\n';
  const body = rows.map((r) => `${r.id},${r.workspaceId ?? ''},${r.actorId ?? ''},${JSON.stringify(r.action)},${r.ip ?? ''},${r.createdAt.toISOString()}`).join('\n');
  c.header('Content-Type', 'text/csv; charset=utf-8');
  c.header('Content-Disposition', `attachment; filename="audit-${workspaceId}.csv"`);
  return c.text(header + body);
});

/**
 * GET /audit/retention — read the workspace's retention policy.
 * POST /audit/retention — set it (Enterprise only).
 *
 * Previously POST validated the window and replied `{ok:true}` while writing
 * nothing: there was no storage for the policy at all, so a customer's chosen
 * 1–7 year retention was silently ignored by the nightly sweep. It now writes
 * `workspaces.audit_retention_days`, which `audit-retention-sweep` reads.
 */
auditRoutes.get('/retention', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = c.get('workspaceId');
  if (!workspaceId) throw err.validation('workspaceId is required');
  const [ws] = await db
    .select({ retentionDays: s.workspaces.auditRetentionDays, planTier: s.workspaces.planTier })
    .from(s.workspaces)
    .where(eq(s.workspaces.id, workspaceId));
  if (!ws) throw err.notFound('Workspace not found');
  // Report the effective window: an explicit policy, else the Team default.
  return c.json({
    retentionDays: ws.retentionDays ?? (ws.planTier === 'enterprise' ? 365 : 30),
    explicit: ws.retentionDays != null,
  });
});

auditRoutes.post('/retention', validate(auditRetentionSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const tier = await resolveTier(db, user.id);
  if (tier !== 'enterprise') throw err.entitlementPlan('Audit retention policy is Enterprise-only');
  const workspaceId = c.get('workspaceId');
  if (!workspaceId) throw err.validation('workspaceId is required');
  const body = c.get('validated') as { retentionDays?: number };
  const days = body?.retentionDays ?? 365;
  if (![365, 730, 1825, 2555].includes(days)) throw err.validation('retentionDays must be one of 365, 730, 1825, 2555 (1-7 years)');

  // Owner/admin only — retention is a compliance setting, not a member one.
  const [member] = await db
    .select({ roleKey: s.workspaceMembers.roleKey })
    .from(s.workspaceMembers)
    .where(and(eq(s.workspaceMembers.workspaceId, workspaceId), eq(s.workspaceMembers.userId, user.id)));
  if (!member || (member.roleKey !== 'owner' && member.roleKey !== 'admin')) {
    throw err.wsRoleRequired('settings.manage');
  }

  await db
    .update(s.workspaces)
    .set({ auditRetentionDays: days, updatedAt: new Date() })
    .where(eq(s.workspaces.id, workspaceId));

  // Re-run the sweep boundary immediately so a *shorter* window takes effect
  // now rather than at the next nightly tick.
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const purged = await db
    .delete(s.workspaceAuditLog)
    .where(and(eq(s.workspaceAuditLog.workspaceId, workspaceId), sql`${s.workspaceAuditLog.createdAt} < ${cutoff}`))
    .returning({ id: s.workspaceAuditLog.id });

  await logAudit(db, {
    workspaceId,
    actorId: user.id,
    action: 'admin.retention_changed',
    target: { retentionDays: days, purged: purged.length },
  });
  return c.json({ ok: true, retentionDays: days, purged: purged.length });
});
