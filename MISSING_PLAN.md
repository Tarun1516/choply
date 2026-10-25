# missing.md Implementation Plan — Billing Gap Closure

> Status: **implemented and verified** 2026-10-25 (working tree, uncommitted).
> Scope: `missing.md` priorities 1–5 (code). P6 = no-code levers (recorded only),
> P7 = verified-correct items (preserved untouched).
> Every item below was re-verified against current source, not inferred.

## Verification summary

| Check | Result |
|---|---|
| `tsc --noEmit` — apps/api | ✅ 0 errors |
| `tsc --noEmit` — apps/mobile | ✅ 0 errors |
| `tsc --noEmit` — apps/workers | ✅ 0 errors |
| `vitest` — apps/api (50 files / 589 tests) | ✅ all pass |
| `vitest` — packages/shared (13 files / 187 tests) | ✅ all pass |
| `vitest` — apps/mobile (27 files / 555 tests) | ✅ all pass |
| `scripts/check-handbook-sync.ts` | ✅ PRD §8/§9 ↔ constants mirror |
| `scripts/check-rls-coverage.ts` | ✅ RLS on every table |

Pre-existing guard findings noted during the audit — **closed 2026-10-25**
(commit `84fe65c`): `check-zod-coverage` raw `c.req.json()` in
`routes/creator.ts` and `routes/substitutions.ts` now use `validate(...)` with
typed schemas; `check-spacing` 4pt-grid violations in calendar / cooking-iq /
dietary / heirloom / ops / savings / partner / SyncedRecipeVideo screens are
fixed. Both guards now pass. `check-schema-drift` still requires the local
Postgres stack running (ECONNREFUSED without it).

---

## P1 — Razorpay UPI AutoPay subscriptions (biggest revenue leak)

