// Canonical inbox-kind vocabulary (P0-10).
//
// FR-7.3/7.4 make a legal promise: an invited user gets an inbox entry with
// Accept/Decline. The API writes `type: 'ws_invite'`, but the Inbox screen
// matched on `workspace_invite | ws_invite_received` — so an invitee saw a
// permanently read-only row and could never accept. The conditionals were
// spread across four separate arrays/lists that had drifted apart.
//
// This module is the single source of truth for "what kind is this, can I act
// on it, and how do I label it". The API's emitted strings are the source of
// truth; the older `workspace_*` aliases are kept so historical rows still
// render and resolve correctly.

export type InboxAction = 'invite' | 'join_request' | 'dm_request' | null;

export interface InboxKindSpec {
  /** Semantic bucket used by the UI. */
  group: 'invite' | 'join_request' | 'channel_request' | 'dm_request' | 'removal' | 'resolution' | 'info';
  /** i18n key for the row label. */
  labelKey: string;
}

/**
 * Every kind the API emits (grep `type: '…'` across apps/api/src) plus the
 * legacy aliases that older rows may still carry.
 */
export const INBOX_KINDS: Record<string, InboxKindSpec> = {
  // FR-7.3 — workspace email invite (accept/decline)
  ws_invite: { group: 'invite', labelKey: 'inbox.kindWorkspaceInvite' },
  ws_invite_created: { group: 'invite', labelKey: 'inbox.kindWorkspaceInvite' },
  workspace_invite: { group: 'invite', labelKey: 'inbox.kindWorkspaceInvite' }, // legacy alias
  ws_invite_received: { group: 'invite', labelKey: 'inbox.kindWorkspaceInvite' }, // legacy alias

  // FR-7.4 — join request received by owner/approver
  ws_join_request: { group: 'join_request', labelKey: 'inbox.kindJoinRequest' },
  workspace_join_request: { group: 'join_request', labelKey: 'inbox.kindJoinRequest' }, // legacy alias

  // F12 — channel membership requests (private channels)
  channel_join_request: { group: 'channel_request', labelKey: 'inbox.kindChannelRequest' },
  channel_join_resolved: { group: 'resolution', labelKey: 'inbox.kindInviteResolved' },

  // FR-7.3/7.4 — both-party notifications on resolution
  ws_invite_accepted: { group: 'resolution', labelKey: 'inbox.kindInviteResolved' },
  ws_invite_declined: { group: 'resolution', labelKey: 'inbox.kindInviteResolved' },
  ws_join_resolved: { group: 'resolution', labelKey: 'inbox.kindJoinRequest' },
  ws_member_added: { group: 'resolution', labelKey: 'inbox.kindInviteResolved' },
  ws_member_removed: { group: 'resolution', labelKey: 'inbox.kindInviteResolved' },
  ws_role_changed: { group: 'resolution', labelKey: 'inbox.kindInviteResolved' },
  ws_ownership_transferred: { group: 'resolution', labelKey: 'inbox.kindInviteResolved' },

  // F6 — co-edit proposals on shared recipes
  co_edit_proposal: { group: 'invite', labelKey: 'inbox.kindCoEditProposal' },
  co_edit_resolved: { group: 'resolution', labelKey: 'inbox.kindInviteResolved' },

  // F8 / F5 / F4 / F1 — informational
  pantry_expiring: { group: 'info', labelKey: 'inbox.kindPantryExpiring' },
  weekly_digest: { group: 'info', labelKey: 'inbox.kindWeeklyDigest' },
  automation_ready: { group: 'info', labelKey: 'inbox.kindAgentConfirmation' },
  price_drop: { group: 'info', labelKey: 'inbox.kindPriceDrop' },
  meal_reminder: { group: 'info', labelKey: 'inbox.kindMealReminder' },
  import_done: { group: 'info', labelKey: 'inbox.kindImportDone' },
  cart_ready: { group: 'info', labelKey: 'inbox.kindCartReady' },
  agent_confirmation: { group: 'info', labelKey: 'inbox.kindAgentConfirmation' },

  // F12 community mentions and replies (content-free: the message is E2E).
  community_mention: { group: 'info', labelKey: 'inbox.kindCommunityMention' },
  community_reply: { group: 'info', labelKey: 'inbox.kindCommunityReply' },

  // DM requests (privacy: the recipient decides) and their resolution.
  dm_request: { group: 'dm_request', labelKey: 'inbox.kindDmRequest' },
  dm_request_accepted: { group: 'resolution', labelKey: 'inbox.kindDmAccepted' },
  dm_request_declined: { group: 'resolution', labelKey: 'inbox.kindDmDeclined' },

  // Two-level member-removal approval.
  channel_removal_request: { group: 'removal', labelKey: 'inbox.kindRemovalRequest' },
  channel_removal_resolved: { group: 'resolution', labelKey: 'inbox.kindRemovalResolved' },
};

/** Which action (if any) the row's Accept/Decline buttons drive. */
export function inboxAction(kind: string): InboxAction {
  const spec = INBOX_KINDS[kind];
  if (!spec) return null;
  if (spec.group === 'invite') return 'invite';
  if (spec.group === 'join_request' || spec.group === 'channel_request') return 'join_request';
  if (spec.group === 'dm_request') return 'dm_request';
  return null;
}

/** True when the row renders Accept/Decline controls. */
export function isActionable(kind: string): boolean {
  return inboxAction(kind) !== null;
}

/** i18n key for the row label (falls back to a humanized kind). */
export function inboxLabelKey(kind: string): string | null {
  return INBOX_KINDS[kind]?.labelKey ?? null;
}

/**
 * Pull the acting entity id out of an inbox payload. FR-7.3/7.4 rows carry the
 * invite/request id in `payload`; older rows fell back to the inbox row's own
 * id, which is why both paths must stay.
 */
export function actionTargetId(kind: string, payload: unknown, inboxId: string): string | undefined {
  const p = (payload ?? {}) as { inviteId?: string; requestId?: string; channelId?: string };
  const action = inboxAction(kind);
  if (action === 'invite') return p.inviteId ?? (isLegacyInvite(kind) ? inboxId : undefined);
  if (action === 'join_request') return p.requestId ?? p.channelId ?? inboxId;
  if (action === 'dm_request') return p.requestId;
  return undefined;
}

function isLegacyInvite(kind: string): boolean {
  return kind === 'workspace_invite' || kind === 'ws_invite_received';
}