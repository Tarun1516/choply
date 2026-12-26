// zod schemas for API request bodies — drives middleware/validate.ts.
import { z } from 'zod';
import { recipeSchema, recipeIngredientSchema, recipeStepSchema } from './recipe';

// ── Auth & Profile ──
export const patchProfileSchema = z.object({
  displayName: z.string().min(1).max(60).optional(),
  avatarUrl: z.string().url().optional(),
  bio: z.string().max(280).optional(),
  /** Public handle: lower-case letters, digits and underscores. */
  username: z.string().regex(/^[a-z0-9_]{3,30}$/).optional(),
});
export const patchSettingsSchema = z.object({
  language: z.string().optional(),
  units: z.enum(['metric', 'imperial']).optional(),
  dietary: z.object({
    diets: z.array(z.string()),
    allergies: z.array(z.string()),
    dislikes: z.array(z.string()),
    cuisinePrefs: z.array(z.string()),
    skillLevel: z.enum(['beginner', 'home', 'pro']),
  }).optional(),
  voice: z.object({ partnerVoice: z.string().optional(), speechLocale: z.string() }).optional(),
  /** Cooking skill on its own, without rewriting the dietary preferences. */
  skillLevel: z.enum(['beginner', 'home', 'pro']).optional(),
  // What a new cook told us during onboarding.
  onboarding: z.object({
    goal: z.enum(['save_recipes', 'plan_meals', 'waste_less', 'learn_to_cook', 'save_money']).optional(),
    obstacle: z.enum(['deciding', 'time', 'missing_ingredients', 'scattered_recipes', 'skills']).optional(),
    heardFrom: z.enum(['friend', 'instagram', 'youtube', 'app_store', 'search', 'x_twitter', 'other']).optional(),
  }).optional(),
  consentToggles: z.object({ pantryContext: z.boolean(), memoryPersonalization: z.boolean() }).optional(),
  // Per-type push opt-outs (docs/05 §13 inbox routing; PRD §10 preferences).
  notificationPrefs: z.object({
    mealReminders: z.boolean().optional(),
    importUpdates: z.boolean().optional(),
    workspaceActivity: z.boolean().optional(),
    budgetAlerts: z.boolean().optional(),
    pantryAlerts: z.boolean().optional(),
  }).optional(),
  // FR-11.4 per-category memory toggles (preferences / cook_history /
  // session_summaries) stored in user_settings.memory_toggles.
  memoryCategoryToggles: z.object({
    preferences: z.boolean(),
    cook_history: z.boolean(),
    session_summaries: z.boolean(),
  }).optional(),
  expiringSoonDays: z.number().int().min(1).max(30).optional(),
  // changes.md §5 — one-time partner capture-mode sheet, mirrored to the
  // account so a reinstall never re-shows it. Names only; never any key
  // material or capture data.
  partnerMode: z.object({
    hasSeenModeSheet: z.boolean().optional(),
    lastFrameMode: z.enum(['continuous', 'ondemand', 'phase_auto']).optional(),
  }).optional(),
});
export const deleteAccountSchema = z.object({ confirm: z.string() });

// ── Recipes & Imports ──
export const createRecipeSchema = recipeSchema.omit({ id: true, version: true });
export const scaleRecipeSchema = z.object({ servings: z.number().positive() });
// docs/10 §2.8 finalize-encryption: the DEVICE uploads ciphertext + wrapped RCK
// only. Strict — raw key material (dekB64/rckB64 plaintext) is rejected 400.
// New finalizations remain guarded until a complete archive commit contract
// exists. Do not accept speculative timestamp tokens or per-version uploads.
export const finalizeEncryptionSchema = z.strictObject({
  bodyCiphertextB64: z.string().min(1),
  wrappedRckB64: z.string().min(1),
  titleCiphertextB64: z.string().min(1).optional(),
  dekWrappedB64: z.string().min(1),
});
// docs/10 §2.8 step 2 (migration): the DEVICE seals the FULL snapshot (body +
// structured children + every historical version) into one ciphertext archive
// and uploads it with a SHA-256 concurrency token taken from
// /recipes/:id/migration-snapshot. The server stores the opaque archive +
// wrapped key and wipes plaintext only after the encrypted copy is durable.
// The token proves the archive was sealed against the current plaintext: any
// concurrent edit changes it → 409, never a data-loss overwrite.
export const finalizeArchiveSchema = z.strictObject({
  archiveCiphertextB64: z.string().min(1),
  wrappedArchiveKeyB64: z.string().min(1),
  dekWrappedB64: z.string().min(1),
  token: z.string().length(64).regex(/^[0-9a-f]+$/),
  titleCiphertextB64: z.string().min(1).optional(),
});
// FR-6.3 vault activation: client seals the body + RCK wrapper to the server.
export const sealRecipeBodySchema = z.object({
  bodyCiphertextB64: z.string().min(1),
  wrappedRckB64: z.string().min(1),
  titleCiphertextB64: z.string().min(1).optional(),
  dekWrappedB64: z.string().min(1),
});
export const createImportSchema = z.object({
  kind: z.enum(['url', 'text', 'media']),
  url: z.string().url().optional(),
  text: z.string().optional(),
  mediaUploadId: z.string().uuid().optional(),
  mediaDataUrl: z.string().startsWith('data:image/').optional(),
}).refine(d => (d.kind === 'url' && d.url) || (d.kind === 'text' && d.text) || (d.kind === 'media' && (d.mediaUploadId || d.mediaDataUrl)), {
  message: 'url/text/mediaUploadId required matching kind',
});

