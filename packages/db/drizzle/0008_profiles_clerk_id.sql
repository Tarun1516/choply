-- 0008_profiles_clerk_id.sql — Clerk identity mapping (Neon cutover).
--
-- Clerk JWT `sub` values (`user_...`) are not UUIDs, while every owner/user
-- column in the schema is uuid. `profiles.clerk_id` maps a Clerk identity to
-- the internal `profiles.id` uuid. The API auth middleware JIT-provisions the
-- row on first authenticated request, then binds the internal uuid to
-- `app.user_id` so RLS (app_current_user_id(), see 0007) keeps working.
-- UNIQUE guarantees one profile per Clerk identity. Idempotent.
alter table profiles add column if not exists clerk_id text;
do $$
begin
  if not exists (select 1 from pg_indexes where indexname = 'profiles_clerk_id_unique') then
    create unique index profiles_clerk_id_unique on profiles (clerk_id);
  end if;
end $$;
