-- 0047 — creator economy: paid channels and subscriptions.
--
--   subscription_plans      a paid channel's tiers (price, interval, trial)
--   channel_subscriptions   one cook's subscription to one channel
--   subscription_payments   the money ledger, one row per captured payment:
--                           amount = platform + gateway + creator (to the paisa)
--   creator_payouts         what a creator is owed / has been paid (manual v1)
--   channels.paid           access to the channel requires a subscription
--
-- Decided terms (2026-12-15): the user pays the sticker price; Choply keeps
-- 10% and the ~2% gateway fee is deducted; the creator receives the rest
-- (200 → 20 + 4 → 176). The split is computed by @choply/shared
-- splitCreatorPayment and stored here, never recomputed from a stale rate.

ALTER TABLE channels ADD COLUMN IF NOT EXISTS paid boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  channel_id uuid NOT NULL REFERENCES channels(id),
  creator_id uuid NOT NULL REFERENCES creator_profiles(id),
  name text NOT NULL,
  price_minor integer NOT NULL,
  fee_bps integer NOT NULL DEFAULT 1000,
  gateway_bps integer NOT NULL DEFAULT 200,
  interval varchar(10) NOT NULL DEFAULT 'month',
  trial_days integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS subscription_plans_channel_idx ON subscription_plans (channel_id);

CREATE TABLE IF NOT EXISTS channel_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  plan_id uuid NOT NULL REFERENCES subscription_plans(id),
  channel_id uuid NOT NULL REFERENCES channels(id),
  subscriber_id uuid NOT NULL REFERENCES profiles(id),
  status varchar(12) NOT NULL DEFAULT 'active',
  provider varchar(12) NOT NULL DEFAULT 'razorpay',
  provider_ref text UNIQUE,
  current_period_end timestamp with time zone NOT NULL,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  trial_ends_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT channel_subscriptions_pair UNIQUE (channel_id, subscriber_id)
);
CREATE INDEX IF NOT EXISTS channel_subscriptions_subscriber_idx ON channel_subscriptions (subscriber_id, status);

CREATE TABLE IF NOT EXISTS subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  subscription_id uuid NOT NULL REFERENCES channel_subscriptions(id),
  amount_minor integer NOT NULL,
  platform_share_minor integer NOT NULL,
  gateway_fee_minor integer NOT NULL,
  gateway_fee_actual_minor integer,
  creator_share_minor integer NOT NULL,
  provider_payment_id text UNIQUE,
  status varchar(10) NOT NULL DEFAULT 'paid',
  paid_at timestamp with time zone DEFAULT now() NOT NULL,
  -- The ledger must balance: this is the invariant the payout depends on.
  CONSTRAINT subscription_payments_balance CHECK (
    platform_share_minor + gateway_fee_minor + creator_share_minor = amount_minor
  )
);

CREATE TABLE IF NOT EXISTS creator_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  creator_id uuid NOT NULL REFERENCES creator_profiles(id),
  period_start timestamp with time zone NOT NULL,
  period_end timestamp with time zone NOT NULL,
  amount_minor integer NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'pending',
  paid_at timestamp with time zone,
  reference text
);

ALTER TABLE subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE creator_payouts ENABLE ROW LEVEL SECURITY;

-- Plans: anyone who can see the channel can see its prices (that is the shop
-- window); only the channel owner writes them.
DROP POLICY IF EXISTS subscription_plans_select ON subscription_plans;
CREATE POLICY subscription_plans_select ON subscription_plans FOR SELECT
  USING (can_view_channel(channel_id) OR EXISTS (SELECT 1 FROM channels c WHERE c.id = subscription_plans.channel_id AND c.visibility = 'public'));
DROP POLICY IF EXISTS subscription_plans_write ON subscription_plans;
CREATE POLICY subscription_plans_write ON subscription_plans FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM channels c WHERE c.id = subscription_plans.channel_id AND c.owner_id = app_current_user_id()));
DROP POLICY IF EXISTS subscription_plans_update ON subscription_plans;
CREATE POLICY subscription_plans_update ON subscription_plans FOR UPDATE
  USING (EXISTS (SELECT 1 FROM channels c WHERE c.id = subscription_plans.channel_id AND c.owner_id = app_current_user_id()));

-- Subscriptions: the subscriber sees their own; the channel owner sees who
-- subscribed (they need counts and churn). Writes go through the API's
-- server-side checkout path (privileged), never a client insert.
DROP POLICY IF EXISTS channel_subscriptions_select ON channel_subscriptions;
CREATE POLICY channel_subscriptions_select ON channel_subscriptions FOR SELECT
  USING (
    subscriber_id = app_current_user_id()
    OR EXISTS (SELECT 1 FROM channels c WHERE c.id = channel_subscriptions.channel_id AND c.owner_id = app_current_user_id())
  );

-- Payments: visible to the subscriber and the channel owner (their payout).
DROP POLICY IF EXISTS subscription_payments_select ON subscription_payments;
CREATE POLICY subscription_payments_select ON subscription_payments FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM channel_subscriptions cs
    JOIN channels c ON c.id = cs.channel_id
    WHERE cs.id = subscription_payments.subscription_id
      AND (cs.subscriber_id = app_current_user_id() OR c.owner_id = app_current_user_id())
  ));

-- Payouts: the creator sees their own.
DROP POLICY IF EXISTS creator_payouts_select ON creator_payouts;
CREATE POLICY creator_payouts_select ON creator_payouts FOR SELECT
  USING (EXISTS (SELECT 1 FROM creator_profiles cp WHERE cp.id = creator_payouts.creator_id AND cp.user_id = app_current_user_id()));