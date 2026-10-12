// API DTOs — docs/06-API-Specification.md §2. camelCase JSON on the wire.
import type {
  RecipeSource, ImportKind, ImportStatus, ProposalStatus,
  SessionState, EndReason, TaskKind, TaskStatus, CompletionSource,
  AgentType, AgentRunStatus, CartState, PantryQuality, PantryStatus,
  MealSlot, WorkspaceType, InviteStatus, WsRole, SharePermission,
  MemoryKind, PlanTier, BillingRail, AddonType, UnitSystem, VisionMode,
} from './enums';

// ── Profile ──
export interface Profile {
  id: string;
  email: string | null;
  displayName: string;
  avatarUrl: string | null;
  plan: PlanTier;
  settings: UserSettings;
  createdAt: string;
  workspaceMemberships: { workspaceId: string; role: WsRole; name: string }[];
}

export interface UserSettings {
  language: string;
  units: UnitSystem;
  dietary: {
    diets: string[];
    allergies: string[];
    dislikes: string[];
    cuisinePrefs: string[];
    skillLevel: 'beginner' | 'home' | 'pro';
  };
  voice: { partnerVoice: string; speechLocale: string };
  consentToggles: { pantryContext: boolean; memoryPersonalization: boolean };
  expiringSoonDays: number;
  darkMode: 'auto' | 'light' | 'dark';
}

// ── Recipe ──
export interface RecipeIngredient {
  name: string;
  quantity?: number;
  unit?: string;
  group?: string;
  ingredientId?: string;
  optional?: boolean;
}

export interface RecipeStep {
  position: number;
  text: string;
  timerMinutes?: number;
  mediaUrl?: string;
  expectedState?: string;
  referenceTimestampS?: number;
}

export interface Recipe {
  id: string;
  title: string;
  description?: string;
  servings: number;
  prepMinutes?: number;
  cookMinutes?: number;
  ingredients: RecipeIngredient[];
  steps: RecipeStep[];
  cuisine?: string;
  course?: string;
  dietTags: string[];
  notes?: string;
  tags: string[];
  coverUrl?: string;
  source: { type: RecipeSource; platform?: string; author?: string; url?: string };
  version: number;
  lastCookedAt?: string;
  cookCount: number;
  updatedAt: string;
  vaultEncrypted: boolean;
  /**
   * Vault read path (docs/10 §2.8): when `vaultEncrypted` is true the
   * plaintext columns are NULL and these opaque base64 blobs carry the
   * ciphertext plus the caller's wrapped-RCK envelope. The CLIENT decrypts
   * on-device with its DEK — the server never holds the unwrapped key.
   */
  bodyCiphertextB64?: string | null;
  titleCiphertextB64?: string | null;
  wrappedRckB64?: string | null;
  /** Nonce prefix carried alongside the ciphertext for AEAD opens. */
  bodyNonceB64?: string | null;
}

export interface RecipeSummary {
  id: string;
  title: string;
  coverUrl?: string;
  cuisine?: string;
  tags: string[];
  servings: number;
  totalMinutes?: number;
  source: { type: RecipeSource; platform?: string; author?: string; url?: string };
  lastCookedAt?: string;
  cookCount: number;
  updatedAt: string;
}

// ── Import ──
export interface Import {
  id: string;
  kind: ImportKind;
  sourceUrl?: string;
  status: ImportStatus;
  failureReason?: string;
  recipeId?: string;
  createdAt: string;
  platform?: string;
  author?: string;
  thumbnailUrl?: string;
}

// ── AI Discovery ──
export interface SourceCard {
  title: string;
  site: string;
  url: string;
  thumbnailUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sourceCards?: SourceCard[];
  proposalId?: string;
  createdAt: string;
}

export interface AiProposal {
  id: string;
  recipe: Recipe;
  citations: SourceCard[];
  aiCreated: boolean;
}

// ── Cooking Partner ──
export interface SessionTask {
  id: string;
  position: number;
  kind: TaskKind;
  label: string;
  status: TaskStatus;
  timerMinutes?: number;
  completionSource?: CompletionSource;
  replanGeneration: number;
}

export interface SessionTimer {
  id: string;
  label: string;
  endsAt: string;
  status: 'running' | 'paused' | 'fired' | 'cancelled';
}

export interface PartnerSession {
  id: string;
  recipeId: string;
  status: SessionState;
  startedAt: string;
  endedAt?: string;
  minutesUsed: number;
  camera: boolean;
  language: string;
  summary?: SessionSummary;
  tasks: SessionTask[];
  timers: SessionTimer[];
}

export interface SessionSummary {
  cookedTitle: string;
  duration: number;
  substitutions: { from: string; to: string }[];
  photos: string[];
}

