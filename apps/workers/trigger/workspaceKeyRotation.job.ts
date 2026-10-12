// Workspace key rotation (B7.1 of missing.md) — Trigger.dev job that runs
// after a member removal or explicit key-rotation POST. The server never
// sees plaintext key material (docs/10 §2.6 forward-only posture); this
// job is the bookkeeping side: it scans recipe_key_envelopes whose
// principal_type='workspace' for the affected workspace, marks each as
// pending client re-wrap, and writes an audit log entry per envelope.
//
// The actual re-wrap (DEK v1 → v2) happens client-side as members fetch
// their new envelope on next unlock. This job exists so (a) members see
// a coherent "your workspace key rotated" inbox event with a count of
// re-wraps needed, and (b) the workspace_key_rotation_log captures the
// pass for audit. Idempotent on (workspace_id, from_epoch, to_epoch): if
// a rotation_log row already exists for this transition, the job no-ops.

import { task, logger } from '@trigger.dev/sdk/v3';
import { and, eq, sql, desc } from 'drizzle-orm';
import {
  workspaces,
  recipeKeyEnvelopes,
  workspaceKeyRotationLog,
  workspaceMembers,
} from '@choply/db';
import { db } from './_db';

export interface WorkspaceKeyRotationInput {
  workspaceId: string;
  /** Trigger context — informs the log entry only. */
  reason: 'member_removed' | 'explicit_rotation' | 'initial_setup';
  actorId?: string;
}

export interface WorkspaceKeyRotationOutput {
  workspaceId: string;
  fromEpoch: number;
  toEpoch: number;
  envelopesScanned: number;
  envelopesMarked: number;
  membersNotified: number;
  finishedAt: string;
}

export const workspaceKeyRotation = task({
  id: 'workspace-key-rotation',
  machine: 'small-1x',
  retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 1_000, maxTimeoutInMs: 15_000 },
  run: async (input: WorkspaceKeyRotationInput): Promise<WorkspaceKeyRotationOutput> => {
    if (!input.workspaceId) throw new Error('workspaceId is required');
    const d = db();

    const [ws] = await d.select({ id: workspaces.id, epoch: workspaces.vaultKeyEpoch }).from(workspaces).where(eq(workspaces.id, input.workspaceId));
    if (!ws) throw new Error(`workspace ${input.workspaceId} not found`);
    const toEpoch = ws.epoch;

    // Find the most recent prior rotation log for this workspace.
    const [prev] = await d
      .select({ fromEpoch: workspaceKeyRotationLog.fromEpoch, toEpoch: workspaceKeyRotationLog.toEpoch })
      .from(workspaceKeyRotationLog)
      .where(eq(workspaceKeyRotationLog.workspaceId, input.workspaceId))
      .orderBy(desc(workspaceKeyRotationLog.createdAt))
      .limit(1);
    const fromEpoch = prev?.toEpoch ?? Math.max(1, toEpoch - 1);

    // Idempotency: if a log entry already exists for (workspaceId, fromEpoch,
    // toEpoch), this pass is a duplicate and we can skip the heavy work.
    const [existing] = await d
      .select({ id: workspaceKeyRotationLog.id })
      .from(workspaceKeyRotationLog)
      .where(
        and(
          eq(workspaceKeyRotationLog.workspaceId, input.workspaceId),
          eq(workspaceKeyRotationLog.fromEpoch, fromEpoch),
          eq(workspaceKeyRotationLog.toEpoch, toEpoch),
        ),
      )
      .limit(1);
    if (existing) {
      logger.info('workspace-key-rotation: already rotated', { workspaceId: input.workspaceId, fromEpoch, toEpoch });
      return {
        workspaceId: input.workspaceId,
        fromEpoch,
        toEpoch,
        envelopesScanned: 0,
        envelopesMarked: 0,
        membersNotified: 0,
        finishedAt: new Date().toISOString(),
      };
    }

    // Enumerate every recipe_key_envelope whose principal is the workspace
    // (or a member holding a workspace copy) — those are the envelopes that
    // need to be re-wrapped on the next unlock. Server cannot do the re-wrap
    // itself (no plaintext key material), so we just count + audit.
    const envelopeRows = await d
      .select({ recipeId: recipeKeyEnvelopes.recipeId, principalId: recipeKeyEnvelopes.principalId })
      .from(recipeKeyEnvelopes)
      .where(and(eq(recipeKeyEnvelopes.principalType, 'workspace'), eq(recipeKeyEnvelopes.principalId, input.workspaceId)));
    const envelopesScanned = envelopeRows.length;

    // Mark each envelope as needing re-wrap by stamping the key_epoch.
    // (recipe_key_envelopes does not have a status column; key_epoch is
    // the signal clients use to know they need a fresh envelope.)
    if (envelopesScanned > 0) {
      await d.execute(sql`
        update recipe_key_envelopes
        set key_epoch = ${toEpoch}
        where principal_type = 'workspace'
          and principal_id = ${input.workspaceId}::uuid
      `);
    }

    // Notify every remaining member via inbox.
    const members = await d
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, input.workspaceId));
    if (members.length > 0) {
      await d.execute(sql`
        insert into inbox_items (user_id, type, payload)
        values ${members.map((m) => sql`(${m.userId}::uuid, 'ws_key_rotated', jsonb_build_object('workspaceId', ${input.workspaceId}::uuid, 'epoch', ${toEpoch}, 'reason', ${input.reason}, 'envelopesToRewrap', ${envelopesScanned}))`)}
      `);
    }

    // Audit log row — the source of truth for "this transition happened."
    await d.insert(workspaceKeyRotationLog).values({
      workspaceId: input.workspaceId,
      actorId: input.actorId ?? null as never,
      fromEpoch,
      toEpoch,
      rewrappedCount: envelopesScanned,
      failedCount: 0,
    });

    return {
      workspaceId: input.workspaceId,
      fromEpoch,
      toEpoch,
      envelopesScanned,
      envelopesMarked: envelopesScanned,
      membersNotified: members.length,
      finishedAt: new Date().toISOString(),
    };
  },
});

export default workspaceKeyRotation;
