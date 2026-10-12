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
export type SessionEventKind = 'barge_in' | 'substitution' | 'replan' | 'vision_flag' | 'safety_warning' | 'question';

// ── Agents ──
export type AgentType = 'shopping' | 'nutrition' | 'budget' | 'learning' | 'recipe_improvement' | 'event_planning' | 'kitchen_management';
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
export type MemoryKind = 'cook_event' | 'preference' | 'session_summary';

// ── Billing ──
export type PlanTier = 'free' | 'pro' | 'ai_pro_plus' | 'team' | 'enterprise';
export type BillingRail = 'revenuecat' | 'razorpay';
export type AddonType = 'partner_min_60' | 'partner_min_300' | 'extra_seat' | 'extra_workspace' | 'priority_voice';
export type UnitSystem = 'metric' | 'imperial';

// ── Vision ──
export type VisionMode = 'none' | 'trial' | 'limited' | 'full';