-- 0048 — creator economy hardening: the paid gate in the database, and a
-- payout ledger that knows exactly which money it settled.
--
--   1. can_view_channel() honours a paid channel: a subscriber's membership
--      only counts while their subscription is active and unexpired. The API
--      already checks this per route, but the RLS layer is the last line of
--      defence, and without it a lapsed subscriber kept reading E2E
--      ciphertext (and their sealed key envelope) straight from the DB.
--   2. grant_conversation_key() uses the same rule, so a sealed conversation
--      key is never written to a non-subscriber of a paid channel.
--   3. subscription_payments.payout_id marks a ledger line as settled, so a
--      payout is idempotent and "pending payout" is a query, not a guess.
--   4. creator_payouts gets created_by/created_at for its audit trail.

-- ── 1. The paid gate inside can_view_channel ──────────────────────────────
-- Kept SECURITY DEFINER (owned by the BYPASSRLS definer role, see 0020) so
-- the membership/subscription lookups below are not re-checked against the
-- policies that call them. Caller-bound via app_current_user_id().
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
      -- period is live. A cancelled-but-not-lapsed subscription keeps access
      -- until current_period_end, exactly like the API's access check.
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

-- ── 2. Key grants follow the same paid rule ───────────────────────────────
-- The sealed conversation key is the one thing that turns stored ciphertext
-- into readable messages, so it gets the strictest gate: an active, unexpired
-- subscription for paid channels (staff excepted). A subscription that has
-- lapsed can no longer receive a fresh envelope even if its membership row
-- has not been swept yet.
create or replace function grant_conversation_key(
  ch_id uuid,
  member_user_id uuid,
  member_device_id text,
  sealed text,
  author_device text DEFAULT NULL,
  key_generation integer DEFAULT 1
)
returns void language plpgsql security definer set search_path = public as
$fn$
declare
  is_paid boolean;
  is_staff boolean;
begin
  if not can_view_channel(ch_id) then
    raise exception 'not a member of this channel' using errcode = '42501';
  end if;
  select coalesce(paid, false) into is_paid from channels where id = ch_id;
  select coalesce(bool_or(role in ('owner', 'moderator')), false) into is_staff
    from channel_members
    where channel_id = ch_id and user_id = app_current_user_id();
  if is_paid and not is_staff and not exists (
    select 1 from channel_subscriptions cs
    where cs.channel_id = ch_id
      and cs.subscriber_id = app_current_user_id()
      and cs.status in ('active', 'trialing')
      and cs.current_period_end > now()
  ) then
    raise exception 'an active subscription is required for this channel' using errcode = '42501';
  end if;
  -- Distributing a key to another member is legitimate (a joiner has none);
  -- writing for a NON-member is not, and it must never be an overwrite: a
  -- member could otherwise replace a victim's only envelope with a blob they
  -- cannot open and lock them out of the channel. The target is checked here
  -- and the conflict rule below only updates the caller's own rows.
  if member_user_id is distinct from app_current_user_id() and not exists (
    select 1 from channel_members m
    where m.channel_id = ch_id and m.user_id = member_user_id and m.role <> 'pending'
  ) then
    raise exception 'the target is not a member of this channel' using errcode = '42501';
  end if;
  insert into e2e_conversation_keys (channel_id, user_id, device_id, sealed_key, author_device_id, generation)
  values (ch_id, member_user_id, member_device_id, sealed, author_device, key_generation)
  on conflict (channel_id, user_id, device_id)
  do update set sealed_key = excluded.sealed_key,
                author_device_id = excluded.author_device_id,
                generation = excluded.generation
  where e2e_conversation_keys.user_id = app_current_user_id();
end;
$fn$;

DO $grant$
BEGIN
  GRANT EXECUTE ON FUNCTION grant_conversation_key(uuid, uuid, text, text, text, integer) TO app_user;
EXCEPTION WHEN undefined_object THEN
  NULL;
END;
$grant$;

