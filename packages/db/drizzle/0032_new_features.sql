-- 0032_new_features.sql — §9.8 (new_features.md): NF2/NF3/NF4/NF5/NF6/NF7/B1/B2
-- Tables + usage-counter columns for the new feature wave. RLS policies live in
-- rls/personal.sql / rls/workspaces.sql / rls/public.sql (applied after this
-- migration, same convention as every other domain).
-- All statements are idempotent.

-- ── NF3 savings receipt + NF4 technique stats (growth) ──
create table if not exists savings_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  period_start date not null,
  period_kind varchar(10) not null default 'monthly',
  food_saved_minor integer not null default 0,
  waste_lost_minor integer not null default 0,
  meals_cooked integer not null default 0,
  ordering_baseline_minor integer not null default 0,
  streak_weeks integer not null default 0,
  breakdown jsonb,
  computed_at timestamptz not null default now()
);
create unique index if not exists savings_snapshots_user_period_uniq
  on savings_snapshots (user_id, period_start, period_kind);

create table if not exists technique_stats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  recipe_id uuid not null references recipes(id),
  times_cooked integer not null default 0,
  total_sessions integer not null default 0,
  avg_session_seconds numeric,
  per_task_durations jsonb,
  substitution_count integer not null default 0,
  vision_on_path_rate numeric,
  avg_rating numeric,
  last_cooked_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists technique_stats_user_recipe_uniq
  on technique_stats (user_id, recipe_id);

-- ── NF7 health guardian (wellness) ──
create table if not exists dietary_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  member_name text not null,
  kind text not null,
  allergens text[] not null default '{}',
  conditions text[] not null default '{}',
  severity text,
  note text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── NF5 community substitution graph (knowledge) ──
create table if not exists substitutions (
  id uuid primary key default gen_random_uuid(),
  from_key text not null,
  to_key text not null,
  ratio_text text,
  technique_delta text,
  flavor_note text,
  source varchar(12) not null default 'community',
  status varchar(10) not null default 'pending',
  use_count integer not null default 0,
  upvotes integer not null default 0,
  submitted_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists substitutions_pair_uniq on substitutions (from_key, to_key);

create table if not exists substitution_votes (
  substitution_id uuid not null references substitutions(id),
  user_id uuid not null references profiles(id),
  created_at timestamptz not null default now()
);
create unique index if not exists substitution_votes_uniq
  on substitution_votes (substitution_id, user_id);

-- ── NF6 creator monetization (creator) ──
create table if not exists creator_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) unique,
  status varchar(12) not null default 'applied',
  payout_handle_type varchar(8) not null default 'upi',
  payout_handle text,
  fee_bps integer not null default 1500,
  bio text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists creator_products (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creator_profiles(id),
  type varchar(20) not null,
  title text not null,
  description text,
  price_minor integer not null,
  collection_id uuid references collections(id),
  cookalong_id uuid references cook_along_events(id),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists creator_purchases (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references creator_products(id),
  buyer_id uuid not null references profiles(id),
  rail varchar(12) not null default 'razorpay',
  provider_order_id text unique,
  provider_payment_id text,
  status varchar(10) not null default 'created',
  amount_minor integer not null,
  refunded_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists creator_earnings (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references creator_purchases(id) unique,
  creator_id uuid not null references creator_profiles(id),
  gross_minor integer not null,
  fee_minor integer not null,
  net_minor integer not null,
  payout_status varchar(6) not null default 'due',
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists creator_earnings_purchase_uniq
  on creator_earnings (purchase_id);

-- ── B1/B2 enterprise ops (b2b) ──
create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists organization_members (
  org_id uuid not null references organizations(id),
  user_id uuid not null references profiles(id),
  role varchar(12) not null default 'admin',
  created_at timestamptz not null default now()
);
create unique index if not exists organization_members_uniq
  on organization_members (org_id, user_id);

create table if not exists organization_outlets (
  org_id uuid not null references organizations(id),
  workspace_id uuid not null references workspaces(id) unique,
  created_at timestamptz not null default now()
);
create unique index if not exists organization_outlets_uniq
  on organization_outlets (org_id, workspace_id);

create table if not exists session_compliance (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references partner_sessions(id) unique,
  workspace_id uuid not null references workspaces(id),
  recipe_id uuid references recipes(id),
  cook_user_id uuid not null references profiles(id),
  on_path_rate numeric,
  task_deviations jsonb,
  duration_delta_sec integer,
  substitution_count integer not null default 0,
  score numeric,
  computed_at timestamptz not null default now()
);

create table if not exists dish_cost_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id),
  recipe_id uuid not null references recipes(id),
  period_start date not null,
  cost_minor integer not null default 0,
  servings integer not null default 0,
  waste_minor integer not null default 0,
  unpriced_count integer not null default 0,
  session_count integer not null default 0,
  computed_at timestamptz not null default now()
);
create unique index if not exists dish_cost_snapshots_uniq
  on dish_cost_snapshots (workspace_id, recipe_id, period_start);

-- ── NF2 heirloom capture ──
create table if not exists heirloom_recordings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  status varchar(14) not null default 'transcribing',
  language varchar(20) not null,
  media_key text not null,
  duration_sec integer not null,
  title text,
  transcript text,
  draft jsonb,
  proposal_id uuid,
  recipe_id uuid,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── usage_counters: NF5 daily lookups + NF2 monthly recordings ──
alter table usage_counters add column if not exists substitution_lookups_count integer not null default 0;
alter table usage_counters add column if not exists heirloom_count integer not null default 0;

-- NF7: household guardian snapshot at partner session start.
alter table partner_sessions add column if not exists dietary_context jsonb;

-- NF2 heirloom audio playback for the OWNER's client: the API verifies the
-- HMAC playback token first (same MEDIA_SIGNING_SECRET scheme as voice notes),
-- then this definer resolves the R2 key — heirloom_recordings stays
-- owner-only under RLS, so the anonymous-by-context route can't read the row
-- directly. Token minting already required ownership.
create or replace function get_heirloom_audio_key(p_recording_id uuid)
returns text
language sql security definer set search_path = public as $$
  select media_key from heirloom_recordings where id = p_recording_id and media_key <> ''
$$;
