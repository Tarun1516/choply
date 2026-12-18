-- ── RLS: service-role-only tables (docs/10-Security-RBAC-E2E §3.3, §5.2) ──
-- Every table ships with RLS enabled (CI-checked by packages/db/__tests__/rls.test.ts).
-- These tables have NO policies: authenticated roles are denied everything;
-- only the service role (apps/workers) bypasses RLS and may read/write them.
-- The API Worker never uses the service role (docs/06 §5.2) — billing reads go
-- through the entitlement middleware's plan resolution via the workers' path.

-- Billing state is money-adjacent: deny-all to clients.
--
-- The policies on `subscriptions` / `billing_events` below are a deliberate
-- correction. The header comment here previously claimed "mutations arrive via
-- webhooks running in the worker (signature-verified)", but the webhooks are
-- mounted in the API (`apps/api/src/index.ts` → `/v1/billing/revenuecat/webhook`,
-- `/v1/billing/razorpay/webhook`) and the API connects as a single non-service
-- role. With these tables fully deny-all, that produced two silent,
-- production-breaking failures:
--
--   1. BOTH webhook handlers returned 500 on
--      `new row violates row-level security policy for table "billing_events"`,
--      so no purchase could ever be recorded — nobody could subscribe.
--   2. `resolveTier()` reads `subscriptions`, so every user silently resolved to
--      the Free plan no matter what they had bought. Paid entitlements
--      (partner minutes, agent runs, pantry caps, seats) were unreachable.
--
-- Both were invisible to the 380 route-contract tests because they run against
-- DB doubles rather than a real RLS-enforced Postgres; they surfaced only in a
-- write-path E2E test against the local stack.
--
-- Why this is still safe: the security boundary for these writes is the
-- provider-signature verification inside each webhook handler, which runs and
-- fails closed BEFORE any row is touched. A client JWT cannot reach that code
-- path, so granting the API role these three verbs does not let a caller forge
-- a subscription.
--
-- 2026-12: the webhook policies below used to check only `user_id is not null`
-- (and `rail is not null` for billing_events). Webhooks run with NO caller
-- identity, but every other request runs under the caller's identity, so those
-- permissive policies also let any authenticated user:
--   * read every billing event (full provider payloads) by enumerating
--     `rail_event_id` in GET /billing/invoice/:runId,
--   * insert/update subscription rows for any user_id (self-granted tiers,
--     cancelling someone else's subscription).
-- Provider writes now go through SECURITY DEFINER functions that are granted
-- to the backend login only (below); each table keeps a strict owner policy for
-- everything else. The webhook routes call ledger_record_billing_event() and
-- the service applies subscription state via resolve_billing_principal() +
-- these owner policies are NOT used for that: apply functions run as definer.
--
-- `usage_counters` was deny-all for the same mistaken reason and broke ALL
-- entitlement metering: `consumeQuota()` / `consumePartnerMinutes()` insert
-- with a conditional ON CONFLICT, which RLS rejected, so the two-attempt retry
-- fell through to its no-row fallback and reported `used = cap` — i.e. every
-- brand-new account looked instantly exhausted. That is why a fresh Free user
-- saw "limit 30, used 30" and a fresh Team user saw "limit 300, used 300".
--
-- These policies are scoped to the caller's OWN row, which is the only thing
-- the metering helpers ever write (`consumeQuota(db, user.id, ...)`). Clients
-- still cannot read or forge anyone else's usage, and `GET /billing/usage`
-- remains the only read surface.
--
-- Every `create policy` below is preceded by `drop policy ... if exists`.
-- This file is applied AFTER the numbered migrations, and several of these
-- policies are also (re-)created by 0019/0021 — so a bare `create policy`
-- aborted the whole file with `policy "…" for table "…" already exists` and
-- left the rest of the grants unapplied. DDL is not idempotent in Postgres, so
-- re-creating is the only way to make a repeat-safe grant.
alter table subscriptions enable row level security;
drop policy if exists subscriptions_select_own on subscriptions;
create policy subscriptions_select_own on subscriptions for select using (user_id = app_current_user_id());
-- No insert/update policy: only the SECURITY DEFINER subscription functions
-- below (owned by choply_rls_definer) may write, and they check ownership.
drop policy if exists subscriptions_insert_webhook on subscriptions;
drop policy if exists subscriptions_update_webhook on subscriptions;

alter table usage_counters enable row level security;
drop policy if exists usage_counters_select_own on usage_counters;
create policy usage_counters_select_own on usage_counters for select using (user_id = app_current_user_id());
drop policy if exists usage_counters_insert_own on usage_counters;
create policy usage_counters_insert_own on usage_counters for insert with check (user_id = app_current_user_id());
drop policy if exists usage_counters_update_own on usage_counters;
create policy usage_counters_update_own on usage_counters for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());

