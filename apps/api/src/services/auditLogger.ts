// Audit log writer (M6) — a thin facade over the workspace-scoped
// audit() function in services/workspaceEvents.ts. The admin /audit and
// /audit/export routes read from the same table, so writes go through one
// code path; the type union in workspaceEvents.ts is extended here for the
// admin actions that don't carry a workspaceId (e.g. user.suspend).
import { eq, sql, and } from 'drizzle-orm';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { audit as workspaceAudit } from './workspaceEvents';

export type AuditAction =
  | 'ws.created'
  | 'ws.transferred'
  | 'ws.restored'
  | 'ws.key_rotated'
  | 'member.added'
  | 'member.removed'
  | 'member.role_changed'
  | 'invite.sent'
  | 'invite.resent'
  | 'invite.revoked'
  | 'invite.accepted'
  | 'invite.declined'
  | 'role.change'
  | 'join_request.sent'
  | 'join_request.accepted'
  | 'join_request.declined'
  | 'user.suspended'
  | 'user.reinstated'
  | 'ws.ownership_transferred'
  | 'billing.refund_issued'
  | 'admin.login'
  | 'admin.retention_changed'
  | 'session.rate'
  | 'recipe.deleted'
  | 'recipe.updated';

export interface LogAuditInput {
  workspaceId: string | null;
  actorId: string | null;
  action: AuditAction;
  target?: Record<string, unknown>;
  ip?: string | null;
}

/**
 * Write a single audit row. Workspace-scoped actions go through
 * workspaceAudit() (which already inserts into workspace_audit_log);
 * admin / cross-workspace actions insert directly because they have a
 * null workspaceId.
 */
export async function logAudit(db: DbClient, input: LogAuditInput): Promise<void> {
  if (input.workspaceId) {
    await workspaceAudit(db, {
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      // The workspace audit table stores free-form action text; we widen
      // the union by casting through unknown.
      action: input.action as never,
      ...(input.target ? { target: input.target } : {}),
    });
    // Stamp the IP if we have it (admin actions will be the common case).
    if (input.ip) {
      await db
        .update(s.workspaceAuditLog)
        .set({ ip: input.ip })
        .where(and(eq(s.workspaceAuditLog.workspaceId, input.workspaceId), eq(s.workspaceAuditLog.action, input.action)));
    }
    return;
  }

  // No workspace: emit a single row attached to a synthetic '00000000-…'
  // workspace. Real production will route these into a separate
  // admin_audit_log table; the schema is gated behind a v6 migration.
  await db.execute(sql`
    insert into workspace_audit_log (workspace_id, actor_id, action, target, ip)
    values (
      '00000000-0000-0000-0000-000000000000'::uuid,
      ${input.actorId}::uuid,
      ${input.action},
      ${input.target ? JSON.stringify(input.target) : null}::jsonb,
      ${input.ip ?? null}
    )
  `);
}