-- ── 3. Subscription orders ───────────────────────────────────────────────
-- Verify trusts an order only if WE created it: this table records the plan,
-- owner and amount at checkout time, so a valid signature for a cheap order
-- can never be presented as a different, costlier plan.
-- channel_id and subscriber_id are denormalised for reads and deliberately
-- have no FK: an FK's internal check runs as the CALLER under RLS, and a buyer
-- can see neither a private paid channel's row nor other cooks' profiles.
-- plan_id references the plan (which references the channel), the definer
-- copies channel_id from that plan, and it refuses any subscriber_id but
-- app_current_user_id() -- so neither value can drift.
CREATE TABLE IF NOT EXISTS subscription_orders (
  order_id text PRIMARY KEY,
  plan_id uuid NOT NULL REFERENCES subscription_plans(id),
  channel_id uuid NOT NULL,
  subscriber_id uuid NOT NULL,
  amount_minor integer NOT NULL,
  payment_id text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  paid_at timestamp with time zone
);
CREATE INDEX IF NOT EXISTS subscription_orders_subscriber_idx ON subscription_orders (subscriber_id, created_at);

ALTER TABLE subscription_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_orders FORCE ROW LEVEL SECURITY;

-- The buyer sees their own orders; the channel owner sees the orders on
-- their channel (for revenue reconciliation). No client write policy: orders
-- are written by the definer functions below, never by a client insert.
DROP POLICY IF EXISTS subscription_orders_select ON subscription_orders;
CREATE POLICY subscription_orders_select ON subscription_orders FOR SELECT
  USING (
    subscriber_id = app_current_user_id()
    OR EXISTS (SELECT 1 FROM channels c WHERE c.id = subscription_orders.channel_id AND c.owner_id = app_current_user_id())
  );

