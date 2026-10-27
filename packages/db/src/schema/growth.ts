import { pgTable, uuid, integer, jsonb, date, timestamp, numeric, varchar, unique } from 'drizzle-orm/pg-core';
import { profiles } from './users';
import { recipes } from './recipes';

// ── savings_snapshots · NF3 savings receipt (new_features.md) ──
// Monthly per-user rollup: what the pantry + cook history saved the user in
// real money. Computed by the savings-sweep worker (and on demand via
// POST /savings/refresh); read by the Home card and the paywall renewal screen.
// All money is integer paise-minor like budget_entries — never floats.
export const savingsSnapshots = pgTable('savings_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  periodStart: date('period_start').notNull(),
  periodKind: varchar('period_kind', { length: 10 }).notNull().default('monthly'),
  /** Value of items consumed before expiry that were within the warning window. */
  foodSavedMinor: integer('food_saved_minor').notNull().default(0),
  /** Value of items that expired and were discarded (the honest counter-number). */
  wasteLostMinor: integer('waste_lost_minor').notNull().default(0),
  mealsCooked: integer('meals_cooked').notNull().default(0),
  /** meals_cooked × per-meal ordering baseline (docs: shared constant). */
  orderingBaselineMinor: integer('ordering_baseline_minor').notNull().default(0),
  streakWeeks: integer('streak_weeks').notNull().default(0),
  breakdown: jsonb('breakdown'),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ uniq: unique('savings_snapshots_user_period_uniq').on(t.userId, t.periodStart, t.periodKind) }]);

// ── technique_stats · NF4 Cooking IQ (new_features.md) ──
// Per-user × per-recipe aggregates derived from session_events at session
// finalize. The AI insight pass (worker) reads this table and writes a
// `technique_insight` memory row — never mutates the stats themselves.
export const techniqueStats = pgTable('technique_stats', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  timesCooked: integer('times_cooked').notNull().default(0),
  totalSessions: integer('total_sessions').notNull().default(0),
  avgSessionSeconds: numeric('avg_session_seconds'),
  perTaskDurations: jsonb('per_task_durations'),
  substitutionCount: integer('substitution_count').notNull().default(0),
  visionOnPathRate: numeric('vision_on_path_rate'),
  avgRating: numeric('avg_rating'),
  lastCookedAt: timestamp('last_cooked_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ uniq: unique('technique_stats_user_recipe_uniq').on(t.userId, t.recipeId) }]);