**Implement (:** `POST /billing/razorpay/subscription` (`apps/api/src/routes/billing.ts:465`)
- Zod body `subscriptionCreateSchema` (`packages/shared/src/schemas/requests.ts:388`) — `{ planTier, term }`
- Reuses `PRICING[...]` lookup; `priceInr <= 0` rejected
- Plan resource: `resolveRazorpayPlanId` (billing.ts:139) — env override
  `RAZORPAY_PLAN_{TIER}_{TERM}` wins; else lazily create + cache per
  tier/term/amount (isolate-local)
- Subscription body: `plan_id`, `total_count` (yearly → 10, monthly → 120),
  `quantity: 1`, `customer_notify: 1`, `notes: { userId, planTier, term }`
- Response mirrors order shape: `{ subscriptionId, status, amountMinor, currency, keyId, paymentUrl, upiAutopayEligible }`
- Fail closed when `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` unset (502)
- UPI AutoPay cap: `upiAutopayEligible = amountMinor <= 1_500_000` — `team` yearly
  ₹22,999 is flagged ineligible (card/e-mandate must be used); documented in code

**Webhook attribution** (already correct): `applyRazorpayEvent` maps
`subscription.activated/charged/resumed → active`, `.pending → trialing`,
`.halted → past_due`, `.cancelled → cancelled`, `.completed → expired`;
`currentPeriodEnd` from `current_end`; mid-period cancellations keep access
(`cancelAtPeriodEnd = true`).

**Tests** (`billingSubscription.test.ts`): subscription creation, plan pinning,
monthly/yearly counts, UPI eligibility flag, fail-closed, `charged` extends +
clears pending cancel, mid-period cancel keeps access, halted → past_due + grace,
repeated halt preserves grace and does not re-notify.

## P2 — Refunds revoke entitlement

**Implementation:** `applyRazorpayRefund` (`apps/api/src/services/billingService.ts:604`)
- Triggered by `refund.processed` / `payment.refunded` before the notes/user guard
- Attribution: notes.userId → payment email → subscription row carrying the payment id
- Full refund (refund amount ≥ payment amount): `status='cancelled'`,
  `currentPeriodEnd=now`, grace cleared → `resolveTier` returns `free` immediately
- Partial refund: audit-only, access retained (rule documented in code comment)
- Side effects: `billing.refund_issued` audit event + `refund_issued` inbox notification
- Idempotency: webhook dedupe via `billing_events` `onConflictDoNothing` on
  `railEventId` (X-Razorpay-Event-Id, else raw-body SHA-256)

**Tests:** full refund revokes + notifies; partial refund audited, no revocation;
unattributable refund applies nothing.

## P3 — Grace period, dunning, retry observe, expiry sweep

**Implementation:**
- 3-day grace: `subscriptionGraceEnd` (`apps/api/src/services/subscriptionAccess.ts:20`);
  `hasSubscriptionAccess` keeps `past_due` entitled until `gracePeriodEndsAt`
- Columns + index (migration `0028_subscription_dunning_grace.sql`) and
  `cancel_at_period_end` (migration `0026_subscription_cancel_at_period_end.sql`)
- Day-0 `payment_failed` notification on halt (billingService.ts:584)
- Day-2 `subscription_expiring` reminder, hourly sweep
  `apps/workers/trigger/billingDunningSweep.job.ts` (Trigger.dev cron):
  past_due after grace → expired; active/trialing past period end → expired;
  reminder enqueued once per row within final 24h of grace (claim is conditional)
- Retry: **no parallel retry loop** (would double-charge) — Razorpay's own
  engine retries; we observe outcomes via webhooks
- Notification templates added: `payment_failed`, `subscription_expiring`
  (`services/notificationTemplates.ts`)

**Tests:** halted sets past_due + grace; repeated halt keeps grace window;
grace retains access, grace-expired → free; sweep logic covered by the
service-level tests (sweep job itself is deployed to Trigger.dev).

## P4 — Cancel / manage surface for web subscriptions

**Implementation:**
- `GET /billing/subscription` — plan + active row (tier, rail, status, term,
  `currentPeriodEnd`, `nextChargeAt`, `cancelAtPeriodEnd`)
- `POST /billing/subscription/cancel` — Razorpay rail calls
  `POST /v1/subscriptions/{id}/cancel` with `{ cancel_at_cycle_end: 1 }`, sets
  `cancelAtPeriodEnd`; store-managed (RevenueCat) returns 409 + `manageUrl`
  (App Store) instead of a fake cancel
- Mobile `app/settings/billing.tsx`: plan badge, renewal/cancel date, cancel with
  confirm dialog, store-managed deep-link; `PaywallSheet` uses
  `createRazorpaySubscription` for recurring (hosted mandate page), falling back
  to one-time order on native IAP

**Tests:** GET returns row/next charge; pending cancel hides next charge; grace
status; free after grace; cancel schedules cycle-end cancellation; store rail 409
+ manageUrl; 404 with no subscription.

## P5 — `REVENUECAT_API_KEY` from `c.env`

**Implementation:** `apps/api/src/routes/billing.ts:398` reads
`c.env.REVENUECAT_API_KEY` (was `process.env` — silent weakening on Workers if
falsy). Added to `Env` in `apps/api/src/env.ts:63`. Missing key now fails loud
(502 `PROVIDER_ERROR`), never falls back to the weaker event-lookup path.

**Tests:** `billingContracts.test.ts` — `REVENUECAT_API_KEY` present path and
fail-loud-when-absent path.

## P6 — Cost optimisation (no code)

Recorded only, per missing.md:
- Apple Small Business Program (30% → 15%) — enrollment, largest saving
- Android alternative billing (India) — 4% service-fee reduction
- Annual plans already priced; Cashfree offer expires 2027-03-31 — **no migration
  started**
- RevenueCat alternatives — not worth migrating at current scale
- **YouPI-PG rejected** — licensing, GPL-3.0 contamination, no subscriptions,
  architecture mismatch, safety issues. Not added/forged/vendored.

## P7 — Verified-correct, left unchanged

HMAC-SHA256 webhook verification, `billing_events` idempotency, GST invoice math
(fail-closed CHOPLY_GSTIN), `POST /billing/razorpay/order` one-time flow,
`plans.ts` as single source of truth, `lib/purchases.ts` optional-dependency
pattern.

---

## Decisions on missing.md §9 open questions (as implemented)

| Question | Decision taken | Where |
|---|---|---|
| Grace window length | **3 days** (proposed default) | `subscriptionGraceEnd` |
| Team yearly ₹22,999 vs ₹15k UPI cap | Not assumed — `upiAutopayEligible: false`; card/e-mandate required. Product can later split/restrict | route response + `RazorpaySubscription` type |
| Partial refund policy | **Audit-only; keep access** (documented rule) | `applyRazorpayRefund` |
| Cashfree migration | Not started (offer pending; needs explicit instruction) | — |
| Scheduled-job infra | **Trigger.dev cron** (already the repo's job infra — no new infrastructure invented) | `billingDunningSweep.job.ts` |

Override any of these by telling me; the deltas are small and localized.
