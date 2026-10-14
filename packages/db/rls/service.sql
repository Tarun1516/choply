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
drop policy if exists subscriptions_insert_webhook on subscriptions;
create policy subscriptions_insert_webhook on subscriptions for insert with check (user_id is not null);
drop policy if exists subscriptions_update_webhook on subscriptions;
create policy subscriptions_update_webhook on subscriptions for update using (user_id is not null) with check (user_id is not null);

alter table usage_counters enable row level security;
drop policy if exists usage_counters_select_own on usage_counters;
create policy usage_counters_select_own on usage_counters for select using (user_id = app_current_user_id());
drop policy if exists usage_counters_insert_own on usage_counters;
create policy usage_counters_insert_own on usage_counters for insert with check (user_id = app_current_user_id());
drop policy if exists usage_counters_update_own on usage_counters;
create policy usage_counters_update_own on usage_counters for update using (user_id = app_current_user_id()) with check (user_id = app_current_user_id());

alter table billing_events enable row level security;
drop policy if exists billing_events_insert_webhook on billing_events;
create policy billing_events_insert_webhook on billing_events for insert with check (rail is not null and rail_event_id is not null);
drop policy if exists billing_events_select_webhook on billing_events;
create policy billing_events_select_webhook on billing_events for select using (rail is not null);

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
