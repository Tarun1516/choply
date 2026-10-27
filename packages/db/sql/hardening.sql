-- Choply post-migration hardening (apply after drizzle migrations + rls/*.sql).
--
-- The initial Drizzle migration emits single-column PKs only and no secondary
-- indexes; docs/05 requires composite PKs on junction/child tables plus the
-- HNSW vector index. Every statement is idempotent so re-running is safe.
-- New columns introduced by gap-closure work are added here too.

-- ── Columns from gap-closure features ────────────────────────────────────
alter table profiles add column if not exists bio text;
alter table profiles add column if not exists purge_at timestamptz;
alter table user_key_backups add column if not exists verify_tag text;
alter table posts add column if not exists nsfw_flag boolean not null default false;
alter table calendar_entries add column if not exists recipe_fingerprint varchar(64);
alter table calendar_entries add column if not exists recurrence_rule text;
alter table calendar_entries add column if not exists recurrence_parent_id uuid;

-- ── Full-completion columns (forks, flagged content, session lineage) ────
-- CONTEXT §Community: a library badge for recipes copied from dangerous-
-- content tombstoned posts. Rides into sessions + calendar re-checks; blocks
-- community re-publication, never local use.
alter table recipes add column if not exists flagged_content boolean not null default false;
-- CONTEXT §Derived Recipe: fork snapshot provenance (session it came from).
alter table recipes add column if not exists fork_session_id uuid;
alter table recipes add column if not exists parent_recipe_id uuid references recipes(id);
alter table partner_sessions add column if not exists derived_recipe_id uuid;
alter table partner_sessions add column if not exists link_id uuid;

-- ── New tables (full completion) ─────────────────────────────────────────
create table if not exists follows (
  follower_id uuid not null,
  followee_id uuid not null,
  created_at timestamptz default now() not null,
  primary key (follower_id, followee_id)
);
create table if not exists channel_bans (
  channel_id uuid not null,
  user_id uuid not null,
  banned_by uuid,
  reason text,
  created_at timestamptz default now() not null,
  primary key (channel_id, user_id)
);
create table if not exists cook_along_events (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null,
  host_user_id uuid not null,
  recipe_id uuid not null,
  scheduled_for timestamptz,
  interactive_cap integer default 8 not null,
  state varchar(10) default 'scheduled' not null,
  created_at timestamptz default now() not null
);
create table if not exists cook_together_participants (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  user_id uuid,
  guest_token_hash bytea,
  guest_name text,
  role varchar(10) default 'viewer' not null,
  joined_at timestamptz default now() not null,
  unique (session_id, user_id),
  unique (session_id, guest_token_hash)
);
create table if not exists co_edit_proposals (
  id uuid primary key default gen_random_uuid(),
  share_link_id uuid not null,
  recipe_id uuid not null,
  proposed_by uuid not null,
  proposal_body jsonb not null,
  note text,
  status varchar(10) default 'pending' not null,
  applied_version integer,
  resolved_at timestamptz,
  created_at timestamptz default now() not null
);
create table if not exists budget_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  workspace_id uuid,
  source_type varchar(12) default 'manual' not null,
  cart_id uuid,
  label text,
  amount_minor integer not null,
  spent_at timestamptz default now() not null,
  created_at timestamptz default now() not null
);
create table if not exists budget_settings (
  user_id uuid primary key,
  workspace_id uuid,
  monthly_cap_minor integer,
  alert_pct integer default 80 not null,
  created_at timestamptz default now() not null
);
-- team_tasks (FR-4.8 Kitchen Management): in schema + RLS but no migration
-- ever created it — added here so fresh deploys have the table.
create table if not exists team_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id),
  created_by uuid not null references profiles(id),
  assigned_to uuid references profiles(id),
  title text not null,
  description text,
  kind varchar(20) not null default 'prep',
  priority varchar(10) not null default 'normal',
  status varchar(20) not null default 'todo',
  due_at timestamptz,
  completed_at timestamptz,
  source_run_id uuid,
  payload jsonb,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);
create table if not exists calendar_exceptions (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null,
  occurrence_date date not null,
  kind varchar(10) not null,
  moved_to_date date,
  servings_override numeric,
  unique (entry_id, occurrence_date)
);
alter table ai_proposals add column if not exists parent_proposal_id uuid;

-- ── Indexes for the new surfaces ─────────────────────────────────────────
create index if not exists follows_followee_idx on follows (followee_id);
create index if not exists posts_channel_created_idx on posts (channel_id, created_at desc);
create index if not exists budget_entries_owner_spent_idx on budget_entries (owner_id, spent_at desc);
create index if not exists calendar_exceptions_entry_idx on calendar_exceptions (entry_id);

-- ── RLS for new tables (mirror docs/05 conventions) ─────────────────────
alter table follows enable row level security;
create policy follows_select_public on follows for select to authenticated using (true);
create policy follows_insert_self on follows for insert with check (follower_id = app_current_user_id());
create policy follows_delete_self on follows for delete using (follower_id = app_current_user_id());

alter table channel_bans enable row level security;
create policy channel_bans_select_mod on channel_bans for select using (
  exists (select 1 from channel_members cm where cm.channel_id = channel_bans.channel_id and cm.user_id = app_current_user_id() and cm.role in ('owner','moderator'))
  or user_id = app_current_user_id()
);
create policy channel_bans_insert_mod on channel_bans for insert with check (
  banned_by = app_current_user_id() and exists (
    select 1 from channel_members cm where cm.channel_id = channel_bans.channel_id and cm.user_id = app_current_user_id() and cm.role in ('owner','moderator'))
);

alter table cook_along_events enable row level security;
create policy cook_along_select_all on cook_along_events for select to authenticated using (true);
create policy cook_along_insert_host on cook_along_events for insert with check (host_user_id = app_current_user_id());
create policy cook_along_update_host on cook_along_events for update using (host_user_id = app_current_user_id());

alter table cook_together_participants enable row level security;
create policy ctp_select_member on cook_together_participants for select using (
  user_id = app_current_user_id()
  or exists (select 1 from cook_together_sessions cts where cts.id = cook_together_participants.session_id and cts.host_user_id = app_current_user_id())
  or exists (select 1 from cook_together_sessions cts where cts.id = cook_together_participants.session_id)
);
create policy ctp_insert_host on cook_together_participants for insert with check (
  exists (select 1 from cook_together_sessions cts where cts.id = cook_together_participants.session_id and cts.host_user_id = app_current_user_id())
);

alter table co_edit_proposals enable row level security;
create policy cep_select_party on co_edit_proposals for select using (
  proposed_by = app_current_user_id()
  or exists (select 1 from recipes r where r.id = co_edit_proposals.recipe_id and r.owner_id = app_current_user_id())
);
create policy cep_insert_proposer on co_edit_proposals for insert with check (proposed_by = app_current_user_id());
create policy cep_update_owner on co_edit_proposals for update using (
  exists (select 1 from recipes r where r.id = co_edit_proposals.recipe_id and r.owner_id = app_current_user_id())
);

alter table budget_entries enable row level security;
create policy budget_entries_select_self on budget_entries for select using (owner_id = app_current_user_id());
create policy budget_entries_insert_self on budget_entries for insert with check (owner_id = app_current_user_id());
create policy budget_entries_delete_self on budget_entries for delete using (owner_id = app_current_user_id());

alter table budget_settings enable row level security;
create policy budget_settings_select_self on budget_settings for select using (user_id = app_current_user_id());
create policy budget_settings_write_self on budget_settings for insert with check (user_id = app_current_user_id());
create policy budget_settings_update_self on budget_settings for update using (user_id = app_current_user_id());

alter table calendar_exceptions enable row level security;
create policy cal_exc_select_member on calendar_exceptions for select using (
  exists (select 1 from calendar_entries ce where ce.id = calendar_exceptions.entry_id and (ce.owner_id = app_current_user_id() or ce.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
create policy cal_exc_write_member on calendar_exceptions for insert with check (
  exists (select 1 from calendar_entries ce where ce.id = calendar_exceptions.entry_id and ce.owner_id = app_current_user_id())
);

-- ── Composite primary keys (docs/05 §2) ─────────────────────────────────
do $$ begin
  alter table ingredient_names add primary key (ingredient_id, locale, name);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table recipe_ingredients add primary key (recipe_id, line_order);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table recipe_steps add primary key (recipe_id, step_order);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table recipe_versions add primary key (recipe_id, version);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table collection_recipes add primary key (collection_id, recipe_id);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table import_jobs add primary key (import_id, attempt);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table session_tasks add primary key (session_id, task_order, replan_generation);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table workspace_members add primary key (workspace_id, user_id);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table workspace_roles add primary key (workspace_id, key);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table channel_members add primary key (channel_id, user_id);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table likes add primary key (post_id, user_id);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

do $$ begin
  alter table usage_counters add primary key (user_id, period_start, period_kind);
exception when duplicate_table then null; when invalid_table_definition then null; end $$;

-- recipe_key_envelopes carries a uuid principal_id that may be a link token id;
-- keep a surrogate-safe unique index instead of a strict PK there.
create unique index if not exists recipe_key_envelopes_unique_grant
  on recipe_key_envelopes (recipe_id, principal_type, principal_id);

-- ── Secondary indexes (docs/05 index plan) ───────────────────────────────
create index if not exists recipes_owner_created_idx on recipes (owner_id, created_at desc);
create index if not exists recipes_workspace_created_idx on recipes (workspace_id, created_at desc);
create index if not exists recipes_source_url_dedupe_idx on recipes (owner_id, source_url) where source_url is not null;
create index if not exists recipe_ingredients_ingredient_idx on recipe_ingredients (ingredient_id);
create index if not exists imports_owner_created_idx on imports (owner_id, created_at desc);
create index if not exists imports_status_idx on imports (status);
create unique index if not exists imports_owner_idem_idx on imports (owner_id, idempotency_key);
create index if not exists ai_chat_messages_chat_idx on ai_chat_messages (chat_id, created_at);
create index if not exists partner_sessions_owner_idx on partner_sessions (owner_id, created_at desc);
create index if not exists partner_sessions_recipe_idx on partner_sessions (recipe_id);
create index if not exists session_tasks_session_status_idx on session_tasks (session_id, status);
create index if not exists session_events_session_idx on session_events (session_id, created_at);
create index if not exists agent_runs_owner_idx on agent_runs (owner_id, created_at desc);
create index if not exists agent_runs_type_status_idx on agent_runs (agent_type, status);
create index if not exists pantry_items_owner_status_idx on pantry_items (owner_id, status);
create index if not exists pantry_items_owner_expiry_idx on pantry_items (owner_id, expiry_date);
create index if not exists pantry_items_workspace_status_idx on pantry_items (workspace_id, status);
create index if not exists calendar_entries_owner_date_idx on calendar_entries (owner_id, date);
create index if not exists inbox_items_user_created_idx on inbox_items (user_id, created_at desc);
create index if not exists inbox_items_user_unread_idx on inbox_items (user_id) where read_at is null;
create index if not exists posts_channel_created_idx on posts (channel_id, created_at desc);

-- pg_trgm title search for non-vault recipes.
create extension if not exists pg_trgm;
create index if not exists recipes_title_trgm_idx on recipes using gin (title gin_trgm_ops)
  where vault_encrypted = false;

-- ── pgvector HNSW (docs/05 memories) ─────────────────────────────────────
create extension if not exists vector;
create index if not exists memories_embedding_hnsw on memories
  using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64);

-- ── Retention sweep support ──────────────────────────────────────────────
create index if not exists profiles_purge_due_idx on profiles (purge_at) where purge_at is not null;
create index if not exists memories_expires_idx on memories (expires_at) where expires_at is not null;

-- ── Subscription cancel-at-period-end (P4) ───────────────────────────────
alter table subscriptions add column if not exists cancel_at_period_end boolean not null default false;

-- ── Subscription dunning grace (P3) ──────────────────────────────────────
alter table subscriptions add column if not exists grace_period_ends_at timestamptz;
alter table subscriptions add column if not exists grace_reminder_sent_at timestamptz;
create index if not exists subscriptions_grace_due_idx on subscriptions (grace_period_ends_at) where status = 'past_due';
create index if not exists subscriptions_period_end_idx on subscriptions (current_period_end) where status in ('active', 'trialing');

-- ── Recipe title provenance + partner quota burn (changes.md §8/§3/§6) ──
alter table recipes add column if not exists title_source varchar(12) not null default 'generated';
alter table partner_sessions add column if not exists frame_mode varchar(16) not null default 'phase_auto';
alter table partner_sessions add column if not exists quota_burn_rate numeric;
