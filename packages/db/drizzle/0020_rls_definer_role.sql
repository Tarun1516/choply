-- 0020_rls_definer_role.sql
--
-- Fixes a latent outage introduced by 0019_rbac_hardening.sql.
--
-- 0019 applied `force row level security` to every table, because the API
-- connects as the role that OWNS them and `enable` alone is a no-op for the
-- owner. But three SECURITY DEFINER helpers were written on the opposite
-- assumption — that the owner bypasses RLS:
--
--   workspace_members_select  USING (is_workspace_member(workspace_id))
--   workspace_members_select  USING (has_workspace_permission(..., ...))
--   channels_select_public    USING (can_view_channel(id))
--   channel_members_select    USING (... can_view_channel(channel_id))
--
-- Each helper SELECTs the very table whose policy calls it. While the owner
-- bypassed RLS the subquery skipped its own policy and this was fine. Under
-- FORCE the owner is also subject to the policy, so:
--
--   select ... from workspace_members
--     -> workspace_members_select -> is_workspace_member()
--     -> select ... from workspace_members -> workspace_members_select -> ...
--
-- which Postgres terminates with `stack depth limit exceeded` (proved against
-- a live non-superuser owner in packages/db/__tests__/rlsForce.test.ts). Every
-- workspace member read, every permission check and every community feed read
-- would 500. It fails closed, so it is not a data leak — it is an outage.
--
-- The fix is the canonical Postgres pattern: the SECURITY DEFINER helpers must
-- be owned by a role with BYPASSRLS, so their inner queries are not
-- re-checked against the policies that call them. This also stops the helpers
-- from silently depending on "whoever owns the tables happens to bypass RLS",
-- which differs between Supabase, Neon and a plain self-hosted Postgres.
--
-- The helpers stay caller-bound via app_current_user_id(), so bypassing RLS
-- grants them no extra reach: they can only ever answer "what does the current
-- session user see", never "what does anyone see".

-- ── 1. Dedicated definer role ──────────────────────────────────────────────
-- NOLOGIN: nothing connects as this role; it exists purely to own functions.
-- BYPASSRLS: required, that is the entire point. CREATE ROLE needs an elevated
-- connection (CI applies migrations as the owner; Supabase/Neon allow it). If
-- it cannot be created we fail loudly rather than leave FORCE in place with
-- recursing helpers.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'choply_rls_definer') then
    create role choply_rls_definer nologin bypassrls;
  end if;
end $$;

grant usage on schema public to choply_rls_definer;
grant select on all tables in schema public to choply_rls_definer;

-- ── 2. Re-own the helpers that policies depend on ──────────────────────────
-- Each of these is referenced by a policy on a table it queries, so under
-- FORCE they must not be subject to that policy.
do $$
declare fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'is_workspace_member',
        'has_workspace_permission',
        'can_view_channel'
      )
  loop
    execute format('alter function %s owner to choply_rls_definer', fn.sig);
  end loop;
end $$;

-- ── 3. Re-apply FORCE (re-owning functions does not change it, but this
--       migration must be safe to run on a database that predates 0019) ─────
do $$
declare t text;
begin
  for t in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;