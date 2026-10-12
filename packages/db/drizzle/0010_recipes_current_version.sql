-- 0010_recipes_current_version.sql — aligns the physical schema with the Drizzle
-- definition (packages/db/src/schema/recipes.ts declares `currentVersion` on the
-- recipes table, but no earlier migration created the column). Version snapshots
-- already live in recipe_versions; this column records the head version on the
-- parent row. NOT NULL with default 1; existing rows backfill automatically.
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS current_version integer NOT NULL DEFAULT 1;