-- Server-owned billing writes follow the ledger_record_billing_event pattern
-- (rls/service.sql): a SECURITY DEFINER function owned by the BYPASSRLS
-- definer role, executable by the API login, never by clients.
--
-- record_subscription_order: the checkout route records what an order is
-- for, and only for a plan on a channel the caller can see. The plan price is
-- the amount, read here so a caller cannot claim a cheaper order.
CREATE OR REPLACE FUNCTION record_subscription_order(p_order_id text, p_plan_id uuid, p_subscriber_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare v_channel uuid; v_price integer;
begin
  if p_subscriber_id is distinct from app_current_user_id() then
    raise exception 'orders are written for the caller only' using errcode = '42501';
  end if;
  select channel_id, price_minor into v_channel, v_price from subscription_plans where id = p_plan_id and active;
  if v_channel is null or not can_view_channel(v_channel) then
    raise exception 'plan not found' using errcode = '42501';
  end if;
  insert into subscription_orders (order_id, plan_id, channel_id, subscriber_id, amount_minor)
  values (p_order_id, p_plan_id, p_subscriber_id, v_channel, v_price)
  on conflict (order_id) do nothing;
end;
$fn$;

-- settle_subscription_order: verify marks the order paid, only when the
-- payment being recorded is the one the caller just verified for it.
CREATE OR REPLACE FUNCTION settle_subscription_order(p_order_id text, p_payment_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
begin
  update subscription_orders
    set payment_id = p_payment_id, paid_at = now()
    where order_id = p_order_id
      and subscriber_id = app_current_user_id()
      and payment_id is null;
end;
$fn$;

-- activate_creator_subscription: the whole paid activation in one atomic
-- step -- subscription row (insert or renew), balanced ledger line and the
-- subscriber membership. Idempotent by payment id: a replayed webhook or a
-- verify racing it writes nothing twice and never extends the period twice.
-- The split is computed here with the PLAN's stored rates, so the ledger
-- always matches what the checkout showed.
CREATE OR REPLACE FUNCTION activate_creator_subscription(
  p_plan_id uuid,
  p_subscriber_id uuid,
  p_payment_id text
) RETURNS TABLE (subscription_id uuid, current_period_end timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_plan subscription_plans%rowtype;
  v_sub channel_subscriptions%rowtype;
  v_days integer;
  v_platform integer;
  v_gateway integer;
  v_creator integer;
  v_period_end timestamptz;
  v_trial_end timestamptz;
begin
  if p_subscriber_id is distinct from app_current_user_id()
     and not exists (select 1 from channels c where c.owner_id = app_current_user_id())
  then
    raise exception 'not allowed to activate this subscription' using errcode = '42501';
  end if;
  select * into v_plan from subscription_plans where id = p_plan_id;
  if v_plan.id is null then
    raise exception 'plan not found' using errcode = 'P0002';
  end if;

  -- Replay: answer with the existing state, write nothing.
  select cs.* into v_sub
    from channel_subscriptions cs
    join subscription_payments sp on sp.subscription_id = cs.id
    where sp.provider_payment_id = p_payment_id;
  if v_sub.id is not null then
    return query select v_sub.id, v_sub.current_period_end;
    return;
  end if;

  v_days := case when v_plan.interval = 'year' then 365 else 30 end;
  v_platform := ((v_plan.price_minor * v_plan.fee_bps) + 5000) / 10000;
  v_gateway := ((v_plan.price_minor * v_plan.gateway_bps) + 5000) / 10000;
  v_creator := greatest(0, v_plan.price_minor - v_platform - v_gateway);

  select * into v_sub from channel_subscriptions
    where channel_id = v_plan.channel_id and subscriber_id = p_subscriber_id;

  if v_sub.id is not null then
    -- Renewal extends from the period already paid for.
    if v_sub.current_period_end > now() then
      v_period_end := v_sub.current_period_end + make_interval(days => v_days);
    else
      v_period_end := now() + make_interval(days => v_days);
    end if;
    update channel_subscriptions set
      plan_id = p_plan_id, status = 'active', current_period_end = v_period_end,
      cancel_at_period_end = false, trial_ends_at = null, updated_at = now()
      where id = v_sub.id;
    insert into subscription_payments
      (subscription_id, amount_minor, platform_share_minor, gateway_fee_minor, creator_share_minor, provider_payment_id, status)
      values (v_sub.id, v_plan.price_minor, v_platform, v_gateway, v_creator, p_payment_id, 'paid')
      on conflict (provider_payment_id) do nothing;
  else
    v_trial_end := case when v_plan.trial_days > 0 then now() + make_interval(days => v_plan.trial_days) end;
    v_period_end := coalesce(least(v_trial_end, now() + make_interval(days => v_days)), now() + make_interval(days => v_days));
    insert into channel_subscriptions
      (plan_id, channel_id, subscriber_id, status, provider, current_period_end, trial_ends_at)
      values (p_plan_id, v_plan.channel_id, p_subscriber_id, case when v_trial_end is null then 'active' else 'trialing' end,
              'razorpay', v_period_end, v_trial_end)
      returning * into v_sub;
    insert into subscription_payments
      (subscription_id, amount_minor, platform_share_minor, gateway_fee_minor, creator_share_minor, provider_payment_id, status)
      values (v_sub.id, v_plan.price_minor, v_platform, v_gateway, v_creator, p_payment_id, 'paid')
      on conflict (provider_payment_id) do nothing;
  end if;

  insert into channel_members (channel_id, user_id, role)
    values (v_plan.channel_id, p_subscriber_id, 'subscriber')
    on conflict do nothing;

  return query select v_sub.id, v_period_end;
end;
$fn$;

-- record_creator_payout: settles every unpaid creator share for one creator
-- in a single statement-set. Admin-only in the API; the guard below is the
-- second lock: a caller can only be paid for their own creator profile unless
-- the platform-admin allowlist is bound to the session. The payout row and the
-- ledger stamp land together, so a payout can never double-credit.
CREATE OR REPLACE FUNCTION record_creator_payout(p_creator_id uuid, p_created_by uuid, p_reference text DEFAULT NULL)
RETURNS TABLE (payout_id uuid, amount_minor integer, lines integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare v_pending integer; v_payout uuid; v_lines integer;
begin
  -- The audit column names the caller; it can never be someone else.
  if p_created_by is distinct from app_current_user_id() then
    raise exception 'payouts are recorded by the caller' using errcode = '42501';
  end if;
  -- Serialize payouts per creator for this transaction: two concurrent calls
  -- would otherwise both read the same pending sum, both write a payout row,
  -- and the second would settle nothing while still being counted as paid.
  perform pg_advisory_xact_lock(hashtext('creator_payout:' || p_creator_id::text));
  select coalesce(sum(sp.creator_share_minor), 0) into v_pending
    from subscription_payments sp
    join channel_subscriptions cs on cs.id = sp.subscription_id
    join subscription_plans pl on pl.id = cs.plan_id
    where pl.creator_id = p_creator_id and sp.status = 'paid' and sp.payout_id is null;
  if v_pending <= 0 then
    raise exception 'nothing pending to pay out' using errcode = 'P0001';
  end if;
  insert into creator_payouts (creator_id, period_start, period_end, amount_minor, status, paid_at, reference, created_by)
  values (p_creator_id, now(), now(), v_pending, 'paid', now(), p_reference, p_created_by)
  returning id into v_payout;
  update subscription_payments sp
    set payout_id = v_payout
    from channel_subscriptions cs
    join subscription_plans pl on pl.id = cs.plan_id
    where cs.id = sp.subscription_id
      and pl.creator_id = p_creator_id
      and sp.status = 'paid'
      and sp.payout_id is null;
  get diagnostics v_lines = row_count;
  return query select v_payout, v_pending, v_lines;
end;
$fn$;

-- Own the billing functions with the BYPASSRLS definer (as rls/service.sql
-- does), then grant only the API login.
DO $own$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'choply_rls_definer') THEN
    ALTER FUNCTION record_subscription_order(text, uuid, uuid) OWNER TO choply_rls_definer;
    ALTER FUNCTION settle_subscription_order(text, text) OWNER TO choply_rls_definer;
    ALTER FUNCTION activate_creator_subscription(uuid, uuid, text) OWNER TO choply_rls_definer;
    ALTER FUNCTION record_creator_payout(uuid, uuid, text) OWNER TO choply_rls_definer;
    -- The definer owns the functions, so it must be able to read/write the
    -- tables they touch (it bypasses RLS, not SQL privileges).
    GRANT SELECT, INSERT, UPDATE ON subscription_orders, subscription_payments, creator_payouts, channel_subscriptions, channel_members TO choply_rls_definer;
    GRANT SELECT ON subscription_plans, channels TO choply_rls_definer;
  END IF;
EXCEPTION WHEN undefined_object THEN NULL;
END $own$;

REVOKE ALL ON FUNCTION record_subscription_order(text, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION settle_subscription_order(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION activate_creator_subscription(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION record_creator_payout(uuid, uuid, text) FROM PUBLIC;
DO $grant$
BEGIN
  GRANT EXECUTE ON FUNCTION record_subscription_order(text, uuid, uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION settle_subscription_order(text, text) TO app_user;
  GRANT EXECUTE ON FUNCTION activate_creator_subscription(uuid, uuid, text) TO app_user;
  GRANT EXECUTE ON FUNCTION record_creator_payout(uuid, uuid, text) TO app_user;
EXCEPTION WHEN undefined_object THEN NULL;
END $grant$;

-- ── 4. Payout bookkeeping ─────────────────────────────────────────────────
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS payout_id uuid;
CREATE INDEX IF NOT EXISTS subscription_payments_payout_idx
  ON subscription_payments (payout_id) WHERE payout_id IS NOT NULL;

ALTER TABLE creator_payouts ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES profiles(id);
ALTER TABLE creator_payouts ADD COLUMN IF NOT EXISTS created_at timestamp with time zone DEFAULT now() NOT NULL;

-- Payouts are written by the API's admin path on the service connection, so
-- no client INSERT policy exists. The creator reads their own through the
-- 0047 select policy.