// ── AI Discovery ──
export const createChatSchema = z.object({ title: z.string().optional() });
export const sendMessageSchema = z.object({
  content: z.string().min(1).max(4000),
  contextRecipeId: z.string().uuid().optional(),
});
// CONTEXT §Discovery Chat — variant ask on an existing proposal ("make it vegan").
export const variantSchema = z.object({ instruction: z.string().min(1).max(500) });

// ── Cooking Partner ──
/** FR-3.14 capture cadence (changes.md §3). Absent → phase_auto. */
export const frameModeSchema = z.enum(['continuous', 'ondemand', 'phase_auto']);
export const createPartnerSessionSchema = z.object({
  recipeId: z.string().uuid(),
  // Vault recipes (docs/10 §2.9): the server cannot read sealed content, so
  // the client assembles the per-run payload from its on-device decryption
  // and sends the compiled working set. Used only to compile the task list;
  // never persisted as recipe plaintext.
  clientRecipe: z.object({
    title: z.string().min(1).max(200).optional(),
    servings: z.number().positive().optional(),
    ingredients: z.array(recipeIngredientSchema).min(1),
    steps: z.array(recipeStepSchema).min(1),
  }).optional(),
  servings: z.number().positive().optional(),
  camera: z.boolean(),
  language: z.string(),
  voice: z.string().optional(),
  dietaryTweaks: z.string().optional(),
  resumeSessionId: z.string().uuid().optional(),
  frameMode: frameModeSchema.optional(),
});
/** PATCH /partner/sessions/:id/frame-mode — mid-session switch (changes.md §4).
 *  The switch is an in-stream parameter update: the client must NOT reconnect
 *  LiveKit, which would burn the ~10-minute socket cap and force a resume-token
 *  round-trip. */
export const patchFrameModeSchema = z.object({ frameMode: frameModeSchema });
export const endPartnerSessionSchema = z.object({
  reason: z.enum(['user', 'auto', 'error']),
  rating: z.number().int().min(1).max(5).optional(),
  notes: z.string().optional(),
});
// Canonical task status is `completed` (types/enums.ts TaskStatus, docs/05 §7).
// `done` stays accepted because docs/06 §2.4 documents it as the REST value;
// the handler normalises both to `completed` so summary counts agree.
export const patchTaskSchema = z.object({ status: z.enum(['done', 'completed', 'skipped', 'active']) });
/** FR-3.11 — post-hoc rating of a finished session. The end call composes the
 *  summary card, but the cook rates it *after* reading that card, so the write
 *  needs its own endpoint rather than riding the `end` body. */
export const rateSessionSchema = z.object({
  rating: z.number().int().min(1).max(5),
  notes: z.string().max(2000).optional(),
});
export const sessionEventSchema = z.object({
  type: z.enum(['substitution', 'barge_in', 'replan', 'safety_warning', 'off_path_flag', 'frame_mode_change', 'phase_change']),
  payload: z.record(z.string(), z.unknown()),
});
// Minute heartbeat (PRD §9.3 metering) — its own schema, not sessionEventSchema:
// the client posts {type:'heartbeat'} which the event enum deliberately excludes.
export const heartbeatSchema = z.object({
  type: z.literal('heartbeat'),
  payload: z.object({ minutes: z.number().positive().max(5) }).default({ minutes: 1 }),
});
export const createSessionTimerSchema = z.object({
  label: z.string().min(1).max(120),
  durationSec: z.number().int().min(5).max(4 * 60 * 60),
});
export const patchSessionTimerSchema = z.object({ state: z.enum(['cancelled', 'paused', 'running']) });
export const sessionMessageSchema = z.object({ text: z.string().min(1).max(1000) });
export const replanSubstitutionSchema = z.object({
  fromIngredient: z.string().min(1).max(200),
  toIngredient: z.string().min(1).max(200),
  quantityRatio: z.number().positive().max(10).optional(),
  technique: z.string().max(500).optional(),
  allergens: z.array(z.string().min(1).max(80)).max(20).optional(),
  note: z.string().max(500).optional(),
  // FR-3.5/§11 allergen double-confirm: when the swap introduces an allergen
  // the server first responds {requiresConfirm:true} WITHOUT persisting; the
  // client re-POSTs the same body with confirmed:true after explicit consent.
  confirmed: z.boolean().optional(),
});
export const frameCheckSchema = z.object({
  frameBase64: z.string().min(100).max(3_000_000),
  stepOrder: z.number().int().positive().optional(),
});
// FR-3.6 own-recipe next-step intelligence (AI Pro+ / Team / Enterprise).
export const nextStepSchema = z.object({
  userNote: z.string().max(1000).optional(),
  // FR-3.6 ask-first: low-confidence guesses return {askFirst:true} without
  // touching the task list; the client re-POSTs {confirmed:true} to insert.
  confirmed: z.boolean().optional(),
});

