import { pgTable, uuid, integer, boolean, text, varchar, timestamp, unique } from 'drizzle-orm/pg-core';
import { profiles } from './users';
import { collections } from './recipes';
import { cookAlongEvents } from './community';

// ── creator monetization · NF6 (new_features.md) — Phase A ledger ──
// Creators sell recipe collections and ticketed cook-alongs. The platform fee
// is basis points on creator_profiles; payouts are MANUAL monthly in v1 —
// this schema records (ledger only) and never decides tax/GST/TDS.

// Creator application + payout handle. status gate: only 'approved' creators
// can create products or earn.
export const creatorProfiles = pgTable('creator_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id).unique(),
  status: varchar('status', { length: 12 }).notNull().default('applied'), // applied|approved|suspended
  payoutHandleType: varchar('payout_handle_type', { length: 8 }).notNull().default('upi'),
  payoutHandle: text('payout_handle'),
  feeBps: integer('fee_bps').notNull().default(1500),
  bio: text('bio'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// A purchasable product: a paid collection or a cook-along ticket. Exactly one
// of collectionId / cookalongId is set (enforced by the API schema).
export const creatorProducts = pgTable('creator_products', {
  id: uuid('id').primaryKey().defaultRandom(),
  creatorId: uuid('creator_id').notNull().references(() => creatorProfiles.id),
  type: varchar('type', { length: 20 }).notNull(), // collection|cookalong_ticket
  title: text('title').notNull(),
  description: text('description'),
  priceMinor: integer('price_minor').notNull(),
  collectionId: uuid('collection_id').references(() => collections.id),
  cookalongId: uuid('cookalong_id').references(() => cookAlongEvents.id),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// One-time purchase ledger. providerOrderId unique → webhook/confirm replay
// can never double-credit (mirrors addon_purchases.providerReference).
export const creatorPurchases = pgTable('creator_purchases', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id').notNull().references(() => creatorProducts.id),
  buyerId: uuid('buyer_id').notNull().references(() => profiles.id),
  rail: varchar('rail', { length: 12 }).notNull().default('razorpay'), // razorpay|revenuecat
  providerOrderId: text('provider_order_id').unique(),
  providerPaymentId: text('provider_payment_id'),
  status: varchar('status', { length: 10 }).notNull().default('created'), // created|paid|failed|refunded
  amountMinor: integer('amount_minor').notNull(),
  refundedAt: timestamp('refunded_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Platform-vs-creator split per PAID purchase, written once at payment capture.
export const creatorEarnings = pgTable('creator_earnings', {
  id: uuid('id').primaryKey().defaultRandom(),
  purchaseId: uuid('purchase_id').notNull().references(() => creatorPurchases.id).unique(),
  creatorId: uuid('creator_id').notNull().references(() => creatorProfiles.id),
  grossMinor: integer('gross_minor').notNull(),
  feeMinor: integer('fee_minor').notNull(),
  netMinor: integer('net_minor').notNull(),
  payoutStatus: varchar('payout_status', { length: 6 }).notNull().default('due'), // due|paid
  paidAt: timestamp('paid_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ uniq: unique('creator_earnings_purchase_uniq').on(t.purchaseId) }]);