alter table billing_events enable row level security;
-- No client-facing policy at all: the ledger holds full provider payloads and
-- is written/read only by the webhook handlers and the invoice route through
-- the definer functions below (or by the service role).
drop policy if exists billing_events_insert_webhook on billing_events;
drop policy if exists billing_events_select_webhook on billing_events;

-- addon_purchases is a BILLING table, not a moderation one. It was previously
-- grouped with the deny-all moderation tables, which under FORCE RLS meant
-- POST /billing/addons could never insert and GET /billing/invoices always
-- matched zero rows. Owner-scoped, append-only: no user-facing update/delete.
-- (Migration 0021 re-applies these for databases deployed before the fix.)
alter table addon_purchases enable row level security;
drop policy if exists addon_purchases_select_own on addon_purchases;
create policy addon_purchases_select_own on addon_purchases
  for select using (user_id = app_current_user_id());
drop policy if exists addon_purchases_insert_own on addon_purchases;
create policy addon_purchases_insert_own on addon_purchases
  for insert with check (user_id = app_current_user_id());

-- Moderation reports: a user may file a report about community content but can
-- never list or alter the moderation queue — that surface belongs to the
-- platform (service role) per docs/05 §16 (FR-12.4).
-- RLS enabled with NO policies: clients are denied every direct verb. The only
-- supported way to file a report is public.submit_report() (migration 0018), a
-- SECURITY DEFINER function that takes reporter_id from app_current_user_id()
-- and nothing from caller input. See that migration for why the equivalent
-- INSERT policy was not used.
alter table reports enable row level security;

-- Plan catalog is public reference data (pricing page renders from it).
alter table plans enable row level security;
drop policy if exists plans_select_all on plans;
create policy plans_select_all on plans for select using (true);

-- eval_history — service role only (admin internal dashboard reads via service role).
alter table eval_history enable row level security;
revoke all on eval_history from authenticated;

