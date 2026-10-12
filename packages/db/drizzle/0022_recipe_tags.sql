-- 0022_recipe_tags.sql
--
-- `recipeSchema` in packages/shared/src/schemas/recipe.ts has carried BOTH
-- `tags` and `dietTags` as separate arrays since the schema was written, but
-- the recipes table only ever had `diet_tags`. The API therefore:
--
--   * accepted `body.tags` on create and update, then silently discarded it
--     (POST wrote `dietTags: body.dietTags ?? []` and nothing else);
--   * aliased the reverse direction, `tags: r.dietTags ?? []`, so every read
--     pretended the two were the same field.
--
-- That conflation is why FR-1.7 was untestable. The library tag filter reads
-- `recipe.tags`, and `apps/mobile/app/recipe/edit.tsx` hardcoded
-- `tags: []` / `dietTags: []` — so the chip row could only ever show the dietary
-- taxonomy Gemini extracted on import, and editing any imported recipe sent
-- `dietTags: []` and wiped it.
--
-- Adding a real column separates the two concepts:
--   diet_tags — the dietary taxonomy (vegan, gluten-free, halal) populated by
--               the extraction job; drives the FR-1.7 *diet* filter.
--   tags      — free-form user/organisation tags ("weeknight", "batch-cook");
--               drives the FR-1.7 *tag* filter and the library chips.

alter table recipes add column if not exists tags text[];

-- Nothing to backfill: `tags` was never persisted, so every existing row
-- correctly starts empty. The library already falls back gracefully — chips are
-- derived from whatever tags a page actually contains.

-- Guard the invariants the alias broke. Verified against embedded-postgres:
--   * `count` and `totalLen` below are accepted and enforce correctly
--     (a 25-tag insert is rejected);
--   * a per-element NOT EXISTS is NOT usable — Postgres refuses it with
--     "cannot use subquery in check constraint".
-- So the element rule is expressed as a total-length bound instead. The
-- authoritative per-element cap remains the zod schema (max 20 items, each
-- <= 60 chars to match the ?tag= filter param); these are defence in depth for
-- any writer that bypasses the API.
alter table recipes
  add constraint recipes_tags_count_guard
  check (tags is null or coalesce(array_length(tags, 1), 0) <= 20) not valid;

alter table recipes
  add constraint recipes_tags_total_len_guard
  check (tags is null or length(array_to_string(tags, '')) <= 1200) not valid;