// ── Agents ──
export const createAgentRunSchema = z.object({
  input: z.record(z.string(), z.unknown()),
  voiceTranscript: z.string().optional(),
});
export const confirmAgentRunSchema = z.object({
  approve: z.boolean(),
  paymentMethodId: z.string().optional(),
});

// ── Shopping ──
export const cartDraftSchema = z.object({
  recipeIds: z.array(z.string().uuid()).optional(),
  items: z.array(z.object({ name: z.string(), quantity: z.number(), unit: z.string() })).optional(),
  pantryAware: z.boolean().default(true),
});
export const checkoutSchema = z.object({
  platform: z.enum(['blinkit', 'zepto', 'instamart', 'bigbasket', 'ondc']),
  mode: z.enum(['deep_link', 'ondc_init']),
  /** Required for any spend-capable flow (auto-buy / ONDC init). The linked
   *  agent_run must be requiresConfirmation=true and confirmed. */
  agentRunId: z.string().uuid().optional(),
});

// ── Pantry ──
export const pantryItemInputSchema = z.object({
  name: z.string().min(1),
  ingredientId: z.string().uuid().optional(),
  quantity: z.object({ value: z.number(), unit: z.string() }),
  quality: z.enum(['fresh', 'good', 'use_soon', 'poor']),
  mfgDate: z.string().optional(),
  expiryDate: z.string().optional(),
  location: z.enum(['fridge', 'pantry', 'freezer']),
  brand: z.string().optional(),
  barcode: z.string().optional(),
  purchasePriceInr: z.number().optional(),
  lowStockThreshold: z.number().optional(),
});
export const bulkPantrySchema = z.object({ items: z.array(pantryItemInputSchema) });
/**
 * FR-8.x "Add to pantry" from a recipe. There was no route for this at all —
 * `endpoints.ts` only had the *voice* import — so the pantry could only be
 * filled by hand, one item at a time.
 */
export const pantryFromRecipeSchema = z.object({
  recipeId: z.string().uuid(),
  /** Scale the ingredient quantities to this many servings. */
  servings: z.number().positive().max(100).optional(),
  /** Include ingredients the recipe marks optional (default: skip them). */
  includeOptional: z.boolean().default(false),
  location: z.enum(['fridge', 'pantry', 'freezer']).default('pantry'),
  quality: z.enum(['fresh', 'good', 'use_soon', 'poor']).default('fresh'),
  /** Recipe-derived pantry rows are shelf-stable by default; per-item days. */
  expiryDays: z.number().int().min(1).max(3650).optional(),
});
export const consumeSchema = z.object({
  items: z.array(z.object({ pantryItemId: z.string().uuid(), quantity: z.object({ value: z.number(), unit: z.string() }) })),
  sourceSessionId: z.string().uuid().optional(),
  sourceEntryId: z.string().uuid().optional(),
});

// ── Calendar ──
/** Minutes from midnight for a planned meal's time frame ("7:30–8:15 am"). */
const minuteOfDay = z.number().int().min(0).max(1440);
export const createCalendarEntrySchema = z.object({
  recipeId: z.string().uuid(),
  date: z.string(),
  slot: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  servings: z.number().positive(),
  notes: z.string().optional(),
  // The chosen time frame on `date`. Both or neither; end is exclusive-ish
  // (a meal ending at 1440 is "until midnight").
  startMinute: minuteOfDay.optional(),
  endMinute: minuteOfDay.optional(),
  // RRULE subset (FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=1|COUNT=n) — docs/05 §10.
  recurrence: z.object({ rule: z.string() }).optional(),
  // The instants the cook asked to be reminded at (their clock, so the server
  // never guesses a time zone). Omitted keeps the two default reminders; an
  // empty list means no reminder.
  remindAt: z.array(z.string().datetime({ offset: true })).max(32).optional(),
}).refine(
  (v) => v.startMinute === undefined || v.endMinute === undefined || v.endMinute > v.startMinute,
  { message: 'endMinute must be after startMinute', path: ['endMinute'] },
);
// Drag-move (FR-5.1 / API spec §2.8). `scope` only applies to a recurring
// series; a one-off entry is always moved outright. `occurrenceDate` is the
// source occurrence being dragged — required for scope 'this'/'following' on a
// series, since the series row itself carries only the anchor date.
export const moveCalendarEntrySchema = z.object({
  date: z.string(),
  slot: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  scope: z.enum(['this', 'following', 'all']).default('this'),
  occurrenceDate: z.string().optional(),
});
export const remindersSchema = z.object({ reminders: z.array(z.object({ offsetMinutes: z.number().int() })) });
// Per-occurrence exception on a recurring series (skip/move/modify servings).
export const calendarExceptionSchema = z.object({
  occurrenceDate: z.string(),
  kind: z.enum(['skipped', 'moved', 'modified']),
  movedToDate: z.string().optional(),
  movedToSlot: z.enum(['breakfast', 'lunch', 'dinner', 'snack']).optional(),
  servingsOverride: z.number().positive().optional(),
});

