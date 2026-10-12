// Audit retention sweep (FR-7.7): Team tier keeps 30 days, Enterprise
// 1–7 years. Runs nightly. This complements workspaceSweep (which
// soft-delete-purges whole workspaces) by enforcing the row-level retention
// on workspace_audit_log even when the workspace itself is still live.
import { schedules } from '@trigger.dev/sdk/v3';
import { and, eq, lt } from 'drizzle-orm';
import { workspaces, workspaceAuditLog } from '@choply/db';
import { db } from './_db';
import { PLANS } from '@choply/shared';

export const auditRetentionSweep = schedules.task({
  id: 'audit-retention-sweep',
  cron: '45 3 * * *',
  machine: 'small-1x',
  retry: { maxAttempts: 2, minTimeoutInMs: 60_000, factor: 2 },
  run: async () => {
    const d = db();
    // Default to the smallest plan's retention so workspaces with no plan row
    // still get cleaned up rather than accumulating forever.
    const TEAM_MIN = PLANS.team.auditRetentionDays;
    const rows = await d
      .select({
        id: workspaces.id,
        planTier: workspaces.planTier,
        // FR-7.7 — an explicit Enterprise policy set via POST /audit/retention
        // overrides the plan default. That endpoint used to persist nothing,
        // so this column was always NULL and every workspace fell back to the
        // plan matrix regardless of the customer's chosen 1–7 year window.
        auditRetentionDays: workspaces.auditRetentionDays,
      })
      .from(workspaces);
    let purged = 0;
    for (const ws of rows) {
      const planDays = (PLANS as Record<string, { auditRetentionDays?: number }>)[ws.planTier]?.auditRetentionDays ?? TEAM_MIN;
      const days = ws.auditRetentionDays ?? planDays;
      if (!days || days <= 0) {
        // FR-7.7 + PRD §9.7: non-Team tiers have NO audit retention — purge
        // everything instead of accumulating forever (reads are gated too).
        const res = await d
          .delete(workspaceAuditLog)
          .where(eq(workspaceAuditLog.workspaceId, ws.id))
          .returning({ id: workspaceAuditLog.id });
        purged += res.length;
        continue;
      }
      const cutoff = new Date(Date.now() - days * 86_400_000);
      const res = await d
        .delete(workspaceAuditLog)
        .where(and(eq(workspaceAuditLog.workspaceId, ws.id), lt(workspaceAuditLog.createdAt, cutoff)))
        .returning({ id: workspaceAuditLog.id });
      purged += res.length;
    }
    return { workspacesScanned: rows.length, purged };
  },
});
