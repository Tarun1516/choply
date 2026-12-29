-- ── RLS: personal-scope policies (docs/05-Data-Model §0) ──
-- Applied via migration after drizzle generate. Every user table MUST have RLS.
-- self   = owner_id/user_id = app_current_user_id()
-- svc    = service role only (workers/webhooks) — never client-facing

-- profiles: name/avatar readable by workspace members; self updates
alter table profiles enable row level security;
create policy profiles_select_self on profiles for select using (id = app_current_user_id());
create policy profiles_update_self on profiles for update using (id = app_current_user_id());
create policy profiles_select_ws_members on profiles for select using (
  id in (select user_id from workspace_members wm
         join workspaces w on w.id = wm.workspace_id
         where wm.user_id = app_current_user_id())
);
-- Email is a credential-adjacent identifier (invite acceptance and account
-- deletion compare against it), not directory data. RLS is row-level and
-- cannot hide one column, so this is enforced with COLUMN PRIVILEGES:
--   * app_user (every ordinary request) has SELECT on every profiles column
--     EXCEPT email;
--   * app_user_privileged (SCIM, admin console, billing webhooks) has SELECT
--     on email too.
-- Both roles share the row policies above, so the privileged role reads no
-- extra ROWS, only the email column of rows it may already see. Direct access
-- with a member's ordinary session (a leaked DB credential, an injection) can
-- therefore never select email. See scripts/neon-app-role.ts for the grants.
revoke select on profiles from app_user;
-- Grant every profiles column except email, whatever the schema currently has:
-- naming a column that does not exist (an old DB, the abbreviated test
-- harness) would abort the whole RLS apply, and a hand-kept list silently
-- misses columns added later (vault_enabled_at, purge_at).
do $$
declare cols text;
begin
  select string_agg(quote_ident(attname), ', ' order by attnum) into cols
  from pg_attribute
  where attrelid = 'public.profiles'::regclass
    and attnum > 0 and not attisdropped
    and attname <> 'email';
  execute format('grant select (%s) on profiles to app_user', cols);
end $$;
-- Revoking SELECT also drops the table-wide grant, so re-grant the other
-- verbs explicitly (INSERT for JIT provisioning, UPDATE for the self policy).
grant insert, update, delete on profiles to app_user;
grant select on profiles to app_user_privileged;

alter table user_settings enable row level security;
create policy user_settings_select_self on user_settings for select using (user_id = app_current_user_id());
-- Missing INSERT policy. `PATCH /me/settings` upserts (`insert ... on conflict
-- do update`), so for a user whose settings row does not exist yet — every new
-- signup — the insert branch failed with
-- `new row violates row-level security policy for table "user_settings"`
-- (42501) and the route returned 500. That silently broke the whole settings
-- surface: UI language, units, dietary prefs, memory toggles, consent toggles,
-- dark mode. Found by a write-path E2E test against real RLS; the 380
-- route-contract tests all use DB doubles and could not see it.
create policy user_settings_insert_self on user_settings for insert with check (user_id = app_current_user_id());
create policy user_settings_update_self on user_settings for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());

alter table devices enable row level security;
create policy devices_select_self on devices for select using (user_id = app_current_user_id());
create policy devices_insert_self on devices for insert with check (user_id = app_current_user_id());
create policy devices_update_self on devices for update using (user_id = app_current_user_id());
create policy devices_delete_self on devices for delete using (user_id = app_current_user_id());

-- ─────────────────────────────────────────────────────────────────────────────
-- Missing INSERT policies — found by a write-path E2E test against real RLS.
--
-- Every table below had SELECT (+ often UPDATE) but no INSERT, while the API
-- inserts rows as the authenticated user. Any first write therefore failed with
-- `new row violates row-level security policy` (SQLSTATE 42501) and the route
-- returned 500. The 380 route-contract tests all mount routes against DB
-- doubles, so none of this was visible before running the real thing.
-- ─────────────────────────────────────────────────────────────────────────────

alter table notification_preferences enable row level security;
create policy notification_preferences_select_self on notification_preferences for select using (user_id = app_current_user_id());
create policy notification_preferences_insert_self on notification_preferences for insert with check (user_id = app_current_user_id());
create policy notification_preferences_update_self on notification_preferences for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());

alter table ingredients enable row level security;
create policy ingredients_select_all on ingredients for select to authenticated using (true);

alter table ingredient_names enable row level security;
create policy ingredient_names_select_canonical on ingredient_names for select using (is_user_defined = false or owner_id = app_current_user_id());
create policy ingredient_names_insert_self on ingredient_names for insert with check (owner_id = app_current_user_id());
create policy ingredient_names_update_self on ingredient_names for update using (owner_id = app_current_user_id());
create policy ingredient_names_delete_self on ingredient_names for delete using (owner_id = app_current_user_id());

-- recipes: personal (owner) + workspace members; editor+ write
alter table recipes enable row level security;
create policy recipes_select on recipes for select using (
  (owner_id = app_current_user_id() and owner_id is not null)
  or exists (select 1 from workspace_members wm where wm.workspace_id = recipes.workspace_id and wm.user_id = app_current_user_id())
);
create policy recipes_insert on recipes for insert with check (
  (owner_id = app_current_user_id() and owner_id is not null and workspace_id is null)
  or exists (select 1 from workspace_members wm
             join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
             where wm.workspace_id = recipes.workspace_id and wm.user_id = app_current_user_id()
               and 'recipes.write' = any(r.permissions))
);
create policy recipes_update on recipes for update using (
  (owner_id = app_current_user_id())
  or exists (select 1 from workspace_members wm
             join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
             where wm.workspace_id = recipes.workspace_id and wm.user_id = app_current_user_id()
               and 'recipes.write' = any(r.permissions))
);
create policy recipes_delete on recipes for delete using (
  (owner_id = app_current_user_id())
  or exists (select 1 from workspace_members wm
             join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
             where wm.workspace_id = recipes.workspace_id and wm.user_id = app_current_user_id()
               and 'recipes.delete' = any(r.permissions))
);

-- child tables follow parent (RLS on parent is the guard; keep simple owner scoping)
alter table recipe_ingredients enable row level security;
alter table recipe_steps enable row level security;
alter table recipe_media enable row level security;
alter table recipe_versions enable row level security;

