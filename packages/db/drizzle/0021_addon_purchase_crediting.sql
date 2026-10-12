-- 0021_addon_purchase_crediting.sql
--
-- The `extra_workspace` add-on was priced at ₹2,499/mo and charged, but
-- `creditAddon()` (apps/api/src/services/billingService.ts) had no branch for
-- it: minutes = 0, it was not 'extra_seat', it was not 'priority_voice', so
-- the function wrote a ledger row and returned `applied: {}`. The buyer paid
-- and received nothing.
--
-- Two more defects in the same path, all fixed here or in code alongside:
--
--   1. `addon_purchases` had RLS enabled with ZERO policies — it had been
--      filed with the moderation deny-all tables, but it is a *billing* table.
--      Under FORCE ROW LEVEL SECURITY (0019/0020) that means:
--        * `POST /billing/addons` INSERT failed  -> add-ons were unpurchasable
--        * `GET  /billing/invoices` matched nothing -> every invoice list was
--          silently empty
--      Owner-scoped policies are added below.
--
--   2. `creditAddon()` returned `addonPurchaseId: addonId` (the string
--      'extra_workspace') instead of the row uuid, and
--      `GET /billing/invoice/:runId` compares that value against the `uuid`
--      `addon_purchases.id` column. Fixed in code.
--
--   3. The INSERT had no idempotency guard and the provider reference was
--      ignored (`_providerReference`), so a replayed request double-charged
--      and double-credited. `provider_reference` + a partial unique index make
--      the credit exactly-once per purchase.

-- ── 1. Provider reference for idempotency ─────────────────────────────────
alter table addon_purchases add column if not exists provider_reference text;

-- One credit per (user, add-on, provider reference). Partial, because
-- revenuecat lookups that fall through to the webhook ledger legitimately
-- arrive with no reference and must not all collide on NULL.
create unique index if not exists addon_purchases_provider_ref_uniq
  on addon_purchases (user_id, addon, provider_reference)
  where provider_reference is not null;

-- ── 2. Owner-scoped RLS (was deny-all, which broke purchase + invoices) ────
-- The canonical definitions live in rls/service.sql and are applied to fresh
-- databases by the RLS bootstrap. Postgres has no `create policy if not exists`,
-- so drop first: this is a no-op on a database that already has them and a
-- repair on one that does not.
drop policy if exists addon_purchases_select_own on addon_purchases;
drop policy if exists addon_purchases_insert_own on addon_purchases;

create policy addon_purchases_select_own on addon_purchases
  for select using (user_id = app_current_user_id());

create policy addon_purchases_insert_own on addon_purchases
  for insert with check (user_id = app_current_user_id());

-- The ledger is an append-only billing record: no user-facing update/delete.
-- Cancellations/refunds are provider-webhook events, not client verbs.

-- ── 3. Extra-workspace allowance ───────────────────────────────────────────
-- Carried on usage_counters.extra so it shares the monthly reset boundary with
-- the other add-on balances (addon_minutes_balance). Declared here so the
-- column is typed rather than an ad-hoc jsonb key.
--
-- `POST /workspaces` (apps/api/src/routes/workspaces.ts) consumes one unit of
-- this balance when the plan's `canCreateWorkspace` flag is false. Pairs with
-- `extra_workspace` purchase crediting in billingService.creditAddon().
comment on column usage_counters.extra is
  'Ad-hoc plan balances. extraWorkspaces: integer, decremented when a workspace is created on a plan without canCreateWorkspace.';

-- Backfill: any already-charged extra_workspace purchase was never credited,
-- so give those buyers what they paid for. Bounded by the number of rows so a
-- pathological table cannot mint unbounded workspaces.
update usage_counters
   set extra = jsonb_set(
         coalesce(extra, '{}'::jsonb),
         '{extraWorkspaces}',
         to_jsonb(coalesce((select count(*) from addon_purchases ap
                              where ap.user_id = usage_counters.user_id
                                and ap.addon = 'extra_workspace'
                                and ap.status = 'active'), 0)),
         true)
 where exists (select 1 from addon_purchases ap
                 where ap.user_id = usage_counters.user_id
                   and ap.addon = 'extra_workspace'
                   and ap.status = 'active');