// Workspace soft-delete lifecycle (ADR-0008, FR-7.6): deletedAt is stamped on
// DELETE /workspaces/:id; this hourly sweep hard-purges rows 7 days later.
// Restore-before-purge = Owner clears deletedAt (POST /workspaces/:id/restore).
// Distinct entity + timeline from the 30-day account-deletion SLA — both coexist.
import { schedules } from '@trigger.dev/sdk/v3';
import { and, eq, lt, sql } from 'drizzle-orm';
import {
  workspaces, workspaceMembers, workspaceInvites, workspaceJoinRequests,
  workspaceAuditLog, workspaceRoles, recipes, recipeIngredients, recipeSteps,
  recipeVersions, pantryItems, pantryTransactions, calendarEntries,
  calendarReminders, partnerSessions, sessionTasks, sessionTimers,
  sessionEvents, inboxItems, recipeKeyEnvelopes,
} from '@choply/db';
import { db } from './_db';

const PURGE_AFTER_MS = 7 * 86_400_000;

export const workspacePurgeSweep = schedules.task({
  id: 'workspace-purge-sweep',
  machine: 'small-1x',
  cron: '23 * * * *',
  run: async (_payload) => {
    const d = db();
    const cutoff = new Date(Date.now() - PURGE_AFTER_MS);

    const doomed = await d
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(sql`${workspaces.deletedAt} is not null`, lt(workspaces.deletedAt, cutoff)))
      .limit(20);

    let purged = 0;
    for (const { id: wsId } of doomed) {
      // Capture members before deletion so they can be notified afterwards.
      const members = await d
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.workspaceId, wsId));
      await purgeWorkspace(d as never, wsId);
      if (members.length > 0) {
        await d.insert(inboxItems).values(
          members.map((m) => ({
            userId: m.userId,
            type: 'workspace_purged',
            payload: { workspaceId: wsId },
          })),
        );
      }
      purged++;
    }
    return { purged };
  },
});

async function purgeWorkspace(d: ReturnType<typeof db>, wsId: string): Promise<void> {
  // Children first (FK order), all scoped to the workspace.
  await d.delete(sessionEvents).where(
    sql`${sessionEvents.sessionId} in (select id from partner_sessions where workspace_id = ${wsId}::uuid)`,
  );
  await d.delete(sessionTimers).where(
    sql`${sessionTimers.sessionId} in (select id from partner_sessions where workspace_id = ${wsId}::uuid)`,
  );
  await d.delete(sessionTasks).where(
    sql`${sessionTasks.sessionId} in (select id from partner_sessions where workspace_id = ${wsId}::uuid)`,
  );
  await d.delete(partnerSessions).where(eq(partnerSessions.workspaceId, wsId));
  await d.delete(calendarReminders).where(
    sql`${calendarReminders.entryId} in (select id from calendar_entries where workspace_id = ${wsId}::uuid)`,
  );
  await d.delete(calendarEntries).where(eq(calendarEntries.workspaceId, wsId));
  await d.delete(pantryTransactions).where(
    sql`${pantryTransactions.pantryItemId} in (select id from pantry_items where workspace_id = ${wsId}::uuid)`,
  );
  await d.delete(pantryItems).where(eq(pantryItems.workspaceId, wsId));
  await d.delete(recipeKeyEnvelopes).where(
    sql`${recipeKeyEnvelopes.recipeId} in (select id from recipes where workspace_id = ${wsId}::uuid)`,
  );
  await d.delete(recipeIngredients).where(
    sql`${recipeIngredients.recipeId} in (select id from recipes where workspace_id = ${wsId}::uuid)`,
  );
  await d.delete(recipeSteps).where(
    sql`${recipeSteps.recipeId} in (select id from recipes where workspace_id = ${wsId}::uuid)`,
  );
  await d.delete(recipeVersions).where(
    sql`${recipeVersions.recipeId} in (select id from recipes where workspace_id = ${wsId}::uuid)`,
  );
  await d.delete(recipes).where(eq(recipes.workspaceId, wsId));
  // Workspace-owned memory index (separate from members' personal memory).
  await d.execute(sql`delete from memories where structured ->> 'workspaceId' = ${wsId}`);
  await d.delete(workspaceAuditLog).where(eq(workspaceAuditLog.workspaceId, wsId));
  await d.delete(workspaceInvites).where(eq(workspaceInvites.workspaceId, wsId));
  await d.delete(workspaceJoinRequests).where(eq(workspaceJoinRequests.workspaceId, wsId));
  await d.delete(workspaceRoles).where(eq(workspaceRoles.workspaceId, wsId));
  await d.delete(workspaceMembers).where(eq(workspaceMembers.workspaceId, wsId));
  await d.delete(workspaces).where(and(eq(workspaces.id, wsId), sql`${workspaces.deletedAt} is not null`));
}
