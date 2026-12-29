// Notification copy (docs/08 §520 routing table). Re-exports the workers
// copyFor() function with a few additions so admin and partner-event
// notifications can share the same vocabulary. M6 widening:
//   - workspace membership events (ws_*)
//   - admin events (suspend, refund, etc.)
//   - partner session events (started, ended, milestone)
export interface NotificationCopy {
  title: string;
  body: string;
  channelId?: string;
}

const CH = {
  reminders: 'reminders',
  social: 'social',
  workspace: 'workspace',
  agent: 'agent',
  billing: 'billing',
  security: 'security',
} as const;

const TABLE: Record<string, NotificationCopy> = {
  // Existing copy from pushDispatch.job.ts
  meal_reminder: { title: 'Cook reminder', body: 'A meal on your calendar is coming up.', channelId: CH.reminders },
  pantry_expiring: { title: 'Pantry alert', body: 'Something in your pantry expires soon.', channelId: CH.reminders },
  weekly_digest: { title: 'What to cook this week', body: 'A few dishes picked from your library and pantry.', channelId: CH.reminders },
  automation_ready: { title: 'Ready for you', body: 'Choply prepared something. Open it to approve.', channelId: CH.reminders },
  price_drop: { title: 'Price drop', body: 'An item in your shopping list got cheaper.', channelId: CH.reminders },
  ws_invite: { title: 'Workspace invite', body: 'You have been invited to join a workspace.' },
  ws_join_request: { title: 'Join request', body: 'Someone asked to join your workspace.' },
  import_done: { title: 'Recipe saved', body: 'Your import is ready in your library.' },
  import_failed: { title: 'Import failed', body: 'We could not read that recipe — tap to retry.' },

  // Workspace events (M6 widening)
  ws_member_added: { title: 'Added to workspace', body: 'You have been added to a workspace.' },
  ws_member_removed: { title: 'Removed from workspace', body: 'Your access to a workspace has changed.' },
  ws_role_changed: { title: 'Role updated', body: 'Your role in a workspace has changed.' },
  ws_invite_accepted: { title: 'Invite accepted', body: 'Someone accepted your workspace invite.' },
  ws_invite_declined: { title: 'Invite declined', body: 'A workspace invite was declined.' },
  ws_invite_created: { title: 'Invite sent', body: 'Your workspace invite is on its way.' },
  ws_join_resolved: { title: 'Join request update', body: 'Your join request was resolved.' },
  ws_ownership_transferred: { title: 'Ownership transferred', body: 'Workspace ownership has been transferred.' },
  ws_key_rotated: { title: 'Workspace key rotated', body: 'The workspace vault key has been rotated.' },

  // Partner session events
  partner_started: { title: 'Cooking Partner', body: 'Your cooking partner is ready when you are.' },
  partner_milestone: { title: 'Almost there', body: 'You are close to finishing the dish.' },
  partner_ended: { title: 'Session ended', body: 'Tap to add a quick note to your memory.' },

  // Agent events
  agent_awaiting_confirm: { title: 'Action needs your approval', body: 'An agent is ready to act — review and confirm.' },
  agent_completed: { title: 'Agent run complete', body: 'Your agent run has finished.' },
  agent_failed: { title: 'Agent run failed', body: 'Something went wrong with your agent run — tap to retry.' },

  // Billing / admin
  payment_succeeded: { title: 'Payment received', body: 'Thanks — your plan is active.' },
  payment_failed: { title: 'Payment failed', body: 'Update your payment method to keep your plan active.', channelId: CH.billing },
  subscription_renewed: { title: 'Plan renewed', body: 'Your plan renewed successfully.' },
  subscription_expiring: { title: 'Plan expiring', body: 'Your plan is about to expire — renew to keep access.' },
  user_suspended: { title: 'Account suspended', body: 'Your account has been suspended. Contact support.', channelId: CH.security },
  refund_issued: { title: 'Refund issued', body: 'A refund has been issued to your account.', channelId: CH.billing },
  // Community: content-free, because the message is end-to-end encrypted.
  community_mention: { title: 'New mention', body: 'Someone mentioned you in a conversation.', channelId: CH.social },
  community_reply: { title: 'New reply', body: 'Someone replied to your message.', channelId: CH.social },
  // DM requests (privacy setting "Accept on message") and their outcome.
  dm_request: { title: 'Message request', body: 'Someone wants to start a direct message with you.', channelId: CH.social },
  dm_request_accepted: { title: 'Request accepted', body: 'Your message request was accepted.', channelId: CH.social },
  dm_request_declined: { title: 'Request declined', body: 'Your message request was declined.', channelId: CH.social },
  // Two-level member removal approval.
  channel_removal_request: { title: 'Removal needs approval', body: 'A member asked to remove someone from a channel.', channelId: CH.social },
  channel_removal_resolved: { title: 'Removal request updated', body: 'A member removal request was resolved.', channelId: CH.social },
};

const DEFAULT_COPY: NotificationCopy = { title: 'Choply', body: 'You have a new update.' };

export function getCopyForType(type: string): NotificationCopy {
  return TABLE[type] ?? DEFAULT_COPY;
}