// ── Sharing ──
export const createShareLinkSchema = z.object({
  permission: z.enum(['view', 'cook_together']),
  expiresAt: z.string().optional(),
  recipientPublicKey: z.string().optional(),
  // preview_blob ciphertext + its KDF salt — both client-encrypted to a key
  // that lives ONLY in the URL fragment (docs/10 §2.6, CONTEXT §Share Link).
  previewBlob: z.string().max(16_000).optional(),
  previewKeySalt: z.string().optional(),
});
export const cookTogetherSchema = z.object({
  sessionId: z.string().uuid(),
  shareToken: z.string().optional(),
});
export const joinCookTogetherSchema = z.object({ joinCode: z.string().min(4).max(64) });
// co-edit = propose-back (CONTEXT §Share Link): the co-editor's edited draft.
export const coEditProposalSchema = z.object({
  note: z.string().max(1000).optional(),
  proposalBody: z.record(z.string(), z.unknown()),
});
export const resolveCoEditSchema = z.object({ action: z.enum(['apply', 'reject']) });

// ── Community extras (FR-12 completeness) ──
export const cookAlongSchema = z.object({
  recipeId: z.string().uuid(),
  scheduledFor: z.string().datetime().optional(),
  interactiveCap: z.number().int().min(8).max(12).default(8),
});
export const followSchema = z.object({ userId: z.string().uuid() });

// ── Budget agent ledger (FR-4.4) ──
export const budgetEntrySchema = z.object({
  label: z.string().max(200).optional(),
  amountInr: z.number().positive(),
  sourceType: z.enum(['manual', 'cart', 'receipt']).default('manual'),
  cartId: z.string().uuid().optional(),
  spentAt: z.string().datetime().optional(),
});
export const budgetSettingsSchema = z.object({
  monthlyCapInr: z.number().positive().optional(),
  alertPct: z.number().int().min(10).max(200).optional(),
});

// ── Workspaces ──
export const createWorkspaceSchema = z.object({
  name: z.string().min(1).max(80),
  type: z.enum(['home', 'cloud_kitchen', 'hotel', 'restaurant']),
  avatarUrl: z.string().optional(),
});
// FR-7.1 settings.update (owner + admin): rename / avatar / joinability. Every
// field optional so a partial PATCH only touches what was sent.
export const updateWorkspaceSchema = z
  .object({
    name: z.string().min(1).max(80).optional(),
    avatarUrl: z.string().max(2048).nullable().optional(),
    searchable: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field required' });
export const inviteSchema = z.object({ email: z.string().email(), role: z.string() });
// FR-7.2 role change — built-ins or any workspace custom-role key.
export const roleChangeSchema = z.object({ role: z.string().min(1).max(40) });
export const joinRequestSchema = z.object({ message: z.string().optional() });
export const createRoleSchema = z.object({ name: z.string(), permissions: z.array(z.string()) });

// ── Memory ──
export const recallSchema = z.object({ query: z.string().min(1).max(1000), limit: z.number().int().min(1).max(10).optional() });
export const wipeMemorySchema = z.object({ confirm: z.boolean(), categories: z.array(z.string()).optional() });

// ── Community ──
/** Role settings a creator can set at creation time (and change later):
 *  whether plain members may add/remove people, and whether members can post
 *  at all (read-only). Admins and the owner always can. */
const communityRoleSettings = {
  membersCanAdd: z.boolean().optional(),
  membersCanRemove: z.boolean().optional(),
  readOnlyMembers: z.boolean().optional(),
  /** The positive form of readOnlyMembers: can plain members post at all?
   *  Defaults to true. A creator's "daily updates" channel sets this false
   *  (only the owner/admins post) while a discussion channel leaves it on. */
  membersCanPost: z.boolean().optional(),
};
export const createChannelSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().optional(),
  coverUrl: z.string().optional(),
  visibility: z.enum(['public', 'private']),
  ...communityRoleSettings,
});

// Community spaces (Discord/Slack-shaped): a community groups channels; a
// group is a private multi-person conversation; a DM is a 1:1 conversation.
export const createCommunitySchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(280).optional(),
  iconUrl: z.string().optional(),
  visibility: z.enum(['public', 'private']).optional(),
  ...communityRoleSettings,
});
export const createGroupSchema = z.object({
  name: z.string().min(1).max(80),
  memberIds: z.array(z.string().uuid()).max(50).optional(),
});
export const directMessageSchema = z.object({
  userId: z.string().uuid(),
});