create policy recipe_children_select on recipe_ingredients for select using (
  exists (select 1 from recipes where recipes.id = recipe_ingredients.recipe_id and
    (recipes.owner_id = app_current_user_id() or recipes.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy recipe_children_select_steps on recipe_steps for select using (
  exists (select 1 from recipes where recipes.id = recipe_steps.recipe_id and
    (recipes.owner_id = app_current_user_id() or recipes.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy recipe_children_select_media on recipe_media for select using (
  exists (select 1 from recipes where recipes.id = recipe_media.recipe_id and
    (recipes.owner_id = app_current_user_id() or recipes.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy recipe_children_select_versions on recipe_versions for select using (
  exists (select 1 from recipes where recipes.id = recipe_versions.recipe_id and
    (recipes.owner_id = app_current_user_id() or recipes.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);

alter table collections enable row level security;
create policy collections_select on collections for select using (owner_id = app_current_user_id());
create policy collections_insert on collections for insert with check (owner_id = app_current_user_id());
create policy collections_update on collections for update using (owner_id = app_current_user_id());
create policy collections_delete on collections for delete using (owner_id = app_current_user_id());

alter table collection_recipes enable row level security;
create policy collection_recipes_select on collection_recipes for select using (
  exists (select 1 from collections where collections.id = collection_recipes.collection_id and collections.owner_id = app_current_user_id())
);
create policy collection_recipes_insert on collection_recipes for insert with check (
  exists (select 1 from collections where collections.id = collection_recipes.collection_id and collections.owner_id = app_current_user_id())
);
create policy collection_recipes_delete on collection_recipes for delete using (
  exists (select 1 from collections where collections.id = collection_recipes.collection_id and collections.owner_id = app_current_user_id())
);

-- imports: owner reads, svc writes pipeline updates
alter table imports enable row level security;
create policy imports_select on imports for select using (owner_id = app_current_user_id());
create policy imports_insert on imports for insert with check (owner_id = app_current_user_id());
create policy imports_delete on imports for delete using (owner_id = app_current_user_id());
-- UPDATE policies (0034): without one, FORCE RLS silently zeroes every
-- user-scoped .update() — found by live E2E on share-link revoke.
drop policy if exists imports_update on imports;
create policy imports_update on imports for update using (owner_id = app_current_user_id());

alter table import_jobs enable row level security;
create policy import_jobs_select on import_jobs for select using (
  exists (select 1 from imports where imports.id = import_jobs.import_id and imports.owner_id = app_current_user_id())
);

alter table voice_notes enable row level security;
create policy voice_notes_select on voice_notes for select using (owner_id = app_current_user_id());
create policy voice_notes_insert on voice_notes for insert with check (owner_id = app_current_user_id());
create policy voice_notes_delete on voice_notes for delete using (owner_id = app_current_user_id());

-- ai chats
alter table ai_chats enable row level security;
create policy ai_chats_select on ai_chats for select using (owner_id = app_current_user_id());
create policy ai_chats_insert on ai_chats for insert with check (owner_id = app_current_user_id());
create policy ai_chats_update on ai_chats for update using (owner_id = app_current_user_id());
create policy ai_chats_delete on ai_chats for delete using (owner_id = app_current_user_id());

alter table ai_chat_messages enable row level security;
create policy ai_chat_messages_select on ai_chat_messages for select using (
  exists (select 1 from ai_chats where ai_chats.id = ai_chat_messages.chat_id and ai_chats.owner_id = app_current_user_id())
);
-- 0038: without a write policy every message insert died on FORCE RLS (42501)
-- and the Discovery chat could not store the turn it was asked to answer.
-- `drop policy if exists` first: the migration that installs them also runs
-- before this file, and a plain create aborted the whole batch — which took
-- every policy AFTER this line down with it.
drop policy if exists ai_chat_messages_insert on ai_chat_messages;
create policy ai_chat_messages_insert on ai_chat_messages for insert with check (
  exists (select 1 from ai_chats where ai_chats.id = ai_chat_messages.chat_id and ai_chats.owner_id = app_current_user_id())
);
drop policy if exists ai_chat_messages_update on ai_chat_messages;
create policy ai_chat_messages_update on ai_chat_messages for update using (
  exists (select 1 from ai_chats where ai_chats.id = ai_chat_messages.chat_id and ai_chats.owner_id = app_current_user_id())
);
drop policy if exists ai_chat_messages_delete on ai_chat_messages;
create policy ai_chat_messages_delete on ai_chat_messages for delete using (
  exists (select 1 from ai_chats where ai_chats.id = ai_chat_messages.chat_id and ai_chats.owner_id = app_current_user_id())
);

alter table ai_proposals enable row level security;
create policy ai_proposals_select on ai_proposals for select using (
  exists (select 1 from ai_chats where ai_chats.id = ai_proposals.chat_id and ai_chats.owner_id = app_current_user_id())
);
create policy ai_proposals_insert on ai_proposals for insert with check (
  exists (select 1 from ai_chats where ai_chats.id = ai_proposals.chat_id and ai_chats.owner_id = app_current_user_id())
);
create policy ai_proposals_update on ai_proposals for update using (
  exists (select 1 from ai_chats where ai_chats.id = ai_proposals.chat_id and ai_chats.owner_id = app_current_user_id())
);

-- pantry
alter table pantry_items enable row level security;
create policy pantry_items_select on pantry_items for select using (
  (owner_id = app_current_user_id() and owner_id is not null)
  or exists (select 1 from workspace_members wm where wm.workspace_id = pantry_items.workspace_id and wm.user_id = app_current_user_id())
);
create policy pantry_items_insert on pantry_items for insert with check (
  (owner_id = app_current_user_id() and owner_id is not null and workspace_id is null)
  -- Workspace adds require pantry.write (editor+), same as update/delete.
  or exists (select 1 from workspace_members wm
             join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
             where wm.workspace_id = pantry_items.workspace_id and wm.user_id = app_current_user_id()
               and 'pantry.write' = any(r.permissions))
);
create policy pantry_items_update on pantry_items for update using (
  (owner_id = app_current_user_id())
  -- Workspace writes require pantry.write (editor+), the same rule the API
  -- enforces; plain members are read-only (FR-8.6).
  or exists (select 1 from workspace_members wm
             join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
             where wm.workspace_id = pantry_items.workspace_id and wm.user_id = app_current_user_id()
               and 'pantry.write' = any(r.permissions))
);
create policy pantry_items_delete on pantry_items for delete using (
  (owner_id = app_current_user_id())
  or exists (select 1 from workspace_members wm
             join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
             where wm.workspace_id = pantry_items.workspace_id and wm.user_id = app_current_user_id()
               and 'pantry.write' = any(r.permissions))
);

alter table pantry_transactions enable row level security;
create policy pantry_transactions_insert on pantry_transactions for insert with check (
  exists (select 1 from pantry_items where pantry_items.id = pantry_transactions.pantry_item_id and
    (pantry_items.owner_id = app_current_user_id() or pantry_items.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy pantry_transactions_select on pantry_transactions for select using (
  exists (select 1 from pantry_items where pantry_items.id = pantry_transactions.pantry_item_id and
    (pantry_items.owner_id = app_current_user_id() or pantry_items.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);

-- ── INSERT policies for tables the API writes on the caller's behalf ──────────
-- Same class of gap as user_settings / calendar_reminders / inbox_items:
-- SELECT-only policies on tables the authenticated API inserts into. Found by a
-- write-path E2E test against real RLS; the route-contract tests use DB doubles
-- and cannot see it. Every policy below derives ownership from the parent row
-- the caller already owns, so a caller can never write into someone else's
-- session, pantry, cart or ledger.

-- calendar
alter table calendar_entries enable row level security;
create policy calendar_entries_select on calendar_entries for select using (
  (owner_id = app_current_user_id() and owner_id is not null)
  or exists (select 1 from workspace_members wm where wm.workspace_id = calendar_entries.workspace_id and wm.user_id = app_current_user_id())
);
create policy calendar_entries_insert on calendar_entries for insert with check (
  (owner_id = app_current_user_id() and owner_id is not null and workspace_id is null)
  or exists (select 1 from workspace_members wm where wm.workspace_id = calendar_entries.workspace_id and wm.user_id = app_current_user_id())
);
create policy calendar_entries_update on calendar_entries for update using (
  (owner_id = app_current_user_id())
  or exists (select 1 from workspace_members wm where wm.workspace_id = calendar_entries.workspace_id and wm.user_id = app_current_user_id())
);
create policy calendar_entries_delete on calendar_entries for delete using (
  (owner_id = app_current_user_id())
  or exists (select 1 from workspace_members wm where wm.workspace_id = calendar_entries.workspace_id and wm.user_id = app_current_user_id())
);

alter table calendar_reminders enable row level security;
create policy calendar_reminders_select on calendar_reminders for select using (
  exists (select 1 from calendar_entries where calendar_entries.id = calendar_reminders.entry_id and
    (calendar_entries.owner_id = app_current_user_id() or calendar_entries.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
-- Reminders are written only through their parent entry. There was no INSERT
-- policy here at all, so `POST /calendar/entries` — which seeds the default
-- morning-of + 1h-before reminders — failed with
-- `new row violates row-level security policy for table "calendar_reminders"`
-- (SQLSTATE 42501) and returned 500. FR-5.2 reminders were therefore
-- completely broken in production while every route-contract test still passed,
-- because those tests run against a DB double rather than a real RLS-enforced
-- Postgres. Ownership is derived from the parent entry so a reminder can never
-- be created against somebody else's meal.
create policy calendar_reminders_insert on calendar_reminders for insert with check (
  exists (select 1 from calendar_entries where calendar_entries.id = calendar_reminders.entry_id and
    (calendar_entries.owner_id = app_current_user_id() or calendar_entries.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy calendar_reminders_update on calendar_reminders for update using (
  exists (select 1 from calendar_entries where calendar_entries.id = calendar_reminders.entry_id and
    (calendar_entries.owner_id = app_current_user_id() or calendar_entries.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
) with check (
  exists (select 1 from calendar_entries where calendar_entries.id = calendar_reminders.entry_id and
    (calendar_entries.owner_id = app_current_user_id() or calendar_entries.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy calendar_reminders_delete on calendar_reminders for delete using (
  exists (select 1 from calendar_entries where calendar_entries.id = calendar_reminders.entry_id and
    (calendar_entries.owner_id = app_current_user_id() or calendar_entries.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);

-- partner sessions + tasks + timers + events
alter table partner_sessions enable row level security;
create policy partner_sessions_select on partner_sessions for select using (
  owner_id = app_current_user_id()
  or exists (select 1 from workspace_members wm where wm.workspace_id = partner_sessions.workspace_id and wm.user_id = app_current_user_id())
);
create policy partner_sessions_insert on partner_sessions for insert with check (owner_id = app_current_user_id());
create policy partner_sessions_update on partner_sessions for update using (owner_id = app_current_user_id());

alter table session_tasks enable row level security;
create policy session_tasks_select on session_tasks for select using (
  exists (select 1 from partner_sessions where partner_sessions.id = session_tasks.session_id and partner_sessions.owner_id = app_current_user_id())
);
create policy session_tasks_insert on session_tasks for insert with check (
  exists (select 1 from partner_sessions where partner_sessions.id = session_tasks.session_id and partner_sessions.owner_id = app_current_user_id())
);
create policy session_tasks_update on session_tasks for update using (
  exists (select 1 from partner_sessions where partner_sessions.id = session_tasks.session_id and partner_sessions.owner_id = app_current_user_id())
);

alter table session_timers enable row level security;
create policy session_timers_insert on session_timers for insert with check (
  exists (select 1 from partner_sessions where partner_sessions.id = session_timers.session_id and partner_sessions.owner_id = app_current_user_id())
);
create policy session_timers_update on session_timers for update using (
  exists (select 1 from partner_sessions where partner_sessions.id = session_timers.session_id and partner_sessions.owner_id = app_current_user_id())
);
create policy session_timers_delete on session_timers for delete using (
  exists (select 1 from partner_sessions where partner_sessions.id = session_timers.session_id and partner_sessions.owner_id = app_current_user_id())
);
create policy session_timers_select on session_timers for select using (
  exists (select 1 from partner_sessions where partner_sessions.id = session_timers.session_id and partner_sessions.owner_id = app_current_user_id())
);

alter table session_events enable row level security;
create policy session_events_insert on session_events for insert with check (
  exists (select 1 from partner_sessions where partner_sessions.id = session_events.session_id and partner_sessions.owner_id = app_current_user_id())
);
create policy session_events_select on session_events for select using (
  exists (select 1 from partner_sessions where partner_sessions.id = session_events.session_id and partner_sessions.owner_id = app_current_user_id())
);

-- agent runs
alter table agent_runs enable row level security;
create policy agent_runs_select on agent_runs for select using (
  owner_id = app_current_user_id()
  or exists (select 1 from workspace_members wm where wm.workspace_id = agent_runs.workspace_id and wm.user_id = app_current_user_id())
);
create policy agent_runs_insert on agent_runs for insert with check (owner_id = app_current_user_id());

alter table linked_accounts enable row level security;
create policy linked_accounts_select on linked_accounts for select using (owner_id = app_current_user_id());
create policy linked_accounts_insert on linked_accounts for insert with check (owner_id = app_current_user_id());
create policy linked_accounts_update on linked_accounts for update using (owner_id = app_current_user_id());
create policy linked_accounts_delete on linked_accounts for delete using (owner_id = app_current_user_id());

-- Consent-gated provider connections (0037). The consent rows are the legal
-- audit trail of what the user agreed to, so there is deliberately NO delete
-- policy on provider_consents: a granted/denied decision stays recorded after
-- the connection is revoked. Decisions arrive as an UPDATE (granted/decided_at),
-- so that policy is required for the flow to work at all under FORCE RLS.
alter table provider_connections enable row level security;
create policy provider_connections_select on provider_connections for select using (owner_id = app_current_user_id());
create policy provider_connections_insert on provider_connections for insert with check (owner_id = app_current_user_id());
create policy provider_connections_update on provider_connections for update using (owner_id = app_current_user_id());
create policy provider_connections_delete on provider_connections for delete using (owner_id = app_current_user_id());

alter table provider_consents enable row level security;
create policy provider_consents_select on provider_consents for select using (owner_id = app_current_user_id());
create policy provider_consents_insert on provider_consents for insert with check (owner_id = app_current_user_id());
create policy provider_consents_update on provider_consents for update using (owner_id = app_current_user_id());

alter table provider_syncs enable row level security;
create policy provider_syncs_select on provider_syncs for select using (owner_id = app_current_user_id());
create policy provider_syncs_insert on provider_syncs for insert with check (owner_id = app_current_user_id());
create policy provider_syncs_update on provider_syncs for update using (owner_id = app_current_user_id());

alter table shopping_carts enable row level security;
create policy shopping_carts_insert on shopping_carts for insert with check (
  (owner_id = app_current_user_id() and owner_id is not null)
  or exists (select 1 from workspace_members wm where wm.workspace_id = shopping_carts.workspace_id and wm.user_id = app_current_user_id())
);
create policy shopping_carts_update on shopping_carts for update using (
  (owner_id = app_current_user_id())
  or exists (select 1 from workspace_members wm where wm.workspace_id = shopping_carts.workspace_id and wm.user_id = app_current_user_id())
);
create policy shopping_carts_delete on shopping_carts for delete using (
  (owner_id = app_current_user_id())
  or exists (select 1 from workspace_members wm where wm.workspace_id = shopping_carts.workspace_id and wm.user_id = app_current_user_id())
);
create policy shopping_carts_select on shopping_carts for select using (
  (owner_id = app_current_user_id() and owner_id is not null)
  or exists (select 1 from workspace_members wm where wm.workspace_id = shopping_carts.workspace_id and wm.user_id = app_current_user_id())
);

alter table shopping_cart_items enable row level security;
create policy shopping_cart_items_insert on shopping_cart_items for insert with check (
  exists (select 1 from shopping_carts where shopping_carts.id = shopping_cart_items.cart_id and
    (shopping_carts.owner_id = app_current_user_id() or shopping_carts.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy shopping_cart_items_update on shopping_cart_items for update using (
  exists (select 1 from shopping_carts where shopping_carts.id = shopping_cart_items.cart_id and
    (shopping_carts.owner_id = app_current_user_id() or shopping_carts.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy shopping_cart_items_delete on shopping_cart_items for delete using (
  exists (select 1 from shopping_carts where shopping_carts.id = shopping_cart_items.cart_id and
    (shopping_carts.owner_id = app_current_user_id() or shopping_carts.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy shopping_cart_items_select on shopping_cart_items for select using (
  exists (select 1 from shopping_carts where shopping_carts.id = shopping_cart_items.cart_id and
    (shopping_carts.owner_id = app_current_user_id() or shopping_carts.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);

alter table autobuy_settings enable row level security;
create policy autobuy_settings_select on autobuy_settings for select using (user_id = app_current_user_id());
create policy autobuy_settings_insert on autobuy_settings for insert with check (user_id = app_current_user_id());
create policy autobuy_settings_update on autobuy_settings for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());

-- memory
alter table memories enable row level security;
create policy memories_select on memories for select using (owner_id = app_current_user_id());
create policy memories_insert on memories for insert with check (owner_id = app_current_user_id());
create policy memories_update on memories for update using (owner_id = app_current_user_id()) with check (owner_id = app_current_user_id());
create policy memories_delete on memories for delete using (owner_id = app_current_user_id());

-- inbox
alter table inbox_items enable row level security;
create policy inbox_items_select on inbox_items for select using (user_id = app_current_user_id());
create policy inbox_items_insert on inbox_items for insert with check (user_id = app_current_user_id());
create policy inbox_items_update on inbox_items for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());

-- community
--
-- FR-12.2: a private channel's posts must never leak to non-members. The
-- community tables previously used `using (true)` for select, which made every
-- private channel world-readable to any authenticated caller. Visibility is
-- resolved through one SECURITY DEFINER helper so posts/comments/likes all
-- share exactly the same rule as `channels_select_public`.
-- First of two definitions in this file (the later one is authoritative and
-- carries the ban and paid checks); kept in sync here so the two never
-- disagree. See the note on the second definition.
create or replace function can_view_channel(ch_id uuid)
returns boolean language sql stable security definer set search_path = public as
$$ select (
  exists (
    select 1 from channels c
    where c.id = ch_id
      and c.deleted_at is null
      and (c.visibility = 'public' or c.owner_id = app_current_user_id())
  )
  or exists (
    select 1 from channel_members m
    join channels c on c.id = m.channel_id
    where m.channel_id = ch_id
      and m.user_id = app_current_user_id()
      and m.role <> 'pending'
      and (
        not c.paid
        or m.role in ('owner', 'moderator')
        or exists (
          select 1 from channel_subscriptions cs
          where cs.channel_id = ch_id
            and cs.subscriber_id = app_current_user_id()
            and cs.status in ('active', 'trialing')
            and cs.current_period_end > now()
        )
      )
  )
)
and not exists (
  select 1 from channel_bans b
  where b.channel_id = ch_id and b.user_id = app_current_user_id()
) $$;

alter table channels enable row level security;
create policy channels_select_public on channels for select using (visibility = 'public' or owner_id = app_current_user_id() or can_view_channel(id));
create policy channels_insert on channels for insert with check (owner_id = app_current_user_id());
create policy channels_update on channels for update using (owner_id = app_current_user_id());
create policy channels_delete on channels for delete using (owner_id = app_current_user_id());

alter table channel_members enable row level security;
create policy channel_members_select on channel_members for select using (user_id = app_current_user_id() or can_view_channel(channel_id));
alter table posts enable row level security;
create policy posts_select on posts for select using (can_view_channel(channel_id));
create policy posts_insert on posts for insert with check (author_id = app_current_user_id() and can_view_channel(channel_id));
create policy posts_update on posts for update using (author_id = app_current_user_id());
create policy posts_delete on posts for delete using (author_id = app_current_user_id());

alter table comments enable row level security;
create policy comments_select on comments for select using (
  exists (select 1 from posts p where p.id = comments.post_id and can_view_channel(p.channel_id))
);
create policy comments_insert on comments for insert with check (
  author_id = app_current_user_id()
  and exists (select 1 from posts p where p.id = comments.post_id and can_view_channel(p.channel_id))
);
create policy comments_delete on comments for delete using (author_id = app_current_user_id());

alter table likes enable row level security;
create policy likes_select on likes for select using (
  exists (select 1 from posts p where p.id = likes.post_id and can_view_channel(p.channel_id))
);
create policy likes_insert on likes for insert with check (
  user_id = app_current_user_id()
  and exists (select 1 from posts p where p.id = likes.post_id and can_view_channel(p.channel_id))
);
create policy likes_delete on likes for delete using (user_id = app_current_user_id());

-- Reactions are part of the encrypted conversation: readable exactly when the
-- post is, writable only for yourself, removable only by yourself.
-- Guarded: the table ships in migration 0043. An older database that has not
-- run it yet must not fail the whole policy file (the migration adds these).
do $message_reactions_rls$
begin
  if to_regclass('public.message_reactions') is null then
    raise notice 'message_reactions table not present yet — skipping reaction RLS';
    return;
  end if;
  alter table message_reactions enable row level security;
  drop policy if exists message_reactions_select on message_reactions;
  create policy message_reactions_select on message_reactions for select using (
    exists (select 1 from posts p where p.id = message_reactions.post_id and can_view_channel(p.channel_id))
  );
  drop policy if exists message_reactions_insert on message_reactions;
  create policy message_reactions_insert on message_reactions for insert with check (
    user_id = app_current_user_id()
    and exists (select 1 from posts p where p.id = message_reactions.post_id and can_view_channel(p.channel_id))
  );
  drop policy if exists message_reactions_delete on message_reactions;
  create policy message_reactions_delete on message_reactions for delete using (user_id = app_current_user_id());
end
$message_reactions_rls$;

-- Encrypted attachments (0044). Same shape as reactions: part of the message,
-- so readable exactly when its post is, insertable only by the post's author.
do $message_attachments_rls$
begin
  if to_regclass('public.message_attachments') is null then
    raise notice 'message_attachments table not present yet — skipping attachment RLS';
    return;
  end if;
  alter table message_attachments enable row level security;
  drop policy if exists message_attachments_select on message_attachments;
  create policy message_attachments_select on message_attachments for select using (
    exists (select 1 from posts p where p.id = message_attachments.post_id and can_view_channel(p.channel_id))
  );
  drop policy if exists message_attachments_insert on message_attachments;
  create policy message_attachments_insert on message_attachments for insert with check (
    exists (
      select 1 from posts p
      where p.id = message_attachments.post_id
        and p.author_id = app_current_user_id()
        and can_view_channel(p.channel_id)
    )
  );
  drop policy if exists message_attachments_delete on message_attachments;
  create policy message_attachments_delete on message_attachments for delete using (
    exists (select 1 from posts p where p.id = message_attachments.post_id and p.author_id = app_current_user_id())
  );
end
$message_attachments_rls$;

-- Per-person read state (0044): only you can see or write yours.
do $channel_read_state_rls$
begin
  if to_regclass('public.channel_read_state') is null then
    raise notice 'channel_read_state table not present yet — skipping read-state RLS';
    return;
  end if;
  alter table channel_read_state enable row level security;
  drop policy if exists channel_read_state_select on channel_read_state;
  create policy channel_read_state_select on channel_read_state for select using (user_id = app_current_user_id());
  drop policy if exists channel_read_state_insert on channel_read_state;
  create policy channel_read_state_insert on channel_read_state for insert with check (
    user_id = app_current_user_id() and can_view_channel(channel_id)
  );
  drop policy if exists channel_read_state_update on channel_read_state;
  create policy channel_read_state_update on channel_read_state for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());
end
$channel_read_state_rls$;


-- sharing & vault
alter table user_public_keys enable row level security;
create policy user_public_keys_select on user_public_keys for select using (true);
create policy user_public_keys_upsert on user_public_keys for insert with check (user_id = app_current_user_id());
create policy user_public_keys_update on user_public_keys for update using (user_id = app_current_user_id());

alter table user_key_backups enable row level security;
create policy user_key_backups_select on user_key_backups for select using (user_id = app_current_user_id());
create policy user_key_backups_upsert on user_key_backups for insert with check (user_id = app_current_user_id());
create policy user_key_backups_update on user_key_backups for update using (user_id = app_current_user_id());

alter table recipe_key_envelopes enable row level security;
create policy recipe_key_envelopes_select on recipe_key_envelopes for select using (
  principal_type = 'user' and principal_id = app_current_user_id()
  or principal_type = 'workspace' and principal_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())
);

-- recipe_vault_archives: sealed snapshot per vault-encrypted personal recipe.
-- Owner-only; the archive key envelope in recipe_key_envelopes backs decryption.
alter table recipe_vault_archives enable row level security;
create policy recipe_vault_archives_select on recipe_vault_archives for select using (
  exists (select 1 from recipes r where r.id = recipe_vault_archives.recipe_id and r.owner_id = app_current_user_id())
);
create policy recipe_vault_archives_insert on recipe_vault_archives for insert with check (
  exists (select 1 from recipes r where r.id = recipe_vault_archives.recipe_id and r.owner_id = app_current_user_id())
);

alter table share_links enable row level security;
create policy share_links_select on share_links for select using (created_by = app_current_user_id());
create policy share_links_insert on share_links for insert with check (created_by = app_current_user_id());
create policy share_links_delete on share_links for delete using (created_by = app_current_user_id());
drop policy if exists share_links_update on share_links;
create policy share_links_update on share_links for update using (created_by = app_current_user_id());

alter table cook_together_sessions enable row level security;
create policy cook_together_sessions_select on cook_together_sessions for select using (host_user_id = app_current_user_id());
create policy cook_together_sessions_insert on cook_together_sessions for insert with check (host_user_id = app_current_user_id());

-- B12.1: user_blocks — personal-level "never show content from this user" list
-- NOTE: drizzle/0004_user_blocks.sql defines the same three policies for
-- fresh deploys; DROP first so both application orders are idempotent.
alter table user_blocks enable row level security;
drop policy if exists user_blocks_self_select on user_blocks;
create policy user_blocks_self_select on user_blocks for select using (blocker_id = app_current_user_id());
drop policy if exists user_blocks_self_insert on user_blocks;
create policy user_blocks_self_insert on user_blocks for insert with check (blocker_id = app_current_user_id());
drop policy if exists user_blocks_self_delete on user_blocks;
create policy user_blocks_self_delete on user_blocks for delete using (blocker_id = app_current_user_id());

-- ─────────────────────────────────────────────────────────────────────────────
-- §9.8 — new_features.md (NF2/NF3/NF4/NF5-votes/NF6 personal scope)
-- ─────────────────────────────────────────────────────────────────────────────

-- NF3 savings receipt: owner-scoped monthly rollups (the sweep computes via
-- the service role; POST /savings/refresh inserts as the caller).
alter table savings_snapshots enable row level security;
create policy savings_snapshots_select on savings_snapshots for select using (user_id = app_current_user_id());
create policy savings_snapshots_insert on savings_snapshots for insert with check (user_id = app_current_user_id());
create policy savings_snapshots_update on savings_snapshots for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());
create policy savings_snapshots_delete on savings_snapshots for delete using (user_id = app_current_user_id());

-- NF4 technique stats: owner-scoped aggregates; AI insights ride memories.
alter table technique_stats enable row level security;
create policy technique_stats_select on technique_stats for select using (user_id = app_current_user_id());
create policy technique_stats_insert on technique_stats for insert with check (user_id = app_current_user_id());
create policy technique_stats_update on technique_stats for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());
create policy technique_stats_delete on technique_stats for delete using (user_id = app_current_user_id());

-- NF7 dietary profiles: household enforcement context, owner CRUD.
alter table dietary_profiles enable row level security;
create policy dietary_profiles_select on dietary_profiles for select using (user_id = app_current_user_id());
create policy dietary_profiles_insert on dietary_profiles for insert with check (user_id = app_current_user_id());
create policy dietary_profiles_update on dietary_profiles for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());
create policy dietary_profiles_delete on dietary_profiles for delete using (user_id = app_current_user_id());

-- NF2 heirloom recordings: owner-only (audio key + transcript are personal).
alter table heirloom_recordings enable row level security;
create policy heirloom_recordings_select on heirloom_recordings for select using (user_id = app_current_user_id());
create policy heirloom_recordings_insert on heirloom_recordings for insert with check (user_id = app_current_user_id());
create policy heirloom_recordings_update on heirloom_recordings for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());
create policy heirloom_recordings_delete on heirloom_recordings for delete using (user_id = app_current_user_id());

-- NF6 creator: self application + own purchase ledger + own earnings.
alter table creator_profiles enable row level security;
create policy creator_profiles_select_self on creator_profiles for select using (user_id = app_current_user_id());
create policy creator_profiles_insert_self on creator_profiles for insert with check (user_id = app_current_user_id());
create policy creator_profiles_update_self on creator_profiles for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());

alter table creator_purchases enable row level security;
create policy creator_purchases_select_self on creator_purchases for select using (buyer_id = app_current_user_id());
create policy creator_purchases_insert_self on creator_purchases for insert with check (buyer_id = app_current_user_id());
create policy creator_purchases_update_self on creator_purchases for update using (buyer_id = app_current_user_id()) with check (buyer_id = app_current_user_id());

alter table creator_earnings enable row level security;
create policy creator_earnings_select_self on creator_earnings for select using (
  exists (select 1 from creator_profiles cp where cp.id = creator_earnings.creator_id and cp.user_id = app_current_user_id())
);

-- NF5 votes: one per user; the graph rows themselves are community-scoped
-- (see public.sql).
alter table substitution_votes enable row level security;
create policy substitution_votes_select on substitution_votes for select using (user_id = app_current_user_id());
create policy substitution_votes_insert_self on substitution_votes for insert with check (user_id = app_current_user_id());
create policy substitution_votes_delete_self on substitution_votes for delete using (user_id = app_current_user_id());

-- ── Community hardening (security audit) ────────────────────────────────────
-- A self-service `pending` join request must not unlock a private channel,
-- and a banned user must not retain read/post access until they are removed
-- from channel_members. can_view_channel is the single visibility helper for
-- channels/posts/comments/likes, so both checks belong here.
create or replace function is_channel_moderator(ch_id uuid)
returns boolean language sql stable security definer set search_path = public as
$$ select exists (
  select 1 from channel_members m
  where m.channel_id = ch_id
    and m.user_id = app_current_user_id()
    and m.role in ('owner','moderator')
) $$;

-- The paid gate belongs HERE, not only in migration 0048: this file is applied
-- after the drizzle journal on every deploy, so a definition without it would
-- overwrite the migration's on the next deploy and a lapsed subscriber would
-- keep reading a paid channel's ciphertext and sealed keys. Keep the two in
-- sync (0048_creator_subscriptions_hardening.sql).
create or replace function can_view_channel(ch_id uuid)
returns boolean language sql stable security definer set search_path = public as
$$ select (
  exists (
    select 1 from channels c
    where c.id = ch_id
      and c.deleted_at is null
      and (c.visibility = 'public' or c.owner_id = app_current_user_id())
  )
  or exists (
    select 1 from channel_members m
    join channels c on c.id = m.channel_id
    where m.channel_id = ch_id
      and m.user_id = app_current_user_id()
      and m.role <> 'pending'
      -- Paid channels: staff always read; everyone else only while a paid
      -- period is live (a cancelled one keeps access until its period ends).
      and (
        not c.paid
        or m.role in ('owner', 'moderator')
        or exists (
          select 1 from channel_subscriptions cs
          where cs.channel_id = ch_id
            and cs.subscriber_id = app_current_user_id()
            and cs.status in ('active', 'trialing')
            and cs.current_period_end > now()
        )
      )
  )
)
and not exists (
  select 1 from channel_bans b
  where b.channel_id = ch_id and b.user_id = app_current_user_id()
) $$;

-- channel_members previously had select/insert/update but no DELETE policy, so
-- leave/ban/decline silently removed 0 rows under FORCE RLS. Self-leave and
-- moderator removal are the only two legitimate deletes.
drop policy if exists channel_members_delete on channel_members;
create policy channel_members_delete on channel_members for delete using (
  user_id = app_current_user_id() or is_channel_moderator(channel_id)
);

-- A self-insert may request member/pending, or claim ownership of a channel
-- they just created (the row is inserted by the same request that created the
-- channel). Without the owner branch every channel create failed under FORCE
-- RLS — the API inserted role='owner' and the policy denied it.
-- A community OWNER/MANAGER may add someone else to a channel of their
-- community (invites into a private community). Without this branch the
-- insert below matched zero rows under FORCE RLS while the route answered 201
-- — the invitee simply never got access. Ownership is derived from the parent
-- channel, never from the row being inserted.
create or replace function is_community_manager(ch_id uuid)
returns boolean language sql stable security definer set search_path = public as
$$ select exists (
  select 1
  from channels c
  join communities cm on cm.id = c.community_id
  left join community_members m on m.community_id = cm.id and m.user_id = app_current_user_id()
  where c.id = ch_id
    and (cm.owner_id = app_current_user_id() or m.role in ('owner','moderator'))
) $$;

drop policy if exists channel_members_insert on channel_members;
create policy channel_members_insert on channel_members for insert with check (
  (user_id = app_current_user_id() and role in ('owner','member','pending'))
  or is_channel_moderator(channel_id)
  or is_community_manager(channel_id)
);

-- ── Communities (Discord/Slack-style servers) + groups + direct messages ─────
-- Guarded: the table ships in migration 0039. An older database that has not
-- run it yet must not fail the whole policy file (the migration adds these).
do $community_rls$
begin
  if to_regclass('public.communities') is null then
    raise notice 'communities table not present yet — skipping community RLS';
    return;
  end if;

  create or replace function can_view_community(comm_id uuid)
  returns boolean language sql stable security definer set search_path = public as
  $fn$ select exists (
    select 1 from communities c
    where c.id = comm_id
      and (c.visibility = 'public' or c.owner_id = app_current_user_id())
  ) or exists (
    select 1 from community_members m
    where m.community_id = comm_id and m.user_id = app_current_user_id()
  ) $fn$;

  alter table communities enable row level security;
  drop policy if exists communities_select on communities;
  create policy communities_select on communities for select using (visibility = 'public' or owner_id = app_current_user_id() or can_view_community(id));
  drop policy if exists communities_insert on communities;
  create policy communities_insert on communities for insert with check (owner_id = app_current_user_id());
  drop policy if exists communities_update on communities;
  create policy communities_update on communities for update using (owner_id = app_current_user_id());
  drop policy if exists communities_delete on communities;
  create policy communities_delete on communities for delete using (owner_id = app_current_user_id());

  alter table community_members enable row level security;
  drop policy if exists community_members_select on community_members;
  create policy community_members_select on community_members for select using (user_id = app_current_user_id() or can_view_community(community_id));
  drop policy if exists community_members_insert on community_members;
  create policy community_members_insert on community_members for insert with check (user_id = app_current_user_id());
  drop policy if exists community_members_delete on community_members;
  create policy community_members_delete on community_members for delete using (user_id = app_current_user_id());
end
$community_rls$;

-- Scheduled-agent switchboard (0040, NF16). One row per user, self-scoped.
-- Registered here as well as in the migration because the RLS gate treats
-- rls/*.sql as the authoritative policy layer (see check-rls-coverage.ts).
-- Guarded with to_regclass like the communities block above: an older database
-- that has not run migration 0040 yet must not fail the whole policy file.
do $agent_schedules_rls$
begin
  if to_regclass('public.agent_schedules') is null then
    raise notice 'agent_schedules table not present yet — skipping scheduled-agent RLS';
    return;
  end if;
  alter table agent_schedules enable row level security;
  drop policy if exists agent_schedules_owner on agent_schedules; -- replaced below by the canonical self policies
  create policy agent_schedules_select_self on agent_schedules for select using (user_id = app_current_user_id());
  create policy agent_schedules_insert_self on agent_schedules for insert with check (user_id = app_current_user_id());
  create policy agent_schedules_update_self on agent_schedules for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());
  create policy agent_schedules_delete_self on agent_schedules for delete using (user_id = app_current_user_id());
end
$agent_schedules_rls$;

-- recipe children: INSERT/UPDATE/DELETE policies, restated here because
-- 0011 is a numbered migration and this file is applied AFTER it without
-- re-running it. A database that predates 0011 (or whose ledger was repaired
-- past it) kept SELECT-only policies, so saving a recipe inserted the recipes
-- row and then silently lost every ingredient, step and version under FORCE
-- RLS. Idempotent (drop if exists) so re-applying is safe, and guarded
-- through the parent recipe row exactly like the SELECT policies above.
drop policy if exists recipe_children_insert on recipe_ingredients;
create policy recipe_children_insert on recipe_ingredients for insert with check (
  exists (select 1 from recipes where recipes.id = recipe_ingredients.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_insert_steps on recipe_steps;
create policy recipe_children_insert_steps on recipe_steps for insert with check (
  exists (select 1 from recipes where recipes.id = recipe_steps.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_insert_media on recipe_media;
create policy recipe_children_insert_media on recipe_media for insert with check (
  exists (select 1 from recipes where recipes.id = recipe_media.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_insert_versions on recipe_versions;
create policy recipe_children_insert_versions on recipe_versions for insert with check (
  exists (select 1 from recipes where recipes.id = recipe_versions.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_update on recipe_ingredients;
create policy recipe_children_update on recipe_ingredients for update using (
  exists (select 1 from recipes where recipes.id = recipe_ingredients.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_update_steps on recipe_steps;
create policy recipe_children_update_steps on recipe_steps for update using (
  exists (select 1 from recipes where recipes.id = recipe_steps.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_update_media on recipe_media;
create policy recipe_children_update_media on recipe_media for update using (
  exists (select 1 from recipes where recipes.id = recipe_media.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_update_versions on recipe_versions;
create policy recipe_children_update_versions on recipe_versions for update using (
  exists (select 1 from recipes where recipes.id = recipe_versions.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_delete on recipe_ingredients;
create policy recipe_children_delete on recipe_ingredients for delete using (
  exists (select 1 from recipes where recipes.id = recipe_ingredients.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_delete_steps on recipe_steps;
create policy recipe_children_delete_steps on recipe_steps for delete using (
  exists (select 1 from recipes where recipes.id = recipe_steps.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_delete_media on recipe_media;
create policy recipe_children_delete_media on recipe_media for delete using (
  exists (select 1 from recipes where recipes.id = recipe_media.recipe_id and recipes.owner_id = app_current_user_id())
);
drop policy if exists recipe_children_delete_versions on recipe_versions;
create policy recipe_children_delete_versions on recipe_versions for delete using (
  exists (select 1 from recipes where recipes.id = recipe_versions.recipe_id and recipes.owner_id = app_current_user_id())
);

-- ── Community social layer (0045) ──────────────────────────────────────────
-- Invites, votes, mentions, saves, mutes, notifications. Guarded with
-- to_regclass like the blocks above: an older database that has not run
-- migration 0045 must not fail the whole policy file.
do $community_social_rls$
begin
  if to_regclass('public.community_invites') is null then
    raise notice 'community_invites table not present yet — skipping social RLS';
    return;
  end if;

  alter table community_invites enable row level security;
  drop policy if exists community_invites_select on community_invites;
  create policy community_invites_select on community_invites for select using (can_view_community(community_id));
  drop policy if exists community_invites_insert on community_invites;
  create policy community_invites_insert on community_invites for insert with check (
    created_by = app_current_user_id()
    and exists (select 1 from communities c where c.id = community_invites.community_id and (c.owner_id = app_current_user_id() or can_view_community(c.id)))
  );
  drop policy if exists community_invites_update on community_invites;
  create policy community_invites_update on community_invites for update using (
    created_by = app_current_user_id()
    or exists (select 1 from communities c where c.id = community_invites.community_id and c.owner_id = app_current_user_id())
    or exists (select 1 from community_members m where m.community_id = community_invites.community_id
               and m.user_id = app_current_user_id() and m.role in ('owner','moderator'))
  );

  alter table post_votes enable row level security;
  drop policy if exists post_votes_select on post_votes;
  create policy post_votes_select on post_votes for select using (
    exists (select 1 from posts p where p.id = post_votes.post_id and can_view_channel(p.channel_id))
  );
  drop policy if exists post_votes_insert on post_votes;
  create policy post_votes_insert on post_votes for insert with check (
    user_id = app_current_user_id()
    and exists (select 1 from posts p where p.id = post_votes.post_id and can_view_channel(p.channel_id))
  );
  drop policy if exists post_votes_update on post_votes;
  create policy post_votes_update on post_votes for update using (user_id = app_current_user_id());
  drop policy if exists post_votes_delete on post_votes;
  create policy post_votes_delete on post_votes for delete using (user_id = app_current_user_id());

  alter table post_mentions enable row level security;
  drop policy if exists post_mentions_select on post_mentions;
  create policy post_mentions_select on post_mentions for select using (
    mentioned_user_id = app_current_user_id()
    or exists (select 1 from posts p where p.id = post_mentions.post_id and can_view_channel(p.channel_id))
  );
  drop policy if exists post_mentions_insert on post_mentions;
  create policy post_mentions_insert on post_mentions for insert with check (
    exists (select 1 from posts p where p.id = post_mentions.post_id and p.author_id = app_current_user_id())
  );

  alter table saved_posts enable row level security;
  drop policy if exists saved_posts_select on saved_posts;
  create policy saved_posts_select on saved_posts for select using (user_id = app_current_user_id());
  drop policy if exists saved_posts_insert on saved_posts;
  create policy saved_posts_insert on saved_posts for insert with check (user_id = app_current_user_id());
  drop policy if exists saved_posts_delete on saved_posts;
  create policy saved_posts_delete on saved_posts for delete using (user_id = app_current_user_id());

  alter table channel_mutes enable row level security;
  drop policy if exists channel_mutes_select on channel_mutes;
  create policy channel_mutes_select on channel_mutes for select using (user_id = app_current_user_id());
  drop policy if exists channel_mutes_insert on channel_mutes;
  create policy channel_mutes_insert on channel_mutes for insert with check (user_id = app_current_user_id());
  drop policy if exists channel_mutes_update on channel_mutes;
  create policy channel_mutes_update on channel_mutes for update using (user_id = app_current_user_id());
  drop policy if exists channel_mutes_delete on channel_mutes;
  create policy channel_mutes_delete on channel_mutes for delete using (user_id = app_current_user_id());

  alter table notifications enable row level security;
  drop policy if exists notifications_select on notifications;
  create policy notifications_select on notifications for select using (user_id = app_current_user_id());
  drop policy if exists notifications_insert on notifications;
  create policy notifications_insert on notifications for insert with check (actor_id = app_current_user_id());
  drop policy if exists notifications_update on notifications;
  create policy notifications_update on notifications for update using (user_id = app_current_user_id());

  -- Cross-user notifications are the one sanctioned exception to the
  -- self-scoped insert policies; the definer function re-checks the caller.
  create or replace function notify_channel_member(
    ch_id uuid, recipient_id uuid, notif_kind text, p_post_id uuid, actor_id uuid
  ) returns void language plpgsql security definer set search_path = public as
  $fn$
  begin
    if actor_id <> app_current_user_id() then
      raise exception 'cannot notify on behalf of another cook' using errcode = '42501';
    end if;
    if not can_view_channel(ch_id) then
      raise exception 'not a member of this channel' using errcode = '42501';
    end if;
    if recipient_id = app_current_user_id() then
      return;
    end if;
    -- Kept in step with 0052: a muted conversation sends nothing.
    if exists (
      select 1 from channel_mutes cm
      where cm.channel_id = ch_id and cm.user_id = recipient_id
        and (cm.until is null or cm.until > now())
    ) then
      return;
    end if;
    insert into notifications (user_id, kind, channel_id, post_id, actor_id)
    values (recipient_id, notif_kind, ch_id, p_post_id, actor_id);
    insert into inbox_items (user_id, type, payload)
    values (recipient_id,
            case when notif_kind = 'mention' then 'community_mention' else 'community_reply' end,
            jsonb_build_object('channelId', ch_id, 'postId', p_post_id));
  end;
  $fn$;
end
$community_social_rls$;

-- ── Community moderation (0046) ────────────────────────────────────────────
-- Sanctions, the audit trail and rules. Guarded with to_regclass like the
-- blocks above: an older database that has not run 0046 must not fail.
do $community_moderation_rls$
begin
  if to_regclass('public.user_sanctions') is null then
    raise notice 'user_sanctions table not present yet — skipping moderation RLS';
    return;
  end if;

  alter table user_sanctions enable row level security;
  drop policy if exists user_sanctions_select on user_sanctions;
  create policy user_sanctions_select on user_sanctions for select using (
    user_id = app_current_user_id()
    or (channel_id is not null and exists (
      select 1 from channel_members m
      where m.channel_id = user_sanctions.channel_id and m.user_id = app_current_user_id() and m.role in ('owner','moderator')
    ))
    or (community_id is not null and exists (
      select 1 from communities c where c.id = user_sanctions.community_id and c.owner_id = app_current_user_id()
    ))
  );
  -- Lifting writes lifted_at; without this the write is silently denied.
  drop policy if exists user_sanctions_update on user_sanctions;
  create policy user_sanctions_update on user_sanctions for update using (
    (channel_id is not null and exists (
      select 1 from channel_members m
      where m.channel_id = user_sanctions.channel_id and m.user_id = app_current_user_id() and m.role in ('owner','moderator')
    ))
    or (community_id is not null and exists (
      select 1 from communities c where c.id = user_sanctions.community_id and c.owner_id = app_current_user_id()
    ))
  );

  alter table moderation_actions enable row level security;
  drop policy if exists moderation_actions_select on moderation_actions;
  create policy moderation_actions_select on moderation_actions for select using (moderator_id = app_current_user_id());
  drop policy if exists moderation_actions_insert on moderation_actions;
  create policy moderation_actions_insert on moderation_actions for insert with check (moderator_id = app_current_user_id());

  alter table community_rules enable row level security;
  drop policy if exists community_rules_select on community_rules;
  create policy community_rules_select on community_rules for select using (can_view_community(community_id));
  drop policy if exists community_rules_insert on community_rules;
  create policy community_rules_insert on community_rules for insert with check (
    exists (select 1 from communities c where c.id = community_rules.community_id and c.owner_id = app_current_user_id())
  );
  drop policy if exists community_rules_update on community_rules;
  create policy community_rules_update on community_rules for update using (
    exists (select 1 from communities c where c.id = community_rules.community_id and c.owner_id = app_current_user_id())
  );
  drop policy if exists community_rules_delete on community_rules;
  create policy community_rules_delete on community_rules for delete using (
    exists (select 1 from communities c where c.id = community_rules.community_id and c.owner_id = app_current_user_id())
  );
end
$community_moderation_rls$;

-- ── Creator subscriptions (0047) ──────────────────────────────────────────
-- Paid channels: plans, subscriptions, payment ledger, payouts.
-- Guarded with to_regclass like the blocks above.
do $creator_subscriptions_rls$
begin
  if to_regclass('public.subscription_plans') is null then
    raise notice 'subscription_plans table not present yet — skipping creator-subscription RLS';
    return;
  end if;

  alter table subscription_plans enable row level security;
  drop policy if exists subscription_plans_select on subscription_plans;
  create policy subscription_plans_select on subscription_plans for select using (
    can_view_channel(channel_id)
    or exists (select 1 from channels c where c.id = subscription_plans.channel_id and c.visibility = 'public')
  );
  drop policy if exists subscription_plans_write on subscription_plans;
  create policy subscription_plans_write on subscription_plans for insert with check (
    exists (select 1 from channels c where c.id = subscription_plans.channel_id and c.owner_id = app_current_user_id())
  );
  drop policy if exists subscription_plans_update on subscription_plans;
  create policy subscription_plans_update on subscription_plans for update using (
    exists (select 1 from channels c where c.id = subscription_plans.channel_id and c.owner_id = app_current_user_id())
  );

  alter table channel_subscriptions enable row level security;
  drop policy if exists channel_subscriptions_select on channel_subscriptions;
  create policy channel_subscriptions_select on channel_subscriptions for select using (
    subscriber_id = app_current_user_id()
    or exists (select 1 from channels c where c.id = channel_subscriptions.channel_id and c.owner_id = app_current_user_id())
  );

  alter table subscription_payments enable row level security;
  drop policy if exists subscription_payments_select on subscription_payments;
  create policy subscription_payments_select on subscription_payments for select using (
    exists (
      select 1 from channel_subscriptions cs
      join channels c on c.id = cs.channel_id
      where cs.id = subscription_payments.subscription_id
        and (cs.subscriber_id = app_current_user_id() or c.owner_id = app_current_user_id())
    )
  );

  alter table creator_payouts enable row level security;
  drop policy if exists creator_payouts_select on creator_payouts;
  create policy creator_payouts_select on creator_payouts for select using (
    exists (select 1 from creator_profiles cp where cp.id = creator_payouts.creator_id and cp.user_id = app_current_user_id())
  );

  -- 0048: checkout orders. Readable by the buyer and the channel owner; no
  -- client write policy (the definer functions record and settle them).
  if to_regclass('public.subscription_orders') is not null then
    alter table subscription_orders enable row level security;
    drop policy if exists subscription_orders_select on subscription_orders;
    create policy subscription_orders_select on subscription_orders for select using (
      subscriber_id = app_current_user_id()
      or exists (select 1 from channels c where c.id = subscription_orders.channel_id and c.owner_id = app_current_user_id())
    );
  end if;
end
$creator_subscriptions_rls$;

-- ── Learning layer (0049) ─────────────────────────────────────────────────
-- Courses, lessons, progress and events follow their channel; drafts stay
-- with the channel staff. Mirrors 0049_community_learning.sql.
do $community_learning_rls$
begin
  if to_regclass('public.courses') is null then
    raise notice 'courses table not present yet — skipping learning RLS';
    return;
  end if;

  alter table courses enable row level security;
  drop policy if exists courses_select on courses;
  create policy courses_select on courses for select using (
    can_view_channel(channel_id) and (published or is_channel_moderator(channel_id))
  );
  drop policy if exists courses_insert on courses;
  create policy courses_insert on courses for insert with check (
    exists (select 1 from channels c where c.id = courses.channel_id and c.owner_id = app_current_user_id())
  );
  drop policy if exists courses_update on courses;
  create policy courses_update on courses for update using (
    exists (select 1 from channels c where c.id = courses.channel_id and c.owner_id = app_current_user_id())
  );

  alter table lessons enable row level security;
  drop policy if exists lessons_select on lessons;
  create policy lessons_select on lessons for select using (
    exists (
      select 1 from courses co
      where co.id = lessons.course_id
        and can_view_channel(co.channel_id)
        and (lessons.published or is_channel_moderator(co.channel_id))
    )
  );
  drop policy if exists lessons_insert on lessons;
  create policy lessons_insert on lessons for insert with check (
    exists (
      select 1 from courses co join channels c on c.id = co.channel_id
      where co.id = lessons.course_id and c.owner_id = app_current_user_id()
    )
  );
  drop policy if exists lessons_update on lessons;
  create policy lessons_update on lessons for update using (
    exists (
      select 1 from courses co join channels c on c.id = co.channel_id
      where co.id = lessons.course_id and c.owner_id = app_current_user_id()
    )
  );

  alter table lesson_progress enable row level security;
  drop policy if exists lesson_progress_select on lesson_progress;
  create policy lesson_progress_select on lesson_progress for select using (
    user_id = app_current_user_id()
    or exists (
      select 1 from lessons l join courses co on co.id = l.course_id join channels c on c.id = co.channel_id
      where l.id = lesson_progress.lesson_id and c.owner_id = app_current_user_id()
    )
  );

  alter table community_events enable row level security;
  drop policy if exists community_events_select on community_events;
  create policy community_events_select on community_events for select using (can_view_channel(channel_id));
  drop policy if exists community_events_insert on community_events;
  create policy community_events_insert on community_events for insert with check (is_channel_moderator(channel_id));
  drop policy if exists community_events_update on community_events;
  create policy community_events_update on community_events for update using (is_channel_moderator(channel_id));
  drop policy if exists community_events_delete on community_events;
  create policy community_events_delete on community_events for delete using (is_channel_moderator(channel_id));

  -- RSVP: your own row; the channel owner sees who is coming.
  if to_regclass('public.event_rsvps') is not null then
    alter table event_rsvps enable row level security;
    drop policy if exists event_rsvps_select on event_rsvps;
    create policy event_rsvps_select on event_rsvps for select using (
      user_id = app_current_user_id()
      or exists (
        select 1 from community_events e join channels c on c.id = e.channel_id
        where e.id = event_rsvps.event_id and c.owner_id = app_current_user_id()
      )
    );
    drop policy if exists event_rsvps_insert on event_rsvps;
    create policy event_rsvps_insert on event_rsvps for insert with check (
      user_id = app_current_user_id()
      and exists (select 1 from community_events e where e.id = event_rsvps.event_id and can_view_channel(e.channel_id))
    );
    drop policy if exists event_rsvps_update on event_rsvps;
    create policy event_rsvps_update on event_rsvps for update
      using (user_id = app_current_user_id())
      with check (user_id = app_current_user_id());
    drop policy if exists event_rsvps_delete on event_rsvps;
    create policy event_rsvps_delete on event_rsvps for delete using (user_id = app_current_user_id());
  end if;
end
$community_learning_rls$;

-- ── Channel invites, DM requests, member removal requests (0050) ──────────
-- Guarded with to_regclass like the blocks above: an older database that has
-- not run migration 0050 must not fail the whole policy file.
do $community_roles_dm_privacy_rls$
begin
  if to_regclass('public.channel_invites') is null then
    raise notice 'channel_invites table not present yet — skipping 0050 RLS';
    return;
  end if;

  -- Channel invites (0055): members of THAT channel read them (the API decides
  -- who gets the link itself), people who may add members create them, and the
  -- creator or a manager revokes. The token is stored hashed. Tokens are
  -- accepted and previewed through the SECURITY DEFINER functions.
  alter table channel_invites enable row level security;
  drop policy if exists channel_invites_select on channel_invites;
  create policy channel_invites_select on channel_invites for select using (
    created_by = app_current_user_id()
    or exists (select 1 from channel_members m where m.channel_id = channel_invites.channel_id
               and m.user_id = app_current_user_id() and m.role <> 'pending')
    or exists (select 1 from channels c where c.id = channel_invites.channel_id and c.owner_id = app_current_user_id())
    or is_community_manager(channel_invites.channel_id)
  );
  drop policy if exists channel_invites_insert on channel_invites;
  create policy channel_invites_insert on channel_invites for insert with check (
    created_by = app_current_user_id() and (
      exists (select 1 from channels c where c.id = channel_invites.channel_id and c.owner_id = app_current_user_id())
      or exists (select 1 from channel_members m join channels c on c.id = m.channel_id
                 where m.channel_id = channel_invites.channel_id and m.user_id = app_current_user_id()
                   and (m.role in ('owner','moderator') or (c.members_can_add and m.role <> 'pending')))
      or is_community_manager(channel_invites.channel_id)
    )
  );
  drop policy if exists channel_invites_update on channel_invites;
  create policy channel_invites_update on channel_invites for update using (
    created_by = app_current_user_id()
    or exists (select 1 from channels c where c.id = channel_invites.channel_id and c.owner_id = app_current_user_id())
    or exists (select 1 from channel_members m where m.channel_id = channel_invites.channel_id
               and m.user_id = app_current_user_id() and m.role in ('owner','moderator'))
    or is_community_manager(channel_invites.channel_id)
  );

  -- DM requests: the sender sees their own sent request, the recipient sees
  -- requests addressed to them. A pending request is visible to exactly those
  -- two cooks; acceptance/decline/block go through the definer functions.
  alter table dm_requests enable row level security;
  drop policy if exists dm_requests_select on dm_requests;
  create policy dm_requests_select on dm_requests for select using (
    sender_id = app_current_user_id() or recipient_id = app_current_user_id()
  );
  drop policy if exists dm_requests_insert on dm_requests;
  create policy dm_requests_insert on dm_requests for insert with check (
    sender_id = app_current_user_id()
  );
  drop policy if exists dm_requests_update on dm_requests;
  create policy dm_requests_update on dm_requests for update using (
    recipient_id = app_current_user_id()
  );

  -- Member removal requests: the requester, the target, the channel's owner
  -- and its moderators may read a request; only the channel's owner or a
  -- moderator may resolve it (the route enforces the level rules).
  alter table member_removal_requests enable row level security;
  drop policy if exists member_removal_requests_select on member_removal_requests;
  create policy member_removal_requests_select on member_removal_requests for select using (
    requested_by = app_current_user_id()
    or target_id = app_current_user_id()
    or exists (select 1 from channels c where c.id = member_removal_requests.channel_id and c.owner_id = app_current_user_id())
    or exists (select 1 from channel_members m where m.channel_id = member_removal_requests.channel_id and m.user_id = app_current_user_id() and m.role in ('owner','moderator'))
  );
  drop policy if exists member_removal_requests_insert on member_removal_requests;
  create policy member_removal_requests_insert on member_removal_requests for insert with check (
    requested_by = app_current_user_id()
  );
  drop policy if exists member_removal_requests_update on member_removal_requests;
  create policy member_removal_requests_update on member_removal_requests for update using (
    exists (select 1 from channels c where c.id = member_removal_requests.channel_id and c.owner_id = app_current_user_id())
    or exists (select 1 from channel_members m where m.channel_id = member_removal_requests.channel_id and m.user_id = app_current_user_id() and m.role in ('owner','moderator'))
  );

  -- Channel/community settings are editable by the owner (and, for channels,
  -- by the channel's moderators — the route decides who, RLS gates the row).
  drop policy if exists channels_update_admin on channels;
  create policy channels_update_admin on channels for update using (
    owner_id = app_current_user_id()
    or exists (select 1 from channel_members m where m.channel_id = channels.id and m.user_id = app_current_user_id() and m.role in ('owner','moderator'))
    or is_community_manager(id)
  );
  drop policy if exists communities_update_admin on communities;
  create policy communities_update_admin on communities for update using (
    owner_id = app_current_user_id()
    or exists (select 1 from community_members m where m.community_id = communities.id and m.user_id = app_current_user_id() and m.role in ('owner','moderator'))
  );
  drop policy if exists community_members_update_admin on community_members;
  create policy community_members_update_admin on community_members for update using (
    exists (select 1 from communities c where c.id = community_members.community_id and c.owner_id = app_current_user_id())
    or exists (select 1 from community_members m2 where m2.community_id = community_members.community_id and m2.user_id = app_current_user_id() and m2.role in ('owner','moderator'))
  );
  drop policy if exists community_members_delete_admin on community_members;
  create policy community_members_delete_admin on community_members for delete using (
    user_id = app_current_user_id()
    or exists (select 1 from communities c where c.id = community_members.community_id and c.owner_id = app_current_user_id())
    or exists (select 1 from community_members m2 where m2.community_id = community_members.community_id and m2.user_id = app_current_user_id() and m2.role in ('owner','moderator'))
  );
end
$community_roles_dm_privacy_rls$;

-- 0050: the membership/role management definer functions query channel_members,
-- communities, community_members and user_blocks from inside policies on those
-- tables. Under FORCE that would recurse; re-own them to the BYPASSRLS definer
-- role when it exists (0020 creates it). Same fix 0020 applied to the 0039
-- helpers.
do $community_roles_definer_owner$
begin
  if exists (select 1 from pg_roles where rolname = 'choply_rls_definer') then
    execute 'alter function public.is_community_manager(uuid) owner to choply_rls_definer';
    execute 'alter function public.is_blocked_between(uuid) owner to choply_rls_definer';
    execute 'alter function public.shares_audience_with(uuid) owner to choply_rls_definer';
    execute 'alter function public.dm_policy_of(uuid) owner to choply_rls_definer';
    execute 'alter function public.dm_request_status_for_channel(uuid) owner to choply_rls_definer';
    execute 'alter function public.first_channel_admin(uuid) owner to choply_rls_definer';
  end if;
end
$community_roles_definer_owner$;

-- ── "Delete for me" (0052) ─────────────────────────────────────────────────
-- A cook's own list of hidden messages; nobody else can read or change it.
do $post_hides_rls$
begin
  if to_regclass('public.post_hides') is null then
    raise notice 'post_hides table not present yet — skipping its RLS';
    return;
  end if;

  alter table post_hides enable row level security;
  drop policy if exists post_hides_select on post_hides;
  create policy post_hides_select on post_hides for select using (user_id = app_current_user_id());
  drop policy if exists post_hides_insert on post_hides;
  create policy post_hides_insert on post_hides for insert with check (
    user_id = app_current_user_id()
    and exists (select 1 from posts p where p.id = post_hides.post_id and can_view_channel(p.channel_id))
  );
  drop policy if exists post_hides_delete on post_hides;
  create policy post_hides_delete on post_hides for delete using (user_id = app_current_user_id());
end
$post_hides_rls$;

-- ── agent routines and cards · owner only ──
alter table automation_routines enable row level security;
create policy automation_routines_owner on automation_routines for all
  using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());

alter table automation_cards enable row level security;
create policy automation_cards_owner on automation_cards for all
  using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());
