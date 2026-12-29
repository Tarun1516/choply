import { sql } from 'drizzle-orm';
import { pgTable, uuid, text, boolean, jsonb, integer, timestamp, varchar } from 'drizzle-orm/pg-core';

// ── profiles · 1:1 with auth identity (05-Data-Model §2) ──
// Clerk cutover: `id` stays the internal uuid (stable across providers);
// `clerk_id` maps the Clerk JWT `sub` (`user_...`) to it. JIT-provisioned
// on first authenticated request (auth middleware); unique so a Clerk
// identity can never own two profiles.
export const profiles = pgTable('profiles', {
  id: uuid('id').primaryKey(),
  clerkId: text('clerk_id').unique(),
  displayName: text('display_name').notNull(),
  /** Public handle for discovery: unique, lower-case. Nullable only for rows
   *  that predate 0050 (all are backfilled by the migration). */
  username: text('username'),
  avatarUrl: text('avatar_url'),
  phone: text('phone'),
  email: text('email'),
  bio: text('bio'),
  homeWorkspaceId: uuid('home_workspace_id'),
  vaultEnabled: boolean('vault_enabled').notNull().default(false),
  // changes.md §9.2 — timestamp the first vault enablement so day 1/3/7 nag
  // can trigger. Null means never enabled or pre-migration.
  vaultEnabledAt: timestamp('vault_enabled_at', { withTimezone: true }),
  referralCode: text('referral_code'),
  // DPDP/GDPR account deletion (FR §10): set at DELETE /me, hard-purged by
  // the workers accountPurge job when now() >= purge_at.
  purgeAt: timestamp('purge_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── user_settings · F9 / FR-2.5 ──
export const userSettings = pgTable('user_settings', {
  userId: uuid('user_id').primaryKey().references(() => profiles.id),
  uiLocale: text('ui_locale').notNull().default('en'),
  aiVoiceLocale: text('ai_voice_locale').notNull().default('en'),
  units: text('units').notNull().default('metric'),
  dietaryPrefs: jsonb('dietary_prefs').notNull().default('[]'),
  skillLevel: text('skill_level').notNull().default('beginner'),
  /** Onboarding answers: goal, obstacle and how they heard about us. */
  onboardingAnswers: jsonb('onboarding_answers'),
  expiryWarningDays: integer('expiry_warning_days').notNull().default(3),
  memoryToggles: jsonb('memory_toggles').notNull().default('{"preferences":true,"cook_history":true,"session_summaries":true}'),
  darkMode: text('dark_mode').notNull().default('auto'),
  /** Who may start a direct message with this cook:
   *  'anyone' — any Uneats user
   *  'mutual' — only cooks sharing a community/channel/group with them
   *  'request' — the first message arrives as a request to accept or decline */
  dmPolicy: varchar('dm_policy', { length: 16 }).notNull().default('anyone'),
  // changes.md §5 — one-time partner capture-mode sheet. Mirrored to the
  // ACCOUNT so a reinstall on the same device never re-shows the sheet; the
  // on-device flag is only the fast path. Null last_frame_mode = never chose.
  partnerModeSheetSeen: boolean('partner_mode_sheet_seen').notNull().default(false),
  lastFrameMode: varchar('last_frame_mode', { length: 16 }),
});

// ── devices · push tokens ──
export const devices = pgTable('devices', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  platform: text('platform').notNull(),
  expoPushToken: text('expo_push_token').unique(),
  appVersion: text('app_version'),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── notification_preferences · FR-7.3/7.4 non-disableable rows ──
export const notificationPreferences = pgTable('notification_preferences', {
  userId: uuid('user_id').primaryKey().references(() => profiles.id),
  perTypeOptOuts: jsonb('per_type_opt_outs').notNull().default('{}'),
});

// ── ingredient ontology · FR-9.3 ──
export const ingredients = pgTable('ingredients', {
  id: uuid('id').primaryKey().defaultRandom(),
  canonicalKey: text('canonical_key').unique().notNull(),
  category: text('category').notNull(),
  defaultUnit: text('default_unit').notNull().default('g'),
  nutritionPer100g: jsonb('nutrition_per_100g'),
  allergens: text('allergens').array().notNull().default(sql`'{}'`),
});

// ── ingredient_names · localized FR-9.3 ──
export const ingredientNames = pgTable('ingredient_names', {
  ingredientId: uuid('ingredient_id').notNull().references(() => ingredients.id),
  locale: text('locale').notNull(),
  name: text('name').notNull(),
  isUserDefined: boolean('is_user_defined').notNull().default(false),
  ownerId: uuid('owner_id'),
}, (t) => [{ pk: { columns: [t.ingredientId, t.locale, t.name] } }]);