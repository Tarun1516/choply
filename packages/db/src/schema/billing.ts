import { pgTable, uuid, text, jsonb, integer, timestamp, numeric, varchar, boolean } from 'drizzle-orm/pg-core';
import { profiles } from './users';
import { workspaces } from './workspaces';

// ── plans · static seed (PRD §8/§9) ·noT· ──
export const plans = pgTable('plans', {
  tier: varchar('tier', { length: 20 }).primaryKey(),
  monthlyMinor: integer('monthly_minor').notNull(),
  yearlyMinor: integer('yearly_minor').notNull(),
  entitlements: jsonb('entitlements').notNull(),
}, () => []);

// ── subscriptions ──
export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => profiles.id),
  workspaceId: uuid('workspace_id').references(() => workspaces.id),
  planTier: varchar('plan_tier', { length: 20 }).notNull(),
  rail: varchar('rail', { length: 20 }).notNull(),
  railCustomerId: text('rail_customer_id'),
  railSubscriptionId: text('rail_subscription_id'),
  status: varchar('status', { length: 10 }).notNull(),
  term: varchar('term', { length: 10 }).notNull(),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  gracePeriodEndsAt: timestamp('grace_period_ends_at', { withTimezone: true }),
  graceReminderSentAt: timestamp('grace_reminder_sent_at', { withTimezone: true }),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── usage_counters · entitlement metering (05-Data-Model §17) ──
export const usageCounters = pgTable('usage_counters', {
  userId: uuid('user_id').notNull(),
  workspaceId: uuid('workspace_id'),
  periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
  periodKind: varchar('period_kind', { length: 10 }).notNull(),
  importsCount: integer('imports_count').notNull().default(0),
  voiceNotesCount: integer('voice_notes_count').notNull().default(0),
  chatMsgsCount: integer('chat_msgs_count').notNull().default(0),
  partnerMinutesUsed: numeric('partner_minutes_used').notNull().default('0'),
  agentRuns: jsonb('agent_runs').notNull().default('{}'),
  shoppingDraftsCount: integer('shopping_drafts_count').notNull().default(0),
  // §9.8 (new_features.md): NF5 daily substitution-graph lookups, NF2 monthly
  // heirloom recordings.
  substitutionLookupsCount: integer('substitution_lookups_count').notNull().default(0),
  heirloomCount: integer('heirloom_count').notNull().default(0),
  addonMinutesBalance: numeric('addon_minutes_balance').notNull().default('0'),
  extra: jsonb('extra'),
}, (t) => [{ pk: { columns: [t.userId, t.periodStart, t.periodKind] } }]);

// ── addon_purchases ──
export const addonPurchases = pgTable('addon_purchases', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => profiles.id),
  workspaceId: uuid('workspace_id').references(() => workspaces.id),
  addon: varchar('addon', { length: 20 }).notNull(),
  quantity: integer('quantity').notNull().default(1),
  rail: varchar('rail', { length: 20 }).notNull(),
  priceMinor: integer('price_minor').notNull(),
  status: varchar('status', { length: 10 }).notNull().default('active'),
  // Provider receipt/order id. Unique per (user, addon) where present, which
  // is what makes add-on crediting exactly-once on a replayed request.
  providerReference: text('provider_reference'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── billing_events · webhook ledger (dedupe + reconcile) ──
export const billingEvents = pgTable('billing_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  rail: varchar('rail', { length: 20 }).notNull(),
  railEventId: text('rail_event_id').unique().notNull(),
  payload: jsonb('payload').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
