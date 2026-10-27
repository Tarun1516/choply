import { pgTable, uuid, integer, text, varchar, timestamp, unique } from 'drizzle-orm/pg-core';
import { profiles } from './users';

// ── substitutions · NF5 community substitution graph (new_features.md) ──
// Crowd-sourced "what instead of X" knowledge. Keys are lowercase ingredient
// tokens (canonical ingredient keys when known, free-text names otherwise) so
// the table is language-agnostic — localization happens via ingredient_names at
// read time. The replan engine queries active rows BEFORE any LLM pass; hits
// are logged to session_events with their source.
// One row per (from,to) pair: votes + useCount aggregate on it; re-contributions
// refresh the body instead of forking it.
export const substitutions = pgTable('substitutions', {
  id: uuid('id').primaryKey().defaultRandom(),
  fromKey: text('from_key').notNull(),
  toKey: text('to_key').notNull(),
  ratioText: text('ratio_text'),
  techniqueDelta: text('technique_delta'),
  flavorNote: text('flavor_note'),
  source: varchar('source', { length: 12 }).notNull().default('community'), // curated|session|community
  status: varchar('status', { length: 10 }).notNull().default('pending'), // active|pending|rejected
  useCount: integer('use_count').notNull().default(0),
  upvotes: integer('upvotes').notNull().default(0),
  submittedBy: uuid('submitted_by').references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ uniq: unique('substitutions_pair_uniq').on(t.fromKey, t.toKey) }]);

// One vote per user per substitution (idempotent upvote).
export const substitutionVotes = pgTable('substitution_votes', {
  substitutionId: uuid('substitution_id').notNull().references(() => substitutions.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: unique('substitution_votes_uniq').on(t.substitutionId, t.userId) }]);
