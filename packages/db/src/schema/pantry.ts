// Pantry schema (FR-8) — split out of ops.ts (C3) for per-domain file layout.
// Re-exported by ops.ts so existing imports keep working.
import { pgTable, uuid, text, numeric, integer, timestamp, varchar, date } from 'drizzle-orm/pg-core';
import { profiles } from './users';

export const pantryItems = pgTable('pantry_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').references(() => profiles.id),
  workspaceId: uuid('workspace_id'),
  ingredientId: uuid('ingredient_id'),
  customName: text('custom_name'),
  quantity: numeric('quantity').notNull(),
  unit: text('unit').notNull(),
  quality: varchar('quality', { length: 10 }).notNull().default('fresh'),
  mfgDate: date('mfg_date'),
  expiryDate: date('expiry_date'),
  status: varchar('status', { length: 20 }).notNull().default('in_stock'),
  location: varchar('location', { length: 10 }).notNull().default('pantry'),
  lowThreshold: numeric('low_threshold'),
  brand: text('brand'),
  barcode: text('barcode'),
  purchasePriceMinor: integer('purchase_price_minor'),
  addedVia: varchar('added_via', { length: 10 }).notNull().default('manual'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pantryTransactions = pgTable('pantry_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  pantryItemId: uuid('pantry_item_id').notNull().references(() => pantryItems.id),
  delta: numeric('delta').notNull(),
  reason: varchar('reason', { length: 20 }).notNull(),
  refId: uuid('ref_id'),
  actorId: uuid('actor_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});