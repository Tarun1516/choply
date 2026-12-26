// Choply shared enums — single source of truth.
// Mirrors docs/05-Data-Model.md §18 and docs/01-PRD.md §9 entitlements.

// ── Recipe & Import ──
export type RecipeSource = 'manual' | 'voice' | 'import' | 'ai_discovery' | 'community';
export type ImportKind = 'url' | 'text' | 'image' | 'video';
export type ImportStatus = 'queued' | 'processing' | 'ready' | 'failed' | 'not_a_recipe';
export type ProposalStatus = 'proposed' | 'accepted' | 'discarded';

// ── Cooking Partner ──
export type SessionState = 'setup' | 'connecting' | 'active' | 'paused' | 'reconnecting' | 'summary' | 'ended';
export type EndReason = 'user' | 'auto' | 'error' | 'limit';
export type TaskKind = 'prep' | 'ingredient_addition' | 'process' | 'timer';
export type TaskStatus = 'pending' | 'active' | 'completed' | 'skipped' | 'replanned';
export type CompletionSource = 'user' | 'timer' | 'vision' | 'ai';
export type SessionEventKind =
  | 'barge_in'
  | 'substitution'
  | 'replan'
  | 'vision_flag'
  | 'safety_warning'
  | 'off_path_flag'
  | 'question'
  // changes.md §4/§10 — mode + phase telemetry (metadata only, never frames).
  | 'frame_mode_change'
  | 'phase_change'
  // The worker's periodic check of the phase condition; throttled, and the
  // only way a stateless request path can know how long a condition has held.
  | 'phase_probe';

/**
 * FR-3.14 — camera capture cadence (changes.md items 3, 4, 10).
 *  - continuous: 1 FPS for moments that need watching (1.6× quota burn)
 *  - ondemand:   the AI asks for a frame (0.7× quota burn)
 *  - phase_auto: routes cadence automatically by cooking phase (1.0×)
 * Never persisted as pixels — only this enum is stored.
 */
export type FrameMode = 'continuous' | 'ondemand' | 'phase_auto';

/** Cooking phase detected by `phase_auto` routing (changes.md §10). */
export type PartnerPhase = 'waiting' | 'active' | 'qa';

// ── Agents ──
export type AgentType = 'shopping' | 'nutrition' | 'budget' | 'learning' | 'recipe_improvement' | 'event_planning' | 'kitchen_management' | 'meal_plan_optimizer';
export type AgentRunStatus = 'queued' | 'running' | 'awaiting_confirm' | 'completed' | 'failed' | 'cancelled';
export type CartState = 'draft' | 'confirmed' | 'ordered' | 'failed' | 'cancelled';

// ── Pantry ──
export type PantryQuality = 'fresh' | 'good' | 'use_soon' | 'poor';
export type PantryStatus = 'in_stock' | 'missing' | 'run_out' | 'expired' | 'expiring_soon';

// ── Calendar ──
export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

// ── Workspaces ──
export type WorkspaceType = 'home' | 'cloud_kitchen' | 'hotel' | 'restaurant';
export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'expired' | 'revoked';
export type WsRole = 'owner' | 'admin' | 'editor' | 'member';
export type EnvelopePrincipal = 'user' | 'workspace' | 'link';
export type SharePermission = 'view' | 'cook_together';

// ── Memory ──
export type MemoryKind = 'cook_event' | 'preference' | 'session_summary' | 'technique_insight';

// ── Health guardian (NF7) ──
export type DietaryKind = 'allergy' | 'condition' | 'preference';
export type DietarySeverity = 'fatal' | 'moderate' | 'mild';

// ── Community substitution graph (NF5) ──
export type SubstitutionSource = 'curated' | 'session' | 'community';
export type SubstitutionStatus = 'active' | 'pending' | 'rejected';

// ── Heirloom capture (NF2) ──
export type HeirloomStatus = 'transcribing' | 'structuring' | 'ready' | 'failed';

// ── Creator monetization (NF6) ──
export type CreatorStatus = 'applied' | 'approved' | 'suspended';
export type CreatorProductType = 'collection' | 'cookalong_ticket';
export type CreatorPurchaseStatus = 'created' | 'paid' | 'failed' | 'refunded';
export type CreatorPayoutStatus = 'due' | 'paid';

// ── Billing ──
export type PlanTier = 'free' | 'pro' | 'ai_pro_plus' | 'team' | 'enterprise';
/** `lifetime` rows are one-time purchases, kept apart from the recurring rails. */
export type BillingRail = 'revenuecat' | 'razorpay' | 'lifetime';
export type AddonType = 'partner_min_60' | 'partner_min_300' | 'extra_seat' | 'extra_workspace' | 'priority_voice';
export type UnitSystem = 'metric' | 'imperial';

// ── Vision ──
export type VisionMode = 'none' | 'trial' | 'limited' | 'full';