// Workspace trust layer (FR-7.3/7.4/7.7): every membership event writes BOTH
// an inbox row for each affected party AND an audit-log entry. Inbox rows are
// created with push_sent=false — the push-dispatch cron fans out to devices,
// so this module never needs Redis from the API runtime.
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';

export type WorkspaceAuditAction =
  | 'ws.created'
  | 'ws.updated'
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
  | 'join_request.declined';

/** Append-only audit write. Failures must never block the member flow. */
export async function audit(
  db: DbClient,
  entry: { workspaceId: string; actorId: string | null; action: WorkspaceAuditAction; target?: Record<string, unknown> },
): Promise<void> {
  try {
    await db.insert(s.workspaceAuditLog).values({
      workspaceId: entry.workspaceId,
      actorId: entry.actorId,
      action: entry.action,
      target: entry.target ?? null,
    });
  } catch (e) {
    console.error('[workspaceEvents] audit write failed', entry.action, e);
  }
}

/** Inbox row per affected user; push cron handles delivery. */
export async function notifyInbox(
  db: DbClient,
  entries: Array<{ userId: string; type: string; payload: Record<string, unknown> }>,
): Promise<void> {
  if (entries.length === 0) return;
  try {
    await db.insert(s.inboxItems).values(
      entries.map((e) => ({
        userId: e.userId,
        type: e.type,
        payload: e.payload,
        actionState: 'pending',
      })),
    );
  } catch (e) {
    console.error('[workspaceEvents] inbox write failed', e);
  }
}
