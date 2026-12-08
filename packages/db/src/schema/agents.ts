// Agent + commerce schema (FR-4) — split out of ops.ts (C3).
import { pgTable, uuid, text, jsonb, boolean, numeric, integer, timestamp, varchar } from 'drizzle-orm/pg-core';
import { profiles } from './users';

export const agentRuns = pgTable('agent_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  workspaceId: uuid('workspace_id'),
  agentType: varchar('agent_type', { length: 30 }).notNull(),
  input: jsonb('input'),
  status: varchar('status', { length: 20 }).notNull().default('queued'),
  toolCalls: jsonb('tool_calls'),
  output: jsonb('output'),
  requiresConfirmation: boolean('requires_confirmation').notNull().default(false),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  confirmedBy: uuid('confirmed_by'),
  costUsd: numeric('cost_usd'),
  modelChain: text('model_chain').array(),
  error: jsonb('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * User preferences for the scheduled agents (NF16): the weekly "what to cook"
 * digest, expiry alerts, and price-drop watch. One row per user; absence means
 * the defaults below, so a cook who never opens the screen still gets the two
 * safety-relevant notifications.
 */
export const agentSchedules = pgTable('agent_schedules', {
  userId: uuid('user_id').primaryKey().references(() => profiles.id),
  weeklyDigest: boolean('weekly_digest').notNull().default(true),
  expiryAlerts: boolean('expiry_alerts').notNull().default(true),
  priceWatch: boolean('price_watch').notNull().default(false),
  /** 0 = Sunday … 6 = Saturday, in the user's local calendar. */
  digestWeekday: integer('digest_weekday').notNull().default(0),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const linkedAccounts = pgTable('linked_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  provider: varchar('provider', { length: 20 }).notNull(),
  status: varchar('status', { length: 10 }).notNull().default('linked'),
  credentialsCiphertext: text('credentials_ciphertext'),
  scopes: jsonb('scopes'),
  linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shoppingCarts = pgTable('shopping_carts', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').references(() => profiles.id),
  workspaceId: uuid('workspace_id'),
  agentRunId: uuid('agent_run_id'),
  provider: text('provider'),
  state: varchar('state', { length: 10 }).notNull().default('draft'),
  subtotalMinor: integer('subtotal_minor'),
  currency: varchar('currency', { length: 3 }).notNull().default('INR'),
  priceCheckedAt: timestamp('price_checked_at', { withTimezone: true }),
  checkoutDeeplink: text('checkout_deeplink'),
  ondcOrderId: text('ondc_order_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shoppingCartItems = pgTable('shopping_cart_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  cartId: uuid('cart_id').notNull().references(() => shoppingCarts.id),
  name: text('name').notNull(),
  ingredientId: uuid('ingredient_id'),
  quantity: numeric('quantity').notNull(),
  unit: text('unit').notNull(),
  unitPriceMinor: integer('unit_price_minor'),
  available: boolean('available').notNull().default(true),
  substitutionOf: text('substitution_of'),
  /**
   * Per-platform quotes (0023): [{ platform, title, priceInr, available,
   * deepLink? }]. NULL means "not fetched yet" — which the API reports as a
   * distinct status rather than an empty matches array, because a client
   * cannot otherwise tell "unavailable" from "nobody stocks this".
   */
  quotes: jsonb('quotes'),
});

export const autobuySettings = pgTable('autobuy_settings', {
  userId: uuid('user_id').primaryKey().references(() => profiles.id),
  enabled: boolean('enabled').notNull().default(false),
  maxTxnMinor: integer('max_txn_minor').notNull().default(200000),
  maxTxnMinorHardCap: integer('max_txn_minor_hard_cap').notNull().default(1500000),
  planMinTier: text('plan_min_tier').notNull().default('ai_pro_plus'),
  requireConfirm: boolean('require_confirm').notNull().default(true),
  defaultProvider: text('default_provider'),
  upiMandateId: text('upi_mandate_id'),
});

export const budgetEntries = pgTable('budget_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  workspaceId: uuid('workspace_id'),
  sourceType: varchar('source_type', { length: 12 }).notNull().default('manual'),
  cartId: uuid('cart_id'),
  label: text('label'),
  amountMinor: integer('amount_minor').notNull(),
  spentAt: timestamp('spent_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const budgetSettings = pgTable('budget_settings', {
  userId: uuid('user_id').primaryKey().references(() => profiles.id),
  workspaceId: uuid('workspace_id'),
  monthlyCapMinor: integer('monthly_cap_minor'),
  alertPct: integer('alert_pct').notNull().default(80),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const evalHistory = pgTable('eval_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  suite: text('suite').notNull(),
  passed: integer('passed').notNull(),
  failed: integer('failed').notNull(),
  accuracy: numeric('accuracy'),
  details: jsonb('details'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});