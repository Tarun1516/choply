-- 0007_neon_rls_session_var.sql — Neon cutover: per-request RLS identity.
--
-- (a) Neon has no `auth.uid()`. Supabase exposed the caller's UUID via
--     `auth.uid()` (backed by `request.jwt.claim.sub` from PostgREST). Neon is
--     stock Postgres: there is no `auth` schema and no JWT claim GUC, so every
--     policy referencing `auth.uid()` would fail with "schema auth does not
--     exist" on Neon. All RLS in packages/db/rls/*.sql now uses
--     `app_current_user_id()` instead.
--
-- (b) The API binds identity per request after Clerk JWT verify
--     (apps/api/src/db.ts bindRlsUser):
--       SELECT set_config('app.user_id', '<clerk sub>', false);
--     Service/worker paths use DATABASE_URL directly and never set the var.
--
-- (c) Fail-closed default: when `app.user_id` is unset, empty, or not a UUID,
--     the helper returns NULL — and `col = NULL` is never true, so every
--     owner/member policy denies. No anonymous row is ever exposed.
--
-- NOTE (Clerk IDs): Clerk `sub` values (`user_...`) are not UUIDs, while the
-- schema's owner/user columns are uuid. The API maps sub → profiles.id via
-- profiles.clerk_id (see 0008_profiles_clerk_id.sql, JIT-provisioned in the
-- auth middleware) and binds the internal uuid here. A raw non-UUID sub
-- bound directly would make this helper return NULL (deny), never error.

create or replace function app_current_user_id()
returns uuid
language plpgsql
stable
set search_path = public
as $$
begin
  return nullif(current_setting('app.user_id', true), '')::uuid;
exception
  when others then
    return null;
end;
$$;
