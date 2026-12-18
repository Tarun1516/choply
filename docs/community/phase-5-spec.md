# Phase 5 spec: creator economy (paid channels)

> Executed from `community_features.md` §6 Phase 5, with the pricing terms
> decided by the user on 2026-12-15:
>
> * **User pays ₹200** (the creator's sticker price)
> * **Choply keeps 10%** (₹20)
> * **Payment-gateway fee ~2%** is also deducted (₹4)
> * **Creator receives ₹176**
>
> Checkout is **Razorpay**.

## The split, exactly

```
amount_paid        = plan.price_minor              (20000 paise)
platform_fee       = round(amount_paid * fee_bps / 10000)      (2000 paise, 10%)
gateway_fee        = round(amount_paid * gateway_bps / 10000)  (400 paise, 2%)
creator_share      = amount_paid - platform_fee - gateway_fee  (17600 paise)
```
Invariant, asserted in tests: `creator_share + platform_fee + gateway_fee = amount_paid`.

Notes that keep this honest:
- The gateway rate is an ESTIMATE at capture: Razorpay's real fee varies by
  instrument (card/UPI/netbanking) and GST may apply to it. `subscription_payments`
  records the estimate and a `gateway_fee_actual_minor` column is reconciled
  from the provider's settlement data later, so a creator payout is never
  silently wrong.
- `fee_bps` (1000 = 10%) and `gateway_bps` (200 = 2%) live on the plan, defaulted
  from `creator_profiles.fee_bps` and an env default, so changing the rate is
  data, not code.
- The checkout screen MUST itemize: "Creator subscription ₹200 + Choply fee →
  you pay ₹200; creator receives ₹176". The user pays exactly the sticker price;
  the fees come out of it.

## Product behavior

- A creator (approved `creator_profiles` row) makes a channel **paid** by
  creating one or more plans on it.
- A plan: name, price, interval (month/year), trial days, active.
- A non-subscriber sees the channel locked: name, description, member count and
  a "Subscribe" action; no messages.
- Subscribing: Razorpay order → checkout → payment verification (signature) →
  `channel_subscriptions` active + a `channel_members` row (role
  `subscriber`) + the conversation key is granted.
- Cancelling: `cancel_at_period_end`; access ends at `current_period_end`,
  membership and sealed keys are removed then.
- The creator dashboard shows MRR, active subscribers, churn for the month,
  and the upcoming payout (sum of creator shares not yet paid out).
- Payouts stay MANUAL in v1 (existing schema decision): the ledger records
  what is owed; an admin marks a payout paid.

## API
```
POST /channels/:id/plans        { name, priceMinor, interval, trialDays? }   creator/owner
GET  /channels/:id/plans                                                   anyone who can see the channel
PATCH /channels/:id/plans/:planId { active?, name?, priceMinor? }           creator
POST /subscriptions/checkout   { planId } -> { orderId, amountMinor, keyId, itemization }
POST /subscriptions/verify     { razorpayPaymentId, razorpayOrderId, razorpaySignature }
POST /subscriptions/:id/cancel
GET  /subscriptions/me        my subscriptions
GET  /channels/:id/subscription   my access state for a channel (locked/active)
GET  /creator/me/dashboard    { mrrMinor, activeSubscribers, churnedThisMonth, pendingPayoutMinor }
GET  /creator/me/payouts
```
The Razorpay webhook (`payment.captured`) reconciles a subscription when the
client never returns (verify is the fast path; the webhook is the durable one).

## Data
Migration `0047_creator_subscriptions.sql`:
- `subscription_plans(id, channel_id, creator_id, name, price_minor, fee_bps,
  gateway_bps, interval, trial_days, active, created_at)`
- `channel_subscriptions(id, plan_id, channel_id, subscriber_id, status,
  provider, provider_ref unique, current_period_end, cancel_at_period_end,
  trial_ends_at, created_at, updated_at)` unique `(channel_id, subscriber_id)`
- `subscription_payments(id, subscription_id, amount_minor, platform_share_minor,
  gateway_fee_minor, gateway_fee_actual_minor, creator_share_minor,
  provider_payment_id unique, status, paid_at)`
- `creator_payouts(id, creator_id, period_start, period_end, amount_minor,
  status, paid_at, reference)`
- `channels.paid boolean NOT NULL DEFAULT false`
- RLS: plans visible when the channel is; subscriptions visible to the
  subscriber and the channel owner; payments/payouts service-owned (readable
  by the creator through owner scoping).

## Screens
- Channel: lock state for non-subscribers (name + subscribe), plan list, my
  subscription status.
- Checkout sheet: itemized price (what you pay, what the creator gets), then
  Razorpay.
- Creator dashboard: MRR, subscribers, churn, pending payout, plans editor.
- Paywall reached from the channel row in the hub.

## Tests
- Unit: the split math (fee rounding, invariant) for several amounts.
- API contract: a non-subscriber cannot read posts of a paid channel;
  subscribe → member + active; cancel → still active until period end;
  expired → locked again; a plan from a non-creator is refused.
- Real-stack E2E: create a paid channel + plan, lock it, "pay" via the
  Razorpay order path (mocked gateway), unlock, cancel, re-lock at expiry,
  dashboard totals.

## Done when
A creator can price a channel, a cook can pay through Razorpay, the split is
recorded to the paisa (200 / 20 / 4 / 176), the creator sees the dashboard,
and access is locked again after cancellation.