/** Who may start a DM with me. */
export const dmPolicySchema = z.enum(['anyone', 'mutual', 'request']);
export const updateDmPolicySchema = z.object({ dmPolicy: dmPolicySchema });

/** A member-management write: add by role / change role. 'admin' is the UI
 *  word for the stored 'moderator' role. */
export const channelMemberRoleSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(['member', 'moderator', 'admin', 'owner']),
});
export const channelMemberRoleUpdateSchema = z.object({
  role: z.enum(['member', 'moderator', 'admin']),
});

/** Per-channel / per-community role settings, editable by managers. */
export const communitySettingsSchema = z.object({
  membersCanAdd: z.boolean().optional(),
  membersCanRemove: z.boolean().optional(),
  readOnlyMembers: z.boolean().optional(),
  membersCanPost: z.boolean().optional(),
  joinApproval: z.boolean().optional(),
  name: z.string().min(1).max(80).optional(),
  description: z.string().max(280).optional(),
});

/** Ask to remove a member (owner requests remove directly). */
export const removalRequestSchema = z.object({
  targetId: z.string().uuid(),
  reason: z.string().min(3).max(280),
});
export const createPostSchema = z.object({
  // 'text' was missing here even though the community composer
  // (apps/mobile/app/community/channels/[id].tsx) has always sent
  // `kind: 'text'` for a plain post. Every post from the app therefore failed
  // validation with 400. Added as a first-class kind rather than changing the
  // client, because a plain text post is the default thing a user writes.
  kind: z.enum(['recipe', 'tip', 'photo', 'text']),
  recipeId: z.string().uuid().optional(),
  text: z.string().optional(),
  /** Thread parent: a reply lives under one message of the same channel. */
  parentId: z.string().uuid().optional(),
  /** Client-generated message id, bound into the sender's AAD so the author
   *  can decrypt their own message after the server assigns its row id. */
  clientId: z.string().min(8).max(128).optional(),
  /** Cooks mentioned in the message. The client parses @name against the
   *  roster (the server cannot read the encrypted text); the server checks
   *  each id is a member of the channel and notifies them. */
  mentionedUserIds: z.array(z.string().uuid()).max(20).optional(),
  /** E2E envelope (base64 nonce‖ct). When present the server stores it
   *  instead of `text` and never sees the message content. */
  ciphertext: z.string().max(64_000).optional(),
  /** Envelope header as JSON text: { alg, keyGen, senderDeviceId }. */
  encryptionMeta: z.string().max(2_000).optional(),
  mediaUrls: z.array(z.string()).optional(),
});

// ── Community E2E ──
// Device public keys (base64, 32 bytes each: X25519 box + Ed25519 sign).
export const registerE2eDeviceSchema = z.object({
  deviceId: z.string().min(8).max(128),
  boxPublicKey: z.string().min(40).max(64),
  signPublicKey: z.string().min(40).max(64),
});
// One sealed envelope: the channel key sealed to a member device.
export const grantConversationKeySchema = z.object({
  channelId: z.string().uuid(),
  userId: z.string().uuid(),
  deviceId: z.string().min(8).max(128),
  sealedKey: z.string().min(48).max(512),
  authorDeviceId: z.string().min(8).max(128).optional(),
  generation: z.number().int().min(1).max(1_000_000).optional(),
});

// ── Messaging core (Phase 1) ──
// Edit re-encrypts the body; the edit count is bound into the AAD server-side.
export const editPostSchema = z.object({
  ciphertext: z.string().max(64_000),
  encryptionMeta: z.string().max(2_000).optional(),
});
// A reaction carries a deterministic tag (HMAC under the conversation key) so
// the server can group identical emoji, plus the emoji encrypted for members.
export const reactSchema = z.object({
  emojiTag: z.string().min(8).max(64).regex(/^[0-9a-f]+$/, 'emojiTag must be lowercase hex'),
  emojiCiphertext: z.string().min(16).max(2_000),
});
export const reportSchema = z.object({
  targetType: z.enum(['post', 'comment', 'channel', 'user']),
  targetId: z.string().uuid(),
  reason: z.enum(['spam', 'nsfw', 'harassment', 'ip', 'other']),
  details: z.string().optional(),
});

// ── Billing ──
export const addonPurchaseSchema = z.object({
  addonId: z.enum(['partner_min_60', 'partner_min_300', 'extra_seat', 'extra_workspace', 'priority_voice']),
  rail: z.enum(['revenuecat', 'razorpay']),
  receiptOrOrderId: z.string(),
});
// A4 / docs/10 §2.8 (client-only): the server receives ONLY the UMK-wrapped
// DEK (opaque ciphertext — device recovery needs it) and returns the owned
// plaintext work list. The unwrapped DEK NEVER travels to the server; sealing
// happens on-device via POST /recipes/:id/finalize-encryption.
export const vaultMigrateSchema = z.strictObject({
  dekWrappedB64: z.string().min(40).max(200),
  // The DEVICE seals with AES-256-GCM (lib/crypto.ts aesWrap) — the label
  // must describe what sealed the bytes (docs/10 §2.8 client-only flow).
  algorithm: z.string().default('aes-256-gcm'),
});


