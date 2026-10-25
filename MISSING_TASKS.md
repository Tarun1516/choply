# missing.md Implementation Tasks

Task list for closing `missing.md` billing gaps. Order = revenue impact
(per missing.md §8). Each task is `[ ]` / `[x]` with the verification that
closed it. All tasks are **done** as of 2026-10-25 in the working tree.

## Priority 1 — Razorpay UPI AutoPay subscriptions

- [x] `POST /billing/razorpay/subscription` endpoint (plan + mandate + notes)
      → `billingSubscription.test.ts`: plan create/pin, total_count (10/120),
      customer_notify=1, notes attribution, fail-closed
- [x] `subscriptionCreateSchema` in shared requests
- [x] Reusable plan resource: env override `RAZORPAY_PLAN_*`, else lazy create + cache
- [x] UPI ₹15,000 per-debit cap handling (`upiAutopayEligible` flag for team yearly)
- [x] Keep one-time `POST /billing/razorpay/order` flow intact (regression: billing suite green)
- [x] Webhook contract: `subscription.charged` extends `currentPeriodEnd`;
      `subscription.halted` → `past_due` (both covered by tests)

## Priority 2 — Refunds revoke entitlement

- [x] `refund.processed` / `payment.refunded` branch in `applyRazorpayEvent`
- [x] Full refund → cancelled + `currentPeriodEnd=now` → `resolveTier` ⇒ free
- [x] Partial refund → audit-only, keep access (documented)
- [x] `billing.refund_issued` audit + `refund_issued` notification
- [x] Idempotent replays via `billing_events` on `railEventId`
- [x] Test: entitlement revoked after full refund; partial does not revoke; unattributable no-op

## Priority 3 — Grace period, dunning, retry observe, expiry sweep

- [x] 3-day grace on `past_due` (`subscriptionGraceEnd` + `hasSubscriptionAccess`)
- [x] Migration `0028_subscription_dunning_grace.sql` (columns + partial indexes)
- [x] Day-0 `payment_failed` notification on halt
- [x] Day-2 `subscription_expiring` reminder via hourly sweep
      (`billingDunningSweep.job.ts`, Trigger.dev cron)
- [x] Expiry sweep: past_due after grace → expired; past period-end → expired
- [x] No parallel retry loop (observe only; Razorpay engine retries)
- [x] Tests: grace start/preserve, access inside grace, free after grace

## Priority 4 — Cancel / manage surface

- [x] `GET /billing/subscription` (tier, rail, status, currentPeriodEnd, nextChargeAt, cancelAtPeriodEnd)
- [x] `POST /billing/subscription/cancel` — Razorpay `cancel_at_cycle_end`
- [x] Store-managed rail → 409 + manageUrl, no fake cancel
- [x] Mobile `app/settings/billing.tsx` surfaces plan, renewal date, cancel
- [x] `PaywallSheet` routes recurring checkout to `createRazorpaySubscription`
- [x] Tests: GET view, pending-cancel hides next charge, cancel endpoint, store 409, 404

## Priority 5 — `REVENUECAT_API_KEY` from `c.env`

- [x] Route reads `c.env.REVENUECAT_API_KEY`; `Env` type updated
- [x] Missing key fails loud (502), never the weaker event-lookup path
- [x] Tests: key-present path + fail-loud-when-absent

## Priority 6 — Cost optimisation (no-code / recorded)

- [x] Levers recorded in `MISSING_PLAN.md` (no implementation performed)
- [x] YouPI-PG explicitly rejected — nothing added

## Priority 7 — Verified-correct (do not touch)

- [x] HMAC webhook verification, billing_events idempotency, GST math, one-time order,
      plans.ts single source, purchases.ts optional-dep pattern — all left unchanged

## Verification (whole-repo)

- [x] typecheck: api / mobile / workers
- [x] tests: api 589 · shared 187 · mobile 555
- [x] guards: check-handbook-sync, check-rls-coverage
- [x] `.env.example` documents new env vars (`RAZORPAY_PLAN_*`, `REVENUECAT_API_KEY`)
- [x] Bonus: zod-coverage (creator/substitutions status routes) and 4pt-spacing guard violations closed (`84fe65c`)
