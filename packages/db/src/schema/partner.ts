import { pgTable, uuid, text, boolean, jsonb, integer, timestamp, numeric, varchar } from 'drizzle-orm/pg-core';
import { profiles } from './users';
import { recipes } from './recipes';

// ── imports · one row per share-into-app event FR-1.1 (05-Data-Model §5) ──
export const imports = pgTable('imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  rawPayload: text('raw_payload').notNull(),
  payloadKind: varchar('payload_kind', { length: 10 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('queued'),
  recipeId: uuid('recipe_id').references(() => recipes.id),
  platform: text('platform'),
  failureReason: text('failure_reason'),
  idempotencyKey: uuid('idempotency_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── import_jobs · pipeline attempt log FR-1.3 ──
export const importJobs = pgTable('import_jobs', {
  importId: uuid('import_id').notNull().references(() => imports.id),
  attempt: integer('attempt').notNull(),
  fetcherUsed: text('fetcher_used'),
  stageReached: text('stage_reached'),
  model: text('model'),
  tokensIn: integer('tokens_in'),
  tokensOut: integer('tokens_out'),
  costUsd: numeric('cost_usd'),
  confidence: numeric('confidence'),
  error: jsonb('error'),
  triggerRunId: text('trigger_run_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.importId, t.attempt] } }]);

// ── voice_notes · FR-1.6/FR-8.3 ──
export const voiceNotes = pgTable('voice_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  purpose: varchar('purpose', { length: 20 }).notNull(),
  r2Key: text('r2_key').notNull(),
  transcript: text('transcript'),
  locale: text('locale'),
  sttProvider: text('stt_provider'),
  durationS: numeric('duration_s'),
  recipeId: uuid('recipe_id').references(() => recipes.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── AI Discovery · ai_chats / ai_chat_messages / ai_proposals (05-Data-Model §6) ──
export const aiChats = pgTable('ai_chats', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  title: text('title'),
  kind: varchar('kind', { length: 20 }).notNull().default('discovery'),
  messageCount: integer('message_count').notNull().default(0),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aiChatMessages = pgTable('ai_chat_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  chatId: uuid('chat_id').notNull().references(() => aiChats.id),
  role: varchar('role', { length: 10 }).notNull(),
  content: text('content').notNull(),
  citations: jsonb('citations'),
  toolCalls: jsonb('tool_calls'),
  tokensIn: integer('tokens_in'),
  tokensOut: integer('tokens_out'),
  model: text('model'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aiProposals = pgTable('ai_proposals', {
  id: uuid('id').primaryKey().defaultRandom(),
  chatId: uuid('chat_id').notNull().references(() => aiChats.id),
  messageId: uuid('message_id').references(() => aiChatMessages.id),
  recipeDraft: jsonb('recipe_draft').notNull(),
  status: varchar('status', { length: 10 }).notNull().default('proposed'),
  // CONTEXT §Discovery Chat — variants ("make it vegan") chain to the original
  // so the thread renders a proposal tree.
  parentProposalId: uuid('parent_proposal_id'),
  acceptedRecipeId: uuid('accepted_recipe_id').references(() => recipes.id),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Cooking Partner · partner_sessions (05-Data-Model §7) ──
export const partnerSessions = pgTable('partner_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  workspaceId: uuid('workspace_id'),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  state: varchar('state', { length: 20 }).notNull().default('setup'),
  cameraEnabled: boolean('camera_enabled').notNull().default(false),
  // FR-3.14 — capture cadence (changes.md §3). 'continuous' = 1 FPS;
  // 'ondemand' = the AI asks for a frame; 'phase_auto' = automatic phase-based
  // routing (§10). This enum is the ONLY thing persisted about capture — frame
  // pixels are never written anywhere (FR-3.13).
  frameMode: varchar('frame_mode', { length: 16 }).notNull().default('phase_auto'),
  language: text('language').notNull(),
  liveProvider: varchar('live_provider', { length: 20 }).notNull().default('gemini_live'),
  livekitRoom: text('livekit_room'),
  servings: numeric('servings'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  endReason: varchar('end_reason', { length: 20 }),
  minutesConsumed: numeric('minutes_consumed').notNull().default('0'),
  // Supervisory remaining-minutes budget, maintained by the API heartbeat
  // (authoritative). The worker seeds SessionSupervisor from this column;
  // -1 = unlimited fair-use. NULL (pre-migration rows) → worker default.
  minutesBudget: integer('minutes_budget'),
  costUsd: numeric('cost_usd'),
  // Quota-burn accounting (changes.md §6): `minutes_consumed` records QUOTA
  // UNITS (real minutes × the mode's burn rate) while `cost_usd` records
  // actual provider spend. Kept separate so tier margin is auditable.
  quotaBurnRate: numeric('quota_burn_rate'),
  substitutionsCount: integer('substitutions_count').notNull().default(0),
  summary: jsonb('summary'),
  // NF7 health guardian (new_features.md): household profiles snapshotted at
  // session start so the worker grounds its guidance without a re-query.
  // Structured {memberName, kind, severity, tokens[]} — never free-form prose.
  dietaryContext: jsonb('dietary_context'),
  // CONTEXT §Derived Recipe — the fork saved from this session's working copy.
  derivedRecipeId: uuid('derived_recipe_id'),
  resumeTokenRef: text('resume_token_ref'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── session_tasks · task engine FR-3.7 ──
export const sessionTasks = pgTable('session_tasks', {
  sessionId: uuid('session_id').notNull().references(() => partnerSessions.id),
  taskOrder: integer('task_order').notNull(),
  kind: varchar('kind', { length: 20 }).notNull(),
  label: text('label').notNull(),
  stepRef: integer('step_ref'),
  dependsOn: integer('depends_on').array(),
  status: varchar('status', { length: 20 }).notNull().default('pending'),
  completedBy: varchar('completed_by', { length: 10 }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  replanGeneration: integer('replan_generation').notNull().default(0),
  payload: jsonb('payload'),
}, (t) => [{ pk: { columns: [t.sessionId, t.taskOrder, t.replanGeneration] } }]);

// ── session_timers · FR-3.8 ──
export const sessionTimers = pgTable('session_timers', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => partnerSessions.id),
  label: text('label').notNull(),
  durationS: integer('duration_s').notNull(),
  firesAt: timestamp('fires_at', { withTimezone: true }),
  state: varchar('state', { length: 10 }).notNull().default('running'),
});

// ── session_events · audit FR-3.5/3.13 ──
export const sessionEvents = pgTable('session_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => partnerSessions.id),
  kind: varchar('kind', { length: 20 }).notNull(),
  payload: jsonb('payload'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});