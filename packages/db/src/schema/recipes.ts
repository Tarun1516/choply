import { pgTable, uuid, text, boolean, jsonb, integer, timestamp, numeric, varchar } from 'drizzle-orm/pg-core';
import { profiles } from './users';

// bytea for vault ciphertext (binary) — values travel as hex/base64 strings.
const bytea = (name: string) => text(name);

// ── recipes · core entity (05-Data-Model §4) ──
export const recipes = pgTable('recipes', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').references(() => profiles.id),
  workspaceId: uuid('workspace_id'),
  createdBy: uuid('created_by').notNull(),
  sourceType: varchar('source_type', { length: 20 }).notNull().default('manual'),
  sourceUrl: text('source_url'),
  sourceAttribution: jsonb('source_attribution'),
  title: text('title'),
  // changes.md §8 — where the title came from: the source video's own title
  // ('video'), a model guess ('generated'), or a user edit ('user'). A user
  // edit is never overwritten on re-import.
  titleSource: varchar('title_source', { length: 12 }).notNull().default('generated'),
  titleCiphertext: bytea('title_ciphertext'),
  bodyCiphertext: bytea('body_ciphertext'),
  body: jsonb('body'),
  vaultEncrypted: boolean('vault_encrypted').notNull().default(false),
  servings: numeric('servings'),
  servingPrediction: jsonb('serving_prediction'),
  cuisine: text('cuisine'),
  course: text('course'),
  // Dietary taxonomy, populated by the extraction job (vegan/gluten-free…).
  dietTags: text('diet_tags').array(),
  // Free-form user tags ("weeknight", "batch-cook"). Added by 0022; before
  // that `recipeSchema.tags` was accepted and silently discarded.
  tags: text('tags').array(),
  prepMinutes: integer('prep_minutes'),
  cookMinutes: integer('cook_minutes'),
  thumbnailUrl: text('thumbnail_url'),
  language: text('language').notNull().default('en'),
  confidence: numeric('confidence'),
  lastCookedAt: timestamp('last_cooked_at', { withTimezone: true }),
  cookedCount: integer('cook_count').notNull().default(0),
  communityPostId: uuid('community_post_id'),
  // CONTEXT §Derived Recipe — single-hop session-fork lineage. Multi-hop
  // lineage resolves through citations[]; this column is session-fork-only.
  parentRecipeId: uuid('parent_recipe_id'),
  // CONTEXT §Community takedowns: flagged-content badge for recipes copied
  // from dangerous tombstoned posts. Blocks re-publication; never local use.
  flaggedContent: boolean('flagged_content').notNull().default(false),
  currentVersion: integer('current_version').notNull().default(1),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── recipe_ingredients ──
export const recipeIngredients = pgTable('recipe_ingredients', {
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  lineOrder: integer('line_order').notNull(),
  ingredientId: uuid('ingredient_id'),
  name: text('name'),
  quantity: numeric('quantity'),
  unit: text('unit'),
  groupHeader: text('group_header'),
  optional: boolean('optional').notNull().default(false),
  ciphertext: varchar('ciphertext', { length: 256 }),
}, (t) => [{ pk: { columns: [t.recipeId, t.lineOrder] } }]);

// ── recipe_steps ──
export const recipeSteps = pgTable('recipe_steps', {
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  stepOrder: integer('step_order').notNull(),
  text: text('text').notNull(),
  timerSeconds: integer('timer_seconds'),
  mediaUrl: text('media_url'),
  expectedState: text('expected_state'),
  referenceTimestampS: numeric('reference_timestamp_s'),
  ciphertext: varchar('ciphertext', { length: 256 }),
}, (t) => [{ pk: { columns: [t.recipeId, t.stepOrder] } }]);

// ── recipe_media ──
export const recipeMedia = pgTable('recipe_media', {
  id: uuid('id').primaryKey().defaultRandom(),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  kind: varchar('kind', { length: 10 }).notNull(),
  r2Key: text('r2_key').notNull(),
  position: integer('position').notNull().default(0),
  encrypted: boolean('encrypted').notNull().default(false),
});

// ── recipe_versions ──
export const recipeVersions = pgTable('recipe_versions', {
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  version: integer('version').notNull(),
  body: jsonb('body'),
  bodyCiphertext: text('body_ciphertext'),
  diffSummary: text('diff_summary'),
  diff: jsonb('diff'),
  createdBy: uuid('created_by'),
  agentRunId: uuid('agent_run_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.recipeId, t.version] } }]);

// ── collections · folders FR-1.7 ──
export const collections = pgTable('collections', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id'),
  workspaceId: uuid('workspace_id'),
  name: text('name').notNull(),
  coverUrl: text('cover_url'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const collectionRecipes = pgTable('collection_recipes', {
  collectionId: uuid('collection_id').notNull().references(() => collections.id),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  position: integer('position').notNull().default(0),
}, (t) => [{ pk: { columns: [t.collectionId, t.recipeId] } }]);