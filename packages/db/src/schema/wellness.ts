import { pgTable, uuid, boolean, text, timestamp } from 'drizzle-orm/pg-core';
import { profiles } from './users';

// ── dietary_profiles · NF7 health guardian (new_features.md) ──
// Household member profiles carrying allergies / medical conditions / dietary
// preferences. Enforced at four surfaces: discovery proposal cards, partner
// session context injection, substitution replan double-confirm, and shopping
// cart drafts. Triggers are lowercase tokens (e.g. 'peanut', 'lactose',
// 'high_sodium') matched case-insensitively against ingredient names, canonical
// keys, and ingredients.allergens — no ontology dependency required.
// Profiles are NOT vault content: they are enforcement context, encrypted at
// rest only by RLS scoping.
export const dietaryProfiles = pgTable('dietary_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  memberName: text('member_name').notNull(),
  kind: text('kind').notNull(), // 'allergy' | 'condition' | 'preference'
  /** Lowercase trigger tokens for ingredients/items to guard. */
  allergens: text('allergens').array().notNull().default([]),
  /** Condition tokens ('diabetic', 'low_sodium', 'pregnancy', …). */
  conditions: text('conditions').array().notNull().default([]),
  severity: text('severity'), // 'fatal' | 'moderate' | 'mild' | null
  note: text('note'),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
