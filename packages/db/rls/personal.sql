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
  or exists (select 1 from workspace_members wm where wm.workspace_id = pantry_items.workspace_id and wm.user_id = app_current_user_id())
);
create policy pantry_items_update on pantry_items for update using (
  (owner_id = app_current_user_id())
  or exists (select 1 from workspace_members wm where wm.workspace_id = pantry_items.workspace_id and wm.user_id = app_current_user_id())
);
create policy pantry_items_delete on pantry_items for delete using (
  (owner_id = app_current_user_id())
  or exists (select 1 from workspace_members wm where wm.workspace_id = pantry_items.workspace_id and wm.user_id = app_current_user_id())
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
create or replace function can_view_channel(ch_id uuid)
returns boolean language sql stable security definer set search_path = public as
$$ select exists (
  select 1 from channels c
  where c.id = ch_id
    and c.deleted_at is null
    and (c.visibility = 'public' or c.owner_id = app_current_user_id())
)
or exists (
  select 1 from channel_members m
  where m.channel_id = ch_id and m.user_id = app_current_user_id()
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
    where m.channel_id = ch_id
      and m.user_id = app_current_user_id()
      and m.role <> 'pending'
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
drop policy if exists channel_members_insert on channel_members;
create policy channel_members_insert on channel_members for insert with check (
  (user_id = app_current_user_id() and role in ('owner','member','pending'))
  or is_channel_moderator(channel_id)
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