// ── P0-12 zod-coverage: schemas for bodies that were previously parsed raw
// with `await c.req.json()` + an `as` cast (scripts/check-zod-coverage.ts).
// A malformed body used to become a runtime 500 instead of a 400.

// Razorpay order creation — planTier gates which PLANS row is sellable.
export const checkoutOrderSchema = z.object({
  planTier: z.enum(['pro', 'ai_pro_plus', 'team']),
  term: z.enum(['monthly', 'yearly']),
});

// Razorpay subscription creation. `offer` asks for the closing offer; the
// server decides whether the caller may have it.
export const subscriptionCreateSchema = z.object({
  planTier: z.enum(['pro', 'ai_pro_plus', 'team']),
  term: z.enum(['weekly', 'monthly', 'yearly']),
  offer: z.literal('closing').optional(),
});

// One-time lifetime purchase. Pro only (see PRICING).
export const lifetimeCreateSchema = z.object({ planTier: z.literal('pro') });

export const auditRetentionSchema = z.object({
  retentionDays: z.number().int().min(1).max(3650).optional(),
});

// Partial PATCH: every field optional, but at least one must be present.
export const calendarEntryPatchSchema = z
  .object({
    servings: z.union([z.number().positive(), z.string().min(1).max(40)]).optional(),
    slot: z.string().min(1).max(40).optional(),
    notes: z.string().max(2000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field required' });

export const memoryPatchSchema = z
  .object({
    text: z.string().min(1).max(8000).optional(),
    category: z
      .enum(['cook_history', 'preference', 'session_summary', 'dietary', 'cook_event'])
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field required' });

export const memoryCreateSchema = z.object({
  category: z.enum(['cook_history', 'preference', 'session_summary', 'dietary', 'cook_event']),
  text: z.string().min(1).max(8000),
  recipeId: z.string().uuid().optional(),
  source: z.string().min(1).max(40).optional(),
});

export const pantryPatchSchema = z
  .object({
    quantity: z.object({ value: z.number(), unit: z.string().min(1).max(24) }).optional(),
    quality: z.string().max(40).optional(),
    location: z.string().max(80).optional(),
    brand: z.string().max(80).optional(),
    barcode: z.string().max(64).optional(),
    mfgDate: z.string().max(40).optional(),
    expiryDate: z.string().max(40).optional(),
    lowStockThreshold: z.number().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field required' });

export const registerDeviceSchema = z.object({
  expoPushToken: z.string().min(8).max(255),
  platform: z.enum(['ios', 'android', 'web']).optional(),
  deviceName: z.string().max(120).optional(),
  locale: z.string().max(16).optional(),
});

// Autobuy cap is rupees in the wire format; converted to paise in the handler.
export const autobuySettingsSchema = z.object({
  enabled: z.boolean().optional(),
  perTransactionCapInr: z.number().positive().max(15_000).optional(),
  dailyCapInr: z.number().positive().max(100_000).optional(),
  requireConfirm: z.boolean().optional(),
});

export const ssoStartSchema = z.object({
  organizationId: z.string().min(1).max(255),
  providerId: z.string().min(1).max(255),
});

// Vault registration is all-or-nothing: a partial set would leave the server
// holding a half-configured backup it can never verify against.
export const vaultRegisterSchema = z.object({
  boxPubkey: z.string().regex(/^[0-9a-fA-F]+$/, 'boxPubkey must be hex'),
  // Salt is base64; the wrapped blobs are HEX of the AES-GCM ciphertext, so
  // bound them well above any real key (an Ed25519 PKCS#8 wrap hex-encodes to
  // ~130 chars) without assuming a fixed length.
  salt: z.string().min(1).max(512),
  wrappedUmk: z.string().min(1).max(8192),
  wrappedIdentityPrivkey: z.string().min(1).max(8192),
  verifyTag: z.string().min(1).max(512).optional(),
});

export const vaultRecoveryCheckSchema = z.object({
  // HMAC-SHA256 derived on-device from the recovery phrase. Kept permissive on
  // purpose: the handler must return 404 (no backup) before it can judge the
  // proof, so a stricter schema here would mask that with a 400.
  proof: z.string().min(1).max(512).optional(),
});

export const commentCreateSchema = z.object({
  text: z.string().min(1).max(4000).optional(),
  /** E2E envelope (base64 nonce‖ct) under the channel key; AAD binds the
   *  post id + sender id + comment id. When present, `text` is not stored. */
  ciphertext: z.string().max(64_000).optional(),
  encryptionMeta: z.string().max(2_000).optional(),
}).refine((v) => Boolean(v.text?.trim() || v.ciphertext), { message: 'text or ciphertext is required' });

export const channelBanSchema = z.object({
  userId: z.string().min(1),
  reason: z.string().max(500).optional(),
});

// ── Moderation (Phase 4) ──
export const sanctionSchema = z.object({
  userId: z.string().uuid(),
  channelId: z.string().uuid().optional(),
  communityId: z.string().uuid().optional(),
  kind: z.enum(['warn', 'silence', 'suspend', 'ban']),
  reason: z.string().max(500).optional(),
  /** ISO date, or omitted for a permanent sanction. */
  expiresAt: z.string().datetime().optional(),
}).refine((v) => Boolean(v.channelId || v.communityId), { message: 'channelId or communityId is required' });

export const moderationActionSchema = z.object({
  action: z.enum(['dismiss', 'remove_content', 'reinstate']),
  sanction: z.object({
    kind: z.enum(['warn', 'silence', 'suspend', 'ban']),
    reason: z.string().max(500).optional(),
    expiresAt: z.string().datetime().optional(),
  }).optional(),
});

export const communityRulesSchema = z.object({
  rules: z.array(z.string().min(1).max(2000)).max(30),
});

// ── Creator subscriptions (Phase 5) ──
export const createPlanSchema = z.object({
  name: z.string().min(1).max(80),
  /** The sticker price in paise (₹200 = 20000). */
  priceMinor: z.number().int().min(100).max(100_000_000),
  interval: z.enum(['month', 'year']),
  trialDays: z.number().int().min(0).max(90).optional(),
});
// Named distinctly from the shopping `checkoutSchema` above: two exports with
// one name silently made the last one win, and the shopping cart checkout was
// being validated against `{ planId }`.
export const subscriptionCheckoutSchema = z.object({
  planId: z.string().uuid(),
});
/** Plan edits: pause/resume, rename, re-price, change the trial. A price
 *  change applies to new charges only (existing periods stay as paid). */
export const updatePlanSchema = z.object({
  active: z.boolean().optional(),
  name: z.string().min(1).max(80).optional(),
  priceMinor: z.number().int().min(100).max(100_000_000).optional(),
  trialDays: z.number().int().min(0).max(90).optional(),
});
export const verifySubscriptionSchema = z.object({
  planId: z.string().uuid(),
  razorpayOrderId: z.string().min(4).max(128),
  razorpayPaymentId: z.string().min(4).max(128),
  razorpaySignature: z.string().min(16).max(256),
});

export const cookAlongJoinSchema = z.object({
  wantInteractive: z.boolean().optional(),
});

// ── Learning layer (Phase 6) ──
export const createCourseSchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(2_000).optional(),
  coverUrl: z.string().url().max(500).optional(),
});
export const updateCourseSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  description: z.string().max(2_000).optional(),
  published: z.boolean().optional(),
});
export const createLessonSchema = z.object({
  /** Client-generated row id: the E2E AAD binds the lesson id, so the author
   *  must know it before the body is encrypted (same idea as a post's
   *  clientId). Optional for a lesson with no encrypted body. */
  id: z.string().uuid().optional(),
  title: z.string().min(1).max(120),
  /** E2E envelope; the server never reads it. */
  bodyCiphertext: z.string().max(200_000).optional(),
  encryptionMeta: z.string().max(2_000).optional(),
  estimatedMinutes: z.number().int().min(1).max(600).optional(),
  orderIndex: z.number().int().min(0).max(10_000).optional(),
});
export const updateLessonSchema = createLessonSchema.partial().extend({
  published: z.boolean().optional(),
});
export const eventRsvpSchema = z.object({
  status: z.enum(['going', 'maybe', 'not_going']),
  /** Minutes before the start to remind; omit for none. Rejected if past. */
  remindMinutes: z.number().int().min(5).max(10_080).nullable().optional(),
});
export const createEventSchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(2_000).optional(),
  startsAt: z.string().datetime({ offset: true }).or(z.string().datetime()),
  endsAt: z.string().datetime({ offset: true }).or(z.string().datetime()).optional(),
});

export const reportAppealSchema = z.object({
  action: z.enum(['dismiss', 'remove_content', 'reinstate']).optional(),
});

export const cookMessageSchema = z.object({
  body: z.string().min(1).max(2000),
  kind: z.enum(['text', 'system']).default('text'),
});

export const linkedAccountAuthSchema = z.object({
  platform: z.enum(['blinkit', 'zepto', 'swiggy', 'instamart', 'bigbasket', 'amazon', 'flipkart']),
  authCode: z.string().min(1).max(4096),
  redirectUri: z.string().url().max(2048).optional(),
});

// Explicit consent decision for a provider-connection ask (POST
// /connections/:provider/consent). `granted` must be sent explicitly — a
// omitted/falsey field can never be read as "yes".
export const providerConsentSchema = z.object({
  consentId: z.string().min(1).max(64),
  granted: z.boolean(),
});

export const directInviteSchema = z
  .object({
    userId: z.string().min(1).optional(),
    email: z.string().email().optional(),
    role: z.string().min(1).max(40).default('member'),
  })
  .refine((v) => v.userId || v.email, {
    message: 'userId or email is required',
    path: ['email'],
  });

// Ownership transfer is a privilege escalation, so re-auth is mandatory.
export const ownershipTransferSchema = z.object({
  password: z.string().min(1).max(1024),
});

export const deleteWorkspaceSchema = z.object({
  // Optional at the schema layer so the ownership check runs first and a
  // non-owner gets 403; the handler still requires an exact name match.
  confirmName: z.string().min(1).max(120).optional(),
});

// SAML ACS: both casings appear because Azure AD sends SAMLResponse and
// generic IdPs send samlResponse.
export const samlAssertionSchema = z.object({
  SAMLResponse: z.string().min(1).optional(),
  samlResponse: z.string().min(1).optional(),
  RelayState: z.string().max(2048).optional(),
  relayState: z.string().max(2048).optional(),
  org: z.string().min(1).max(255).optional(),
});

export const samlLogoutSchema = z.object({
  sessionIndex: z.string().max(255).optional(),
  nameId: z.string().min(1).max(512).optional(),
  reason: z.string().min(1).max(255).optional(),
  SAMLRequest: z.string().min(1).optional(),
  RelayState: z.string().max(2048).optional(),
});

// ── §9.8 — new_features.md (NF1–NF8, B1–B3) ──

// NF7 — health guardian household profiles.
const guardianTokenArray = z.array(z.string().min(1).max(80)).max(40);
export const dietaryProfileSchema = z.object({
  memberName: z.string().min(1).max(80),
  kind: z.enum(['allergy', 'condition', 'preference']),
  /** Lowercase trigger tokens matched against ingredient names/canonical keys
   *  and `ingredients.allergens` (e.g. 'peanut', 'lactose', 'high_sodium'). */
  allergens: guardianTokenArray.default([]),
  conditions: guardianTokenArray.default([]),
  severity: z.enum(['fatal', 'moderate', 'mild']).optional(),
  note: z.string().max(500).optional(),
  active: z.boolean().default(true),
});
export const dietaryProfilePatchSchema = dietaryProfileSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field required' });
/** POST /dietary/evaluate — which household profiles conflict with these ingredients? */
export const dietaryEvaluateSchema = z.object({
  ingredients: z.array(z.string().min(1).max(200)).min(1).max(100),
});

// NF2 — heirloom capture ("Grandma mode").
export const heirloomCreateSchema = z.object({
  language: z.string().min(2).max(20),
  durationSec: z.number().int().min(30).max(900), // 15-minute recording cap
  title: z.string().min(1).max(200).optional(),
});
export const heirloomConfirmSchema = z.object({
  title: z.string().min(1).max(200),
  /** Structured recipe body (ingredients/steps/servings) as edited by the user. */
  body: z.record(z.string(), z.unknown()),
  language: z.string().min(2).max(20),
  servings: z.number().positive().max(100).optional(),
  cuisine: z.string().max(80).optional(),
});

// NF5 — community substitution graph.
export const substitutionContributeSchema = z.object({
  fromKey: z.string().min(1).max(120),
  toKey: z.string().min(1).max(120),
  ratioText: z.string().max(120).optional(),
  techniqueDelta: z.string().max(500).optional(),
  flavorNote: z.string().max(300).optional(),
});

// NF6 — creator monetization.
export const creatorApplySchema = z.object({
  payoutHandleType: z.enum(['upi', 'bank']),
  payoutHandle: z.string().min(4).max(80),
  bio: z.string().max(500).optional(),
});
export const creatorProductSchema = z
  .object({
    type: z.enum(['collection', 'cookalong_ticket']),
    title: z.string().min(1).max(120),
    description: z.string().max(1000).optional(),
    priceInr: z.number().int().min(1).max(100_000),
    collectionId: z.string().uuid().optional(),
    cookalongId: z.string().uuid().optional(),
  })
  .refine((v) => (v.type === 'collection' ? Boolean(v.collectionId) : Boolean(v.cookalongId)), {
    message: 'collection products need collectionId; cookalong tickets need cookalongId',
  });
// Razorpay one-time purchase confirmation (HMAC verified server-side).
export const creatorPurchaseConfirmSchema = z.object({
  razorpayOrderId: z.string().min(1),
  razorpayPaymentId: z.string().min(1),
  razorpaySignature: z.string().min(1),
});
// Admin/curation status bodies (moderation-console bearer routes). Zod-typed
// so the console PATCH endpoints go through validate() instead of raw parsing.
export const creatorStatusSchema = z.object({
  status: z.enum(['approved', 'suspended', 'applied']),
});
export const substitutionStatusSchema = z.object({
  status: z.enum(['active', 'pending', 'rejected']),
});

// B1 — enterprise org grouping.
export const createOrgSchema = z.object({ name: z.string().min(1).max(120) });
export const orgOutletSchema = z.object({ workspaceId: z.string().uuid() });
// B2 — dish-cost rollup window.
export const dishCostQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// NF1 — video-sync telemetry bodies (feature itself is client-side).
export const videoSyncEventSchema = z.object({
  recipeId: z.string().uuid(),
  stepOrder: z.number().int().positive().optional(),
});
