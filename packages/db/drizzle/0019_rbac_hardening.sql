-- 0019_rbac_hardening.sql
--
-- Two RBAC holes closed (P0-3 / P0-10):
--
-- 1. FORCE ROW LEVEL SECURITY on every table.
--    `enable row level security` is a no-op for the role that OWNS a table:
--    the API connects as a single role that owns these tables, so every policy
--    was being bypassed and the "RLS is the final enforcement layer"
--    guarantee (docs/10 §3.3) did not hold. `force` applies policies to the
--    owner too. Workers that legitimately need cross-user access already use a
--    dedicated non-owner role / the SECURITY DEFINER helpers.
--
-- 2. Seed built-in `workspace_roles` rows for workspaces that predate the
--    application-level seeding. `has_workspace_permission()` joins
--    workspace_members → workspace_roles on role_key; with no role rows the
--    join returns false and every RLS policy silently denies, which made
--    Member-role enforcement look "working" for the wrong reason.

-- ── 1. Force RLS everywhere ────────────────────────────────────────────────
do $$
declare t text;
begin
  for t in
    select tablename from pg_tables
    where schemaname = 'public' and rowsecurity = true
  loop
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

-- ── 2. Backfill built-in role bundles for existing workspaces ─────────────
-- Permission sets mirror BUILTIN_ROLE_PERMISSIONS in
-- apps/api/src/middleware/workspaceRole.ts and the docs/10 §3.2 matrix.

-- The backfill ends in `on conflict (workspace_id, key) do nothing`, which
-- requires a matching unique constraint. `workspace_roles` (schema 0000) has
-- neither a primary key nor a unique on (workspace_id, key), so the INSERT
-- failed with "there is no unique or exclusion constraint matching the ON
-- CONFLICT specification" and no built-in role bundle was ever seeded.
-- Uniqueness is also a correctness requirement in its own right: without it the
-- same role can be seeded twice and has_workspace_permission() would resolve an
-- ambiguous permission set.
create unique index if not exists workspace_roles_workspace_id_key_uidx
  on workspace_roles (workspace_id, key);

insert into workspace_roles (workspace_id, key, name, permissions, is_builtin)
select w.id, r.key, r.name, r.perms, true
from workspaces w
cross join (values
  ('owner',  'Owner',
   array['recipes.read','recipes.write','recipes.delete','pantry.read','pantry.write',
         'calendar.read','calendar.write','members.invite','members.approve','members.manage',
         'agents.run','agents.confirm','billing.manage','audit.read','team.manage']::text[]),
  ('admin',  'Admin',
   array['recipes.read','recipes.write','recipes.delete','pantry.read','pantry.write',
         'calendar.read','calendar.write','members.invite','members.approve','members.manage',
         'agents.run','agents.confirm','audit.read','team.manage']::text[]),
  ('editor', 'Editor',
   array['recipes.read','recipes.write','pantry.read','pantry.write',
         'calendar.read','calendar.write','agents.run','team.manage']::text[]),
  ('member', 'Member',
   array['recipes.read','pantry.read','calendar.read','agents.run']::text[])
) as r(key, name, perms)
where w.deleted_at is null
on conflict (workspace_id, key) do nothing;