// ── Agents ──
export interface AgentCatalogEntry {
  type: AgentType;
  name: string;
  description: string;
  available: boolean;
  requiresPlan?: PlanTier;
  runsRemaining: number | null;
  hardCap: number | null;
  resetAt: string;
}

export interface AgentRun {
  id: string;
  type: AgentType;
  status: AgentRunStatus;
  input: Record<string, unknown>;
  toolCalls: { name: string; args: unknown; resultSummary: string; durationMs: number }[];
  output?: Record<string, unknown>;
  costUsd: number;
  requiresConfirmation?: { action: 'purchase' | 'mutation'; summary: string; amountInr?: number; cartId?: string };
  createdAt: string;
  finishedAt?: string;
}

// ── Shopping ──
export interface CartItem {
  name: string;
  quantity: number;
  unit: string;
  inPantry: boolean;
  productMatches: { platform: string; title: string; priceInr: number; available: boolean; deepLink?: string }[];
}

export interface CartDraft {
  cartId: string;
  items: CartItem[];
  priceComparison: { platform: string; totalInr: number; missingCount: number }[];
}

// ── Pantry ──
export interface PantryItem {
  id: string;
  name: string;
  localizedName: string;
  ingredientId?: string;
  quantity: { value: number; unit: string };
  quality: PantryQuality;
  mfgDate?: string;
  expiryDate?: string;
  location: 'fridge' | 'pantry' | 'freezer';
  brand?: string;
  barcode?: string;
  purchasePriceInr?: number;
  lowStockThreshold?: number;
  status: PantryStatus;
  updatedBy: string;
  updatedAt: string;
}

export interface MissingItem {
  name: string;
  ingredientId?: string;
  neededBy: { source: 'calendar' | 'recipe'; refId: string; date?: string; quantity: number; unit: string }[];
}

// ── Calendar ──
export interface CalendarEntry {
  id: string;
  recipeId: string;
  title: string;
  coverUrl?: string;
  date: string;
  slot: MealSlot;
  servings: number;
  notes?: string;
  recurrence?: { rule: string };
  inventoryFlags: { kind: 'missing' | 'insufficient' | 'expiring'; ingredientName: string }[];
  cookedAt?: string;
  createdBy: string;
}

// ── Workspaces ──
export interface Workspace {
  id: string;
  name: string;
  type: WorkspaceType;
  plan: PlanTier;
  seats: number;
  role: WsRole;
  memberCount: number;
}

export interface WorkspaceMember {
  userId: string;
  displayName: string;
  avatarUrl?: string;
  role: WsRole;
  customRoleId?: string;
  joinedAt: string;
  invitedBy?: string;
}

// ── Inbox ──
export interface InboxItem {
  id: string;
  kind: 'invite' | 'join_request' | 'import_done' | 'agent_confirmation' | 'pantry_alert' | 'mention' | 'system';
  title: string;
  body: string;
  payload: Record<string, unknown>;
  readAt?: string;
  createdAt: string;
}

// ── Memory ──
export interface MemoryEntry {
  id: string;
  category: MemoryKind;
  text: string;
  recipeId?: string;
  cookedAt?: string;
  source: 'session' | 'chat' | 'manual';
  createdAt: string;
}

export interface RecallCandidate {
  memoryId: string;
  recipeId?: string;
  title: string;
  cookedAt: string;
  snippet: string;
  score: number;
}

// ── Community ──
export interface Channel {
  id: string;
  name: string;
  description?: string;
  coverUrl?: string;
  visibility: 'public' | 'private';
  memberCount: number;
  isMember: boolean;
  role?: 'owner' | 'moderator' | 'member';
}

export interface Post {
  id: string;
  author: { id: string; displayName: string; avatarUrl?: string; cookedCount: number };
  kind: 'recipe' | 'tip' | 'photo';
  recipeId?: string;
  text?: string;
  mediaUrls: string[];
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  pinned: boolean;
  createdAt: string;
}

// ── Billing ──
export interface Entitlements {
  plan: PlanTier;
  source: BillingRail | 'manual';
  expiresAt?: string;
  entitlements: {
    socialImportsPerMonth: number;
    voiceNotesPerMonth: number;
    discoveryMsgsPerDay: number;
    partnerMinutesPerMonth: number;
    agentCaps: Record<string, number>;
    pantryItems: number;
    shareLinks: number;
    reminders: number;
    calendarWindowDays: number;
    memoryRetentionDays: number;
    chatRetentionDays: number;
    workspaces: number;
    seatsPerWorkspace: number;
    auditRetentionDays: number;
    visionMode: VisionMode;
    aiVoices: string[];
  };
}

export interface UsageCounter {
  key: string;
  used: number;
  limit: number;
  resetsAt: string;
}

export interface AddonPurchase {
  addonId: AddonType;
  rail: BillingRail;
  receiptOrOrderId: string;
}