-- ── Billing definer surface ────────────────────────────────────────────────
-- Provider webhooks and the invoice route run with NO caller identity (the
-- request is authenticated by a provider signature, not a user JWT), so they
-- cannot pass the owner policies above. These SECURITY DEFINER functions are
-- the only writes/reads they get, and each one is narrow:
--   * ledger_record_billing_event: append-only dedupe insert, returns whether
--     this delivery is the first one.
--   * billing_event_owned_by_caller: the invoice route's ledger lookup, which
--     additionally requires the event to belong to the caller (via the
--     subscription or add-on purchase it paid for) so run ids are not an
--     enumeration oracle.
--   * upsert_subscription_webhook: provider-driven insert/update that refuses
--     to write a row for a user_id the provider did not resolve.
-- EXECUTE is granted to app_user only because it is the sole login the API has;
-- ownership is enforced inside each function, not by the grant.
create or replace function public.ledger_record_billing_event(
  p_rail text, p_rail_event_id text, p_payload jsonb
) returns table (id uuid, inserted boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.billing_events (rail, rail_event_id, payload)
  values (p_rail, p_rail_event_id, p_payload)
  on conflict (rail_event_id) do nothing
  returning billing_events.id into v_id;

  if v_id is not null then
    return query select v_id, true;
  else
    return query select be.id, false from public.billing_events be
      where be.rail_event_id = p_rail_event_id;
  end if;
end;
$$;

create or replace function public.billing_event_owned_by_caller(p_rail_event_id text)
returns table (id uuid, rail text, rail_event_id text, payload jsonb)
language sql
stable
security definer
set search_path = public
as $$
  select be.id, be.rail, be.rail_event_id, be.payload
  from public.billing_events be
  where be.rail_event_id = p_rail_event_id
    and app_current_user_id() is not null
    and (
      exists (
        select 1 from public.subscriptions sub
        where sub.user_id = app_current_user_id()
          and (
            sub.rail_subscription_id = be.rail_event_id
            or (be.payload #>> '{payload,payment,entity,notes,userId}') = sub.user_id::text
            or (be.payload #>> '{payload,subscription,entity,notes,userId}') = sub.user_id::text
          )
      )
      or exists (
        -- addon_purchases.provider_reference only exists after migration 0021;
        -- to_regclass keeps this function creatable on an older database (the
        -- abbreviated test harness) instead of aborting the whole RLS apply.
        select 1 from public.addon_purchases ap
        where to_regclass('public.addon_purchases') is not null
          and ap.user_id = app_current_user_id()
          and ap.provider_reference = be.rail_event_id
      )
    )
  limit 1;
$$;

create or replace function public.upsert_subscription_webhook(
  p_user_id uuid,
  p_plan_tier text,
  p_rail text,
  p_status text,
  p_term text,
  p_current_period_end timestamptz,
  p_rail_subscription_id text,
  p_cancel_at_period_end boolean,
  p_grace_period_ends_at timestamptz default null,
  p_grace_reminder_sent_at timestamptz default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'user_id is required';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'unknown user';
  end if;

  select s.id into v_id from public.subscriptions s
    where s.user_id = p_user_id and s.rail = p_rail
    order by s.created_at desc limit 1;

  if v_id is not null then
    update public.subscriptions set
      plan_tier = p_plan_tier,
      status = p_status,
      term = p_term,
      current_period_end = p_current_period_end,
      rail_subscription_id = coalesce(p_rail_subscription_id, rail_subscription_id),
      cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
      grace_period_ends_at = p_grace_period_ends_at,
      grace_reminder_sent_at = p_grace_reminder_sent_at,
      updated_at = now()
    where id = v_id;
    return v_id;
  end if;

  insert into public.subscriptions
    (user_id, plan_tier, rail, status, term, current_period_end, rail_subscription_id,
     cancel_at_period_end, grace_period_ends_at, grace_reminder_sent_at)
  values
    (p_user_id, p_plan_tier, p_rail, p_status, p_term, p_current_period_end, p_rail_subscription_id,
     coalesce(p_cancel_at_period_end, false), p_grace_period_ends_at, p_grace_reminder_sent_at)
  returning id into v_id;
  return v_id;
end;
$$;

-- Functions are owned by the definer role that already owns the RLS helpers
-- (it has BYPASSRLS); the API login may execute but never owns them.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'choply_rls_definer') then
    execute 'alter function public.ledger_record_billing_event(text, text, jsonb) owner to choply_rls_definer';
    execute 'alter function public.billing_event_owned_by_caller(text) owner to choply_rls_definer';
    execute 'alter function public.upsert_subscription_webhook(uuid, text, text, text, text, timestamptz, text, boolean, timestamptz, timestamptz) owner to choply_rls_definer';
  end if;
end $$;

revoke all on function public.ledger_record_billing_event(text, text, jsonb) from public;
revoke all on function public.billing_event_owned_by_caller(text) from public;
revoke all on function public.upsert_subscription_webhook(uuid, text, text, text, text, timestamptz, text, boolean, timestamptz, timestamptz) from public;
grant execute on function public.ledger_record_billing_event(text, text, jsonb) to app_user;
grant execute on function public.billing_event_owned_by_caller(text) to app_user;
grant execute on function public.upsert_subscription_webhook(uuid, text, text, text, text, timestamptz, text, boolean, timestamptz, timestamptz) to app_user;

-- Provider-driven status transition (RevenueCat cancellation/expiration,
-- Razorpay refunds, user-requested cancellation). Touches only the newest row
-- of the given (user, rail) pair and only its status/cancel fields.
create or replace function public.transition_subscription_webhook(
  p_user_id uuid,
  p_rail text,
  p_status text,
  p_current_period_end timestamptz default null,
  p_cancel_at_period_end boolean default null
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_user_id is null then
    raise exception 'user_id is required';
  end if;
  update public.subscriptions s set
    status = p_status,
    current_period_end = coalesce(p_current_period_end, s.current_period_end),
    cancel_at_period_end = coalesce(p_cancel_at_period_end, s.cancel_at_period_end),
    grace_period_ends_at = null,
    grace_reminder_sent_at = null,
    updated_at = now()
  where s.id = (
    select id from public.subscriptions
    where user_id = p_user_id and rail = p_rail
    order by created_at desc limit 1
  );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'choply_rls_definer') then
    execute 'alter function public.transition_subscription_webhook(uuid, text, text, timestamptz, boolean) owner to choply_rls_definer';
  end if;
end $$;
revoke all on function public.transition_subscription_webhook(uuid, text, text, timestamptz, boolean) from public;
grant execute on function public.transition_subscription_webhook(uuid, text, text, timestamptz, boolean) to app_user;
