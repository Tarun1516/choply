-- 0011_recipe_children_write_policies.sql — recipe child tables had SELECT
-- policies only, so any user-scoped INSERT of ingredients/steps/versions failed
-- with SQLSTATE 42501 ("new row violates row-level security policy"). Writes
-- stay guarded through the parent recipes row (same predicate as the SELECT
-- policies), so users can only write children of recipes they can already read.
alter table recipe_ingredients enable row level security;
alter table recipe_steps enable row level security;
alter table recipe_media enable row level security;
alter table recipe_versions enable row level security;

create policy recipe_children_insert on recipe_ingredients for insert with check (
  exists (select 1 from recipes where recipes.id = recipe_ingredients.recipe_id and recipes.owner_id = app_current_user_id())
);
create policy recipe_children_insert_steps on recipe_steps for insert with check (
  exists (select 1 from recipes where recipes.id = recipe_steps.recipe_id and recipes.owner_id = app_current_user_id())
);
create policy recipe_children_insert_media on recipe_media for insert with check (
  exists (select 1 from recipes where recipes.id = recipe_media.recipe_id and recipes.owner_id = app_current_user_id())
);
create policy recipe_children_insert_versions on recipe_versions for insert with check (
  exists (select 1 from recipes where recipes.id = recipe_versions.recipe_id and recipes.owner_id = app_current_user_id())
);

create policy recipe_children_update on recipe_ingredients for update using (
  exists (select 1 from recipes where recipes.id = recipe_ingredients.recipe_id and recipes.owner_id = app_current_user_id())
);
create policy recipe_children_update_steps on recipe_steps for update using (
  exists (select 1 from recipes where recipes.id = recipe_steps.recipe_id and recipes.owner_id = app_current_user_id())
);
create policy recipe_children_update_media on recipe_media for update using (
  exists (select 1 from recipes where recipes.id = recipe_media.recipe_id and recipes.owner_id = app_current_user_id())
);
create policy recipe_children_update_versions on recipe_versions for update using (
  exists (select 1 from recipes where recipes.id = recipe_versions.recipe_id and recipes.owner_id = app_current_user_id())
);

create policy recipe_children_delete on recipe_ingredients for delete using (
  exists (select 1 from recipes where recipes.id = recipe_ingredients.recipe_id and recipes.owner_id = app_current_user_id())
);
create policy recipe_children_delete_steps on recipe_steps for delete using (
  exists (select 1 from recipes where recipes.id = recipe_steps.recipe_id and recipes.owner_id = app_current_user_id())
);
create policy recipe_children_delete_media on recipe_media for delete using (
  exists (select 1 from recipes where recipes.id = recipe_media.recipe_id and recipes.owner_id = app_current_user_id())
);
create policy recipe_children_delete_versions on recipe_versions for delete using (
  exists (select 1 from recipes where recipes.id = recipe_versions.recipe_id and recipes.owner_id = app_current_user_id())
);
