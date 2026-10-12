// Analytics event catalog — PRD §11 (docs/01-PRD.md:463). Single source of
// truth for every event name + payload shape the app may emit. The KPI tiles
// in docs/12 §8 and the PostHog dashboards key off these exact strings.
//
// Event names are string literals (not enums) so new events can ship without a
// coordinated release; the ANALYTICS_EVENTS record is exhaustive for CI greps.

export const ANALYTICS_EVENTS = {
  // F1 capture loop
  shareReceived: 'share_received',
  importCompleted: 'import_completed', // { platform, status }
  recipeCreated: 'recipe_created', // { mode: 'manual' | 'voice' }

  // F2 discovery
  discoveryMessage: 'discovery_message',
  proposalShown: 'proposal_shown',
  proposalAdded: 'proposal_added',

  // F3 cooking partner
  partnerSessionStarted: 'partner_session_started', // { recipe_id, camera }
  partnerBargeIn: 'partner_barge_in',
  partnerSubstitution: 'partner_substitution',
  partnerTaskCompleted: 'partner_task_completed',
  partnerSessionEnded: 'partner_session_ended', // { reason: 'auto' | 'user' | 'error' }
  partnerMicToggled: 'partner_mic_toggled', // { muted: boolean }

  // F4 agents & commerce
  agentRun: 'agent_run', // { agent, tools }
  cartDraftCreated: 'cart_draft_created',
  autobuyConfirmed: 'autobuy_confirmed',

  // F5 calendar / F8 inventory
  mealBooked: 'meal_booked',
  reminderFired: 'reminder_fired',
  inventoryAdded: 'inventory_added', // { mode }

  // F6 sharing / cook together
  shareLinkCreated: 'share_link_created',
  cookTogetherJoined: 'cook_together_joined',

  // F7 workspaces
  wsInviteSent: 'ws_invite_sent',
  wsInviteResolved: 'ws_invite_resolved', // { accept: boolean }
  wsJoinRequestResolved: 'ws_join_request_resolved',

  // F11 memory / F12 community
  memoryRecall: 'memory_recall', // { succeeded: boolean }
  channelCreated: 'channel_created',
  channelPostAdded: 'channel_post_added',

  // Settings funnel
  settingsOpen: 'settings_open', // { section }

  // Monetization funnel (docs/12 §8 paywall tile)
  paywallShown: 'paywall_shown', // { trigger }
  planPurchased: 'plan_purchased', // { plan, term, rail }
} as const;

export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS];

/** Payload contracts for events whose props the KPI tiles consume (PRD §11). */
export type AnalyticsProps = {
  [ANALYTICS_EVENTS.importCompleted]: { platform: string; status: string };
  [ANALYTICS_EVENTS.recipeCreated]: { mode: 'manual' | 'voice' };
  [ANALYTICS_EVENTS.partnerSessionStarted]: { recipe_id: string; camera: boolean };
  [ANALYTICS_EVENTS.partnerSessionEnded]: { reason: 'auto' | 'user' | 'error' };
  [ANALYTICS_EVENTS.partnerMicToggled]: { muted: boolean };
  [ANALYTICS_EVENTS.agentRun]: { agent: string; tools?: number };
  [ANALYTICS_EVENTS.mealBooked]: { slot: string };
  [ANALYTICS_EVENTS.inventoryAdded]: { mode: 'manual' | 'voice' | 'receipt' };
  [ANALYTICS_EVENTS.shareLinkCreated]: { permission: string };
  [ANALYTICS_EVENTS.wsInviteResolved]: { accept: boolean };
  [ANALYTICS_EVENTS.memoryRecall]: { succeeded: boolean };
  [ANALYTICS_EVENTS.paywallShown]: { trigger: string };
  [ANALYTICS_EVENTS.planPurchased]: { plan: string; term: 'monthly' | 'yearly'; rail: 'store' | 'razorpay' };
};

/** Events that must never leave the device without consent toggles (PRD §7.2). */
export const CONSENT_GATED_EVENTS: ReadonlySet<string> = new Set([
  ANALYTICS_EVENTS.discoveryMessage,
  ANALYTICS_EVENTS.memoryRecall,
]);
