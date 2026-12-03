-- FR-1.7: real full-text search over title + cuisine. Ingredient matches
-- continue through recipe_ingredients (ILIKE, capped) and are merged by the API.
ALTER TABLE "recipes" ADD COLUMN IF NOT EXISTS "search_tsv" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("cuisine", ''))
  ) STORED;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recipes_search_tsv_idx" ON "recipes" USING gin ("search_tsv");
