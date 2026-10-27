import { integer, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { profiles } from './users';

// ── heirloom_recordings · NF2 "Grandma mode" (new_features.md) ──
// A recorded family cooking session (audio, up to 15 min) that the pipeline
// transcribes (Sarvam STT) and structures into a real recipe proposal in the
// speaker's language. Confirm copies the proposal into a normal recipe; the
// original audio stays attached to that recipe as recipe_media.
// Media lives in R2 under the caller's scope; only the KEY is stored here.
export const heirloomRecordings = pgTable('heirloom_recordings', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  status: varchar('status', { length: 14 }).notNull().default('transcribing'), // transcribing|structuring|ready|failed
  language: varchar('language', { length: 20 }).notNull(),
  mediaKey: text('media_key').notNull(),
  durationSec: integer('duration_sec').notNull(),
  title: text('title'),
  transcript: text('transcript'),
  /** Structured recipe draft produced by the worker ( ingredients/steps/
   *  servings in the speaker's language) — user-edited before confirm. */
  draft: jsonb('draft'),
  proposalId: uuid('proposal_id'),
  recipeId: uuid('recipe_id'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
