import { pgTable, uuid, integer, jsonb, date, numeric, timestamp, unique, text, varchar } from 'drizzle-orm/pg-core';
import { profiles } from './users';
import { workspaces } from './workspaces';
import { partnerSessions } from './partner';
import { recipes } from './recipes';

// ── B2B ops · B1 consistency mode + B2 dish costing (new_features.md) ──
// All rows are NUMERIC aggregates derived from session data. The E2E invariant
// holds: master recipe steps never live here — only per-session scores.

// Enterprise org grouping: an org (hotel group) owns outlets which ARE
// workspaces. A join table keeps the workspaces schema untouched.
export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const organizationMembers = pgTable('organization_members', {
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  role: varchar('role', { length: 12 }).notNull().default('admin'), // owner|admin|viewer
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: unique('organization_members_uniq').on(t.orgId, t.userId) }]);

export const organizationOutlets = pgTable('organization_outlets', {
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id).unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: unique('organization_outlets_uniq').on(t.orgId, t.workspaceId) }]);

// Per-session compliance score for a cook against a workspace master recipe.
// Computed at session finalize from session_events (vision on-path rate, task
// deviations, substitutions) — never from recipe plaintext.
export const sessionCompliance = pgTable('session_compliance', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => partnerSessions.id).unique(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  recipeId: uuid('recipe_id').references(() => recipes.id),
  cookUserId: uuid('cook_user_id').notNull().references(() => profiles.id),
  onPathRate: numeric('on_path_rate'),
  taskDeviations: jsonb('task_deviations'),
  durationDeltaSec: integer('duration_delta_sec'),
  substitutionCount: integer('substitution_count').notNull().default(0),
  score: numeric('score'),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
});

// Monthly dish-cost rollup per workspace × recipe (B2). Cost = what the
// sessions actually decremented from the pantry × item unit price; items
// without a price are excluded and counted in unpricedCount.
export const dishCostSnapshots = pgTable('dish_cost_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  periodStart: date('period_start').notNull(),
  costMinor: integer('cost_minor').notNull().default(0),
  servings: integer('servings').notNull().default(0),
  wasteMinor: integer('waste_minor').notNull().default(0),
  unpricedCount: integer('unpriced_count').notNull().default(0),
  sessionCount: integer('session_count').notNull().default(0),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ uniq: unique('dish_cost_snapshots_uniq').on(t.workspaceId, t.recipeId, t.periodStart) }]);
