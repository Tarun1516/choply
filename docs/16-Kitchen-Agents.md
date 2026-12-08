# Kitchen agents (features 9–20)

Twenty agentic features, built so the parts a cook can check with arithmetic
never depend on a model. This document maps each feature to its code, states
the rules the agents follow, and lists the operational surface (routes, jobs,
env).

## The one design rule

**Numbers are computed; judgement is generated.** Serving maths, unit and
oven conversion, substitutions the cookbook already knows, pantry
reconciliation, the shopping diff and the audit trail are deterministic
TypeScript in `apps/api/src/lib/kitchenAgents.ts` and
`packages/shared/src/utils/`. They work with no `GEMINI_API_KEY` and are
covered by tests. The model is used only where the answer is a judgement:
which dish fills a free evening, how a swap tastes, what a plan should do.

Every deterministic endpoint returns the answer *and* the arithmetic string
that produced it (`1.5 cups × 2 = 3 cups`), so the UI can show the working
instead of asking for trust.

## Feature map

| # | Feature | Endpoint | Code |
|---|---|---|---|
| 9 | Pantry reconciliation after cooking | `POST /agents/pantry-reconcile` | `lib/kitchenAgents.ts` → `reconcilePantry`, `routes/kitchenAgents.ts`, `routes/calendar.ts` (`/entries/:id/cooked` returns `runOuts`) |
| 10 | Shopping-list agent | `POST /agents/shopping-plan` | `diffShopping`, `aisleFor`; drafts an Auto-buy cart and triggers `grocery-price-refresh` |
| 11 | Meal-plan agent | `POST /agents/meal-plan`, `POST /agents/meal-plan/apply` | `planWeek` (prep budget, diet tags, leftover chains) |
| 12 | Substitution agent | `POST /agents/substitutions` | graph → built-in rules → model, ranked by `rankSubstitutes` |
| 13 | Scale / convert agent | `POST /agents/scale`, `POST /agents/convert` | `scaleRecipe`, `convertUnit`, `convertOvenTemperature` (rounds to the nearest 25 °F) |
| 14 | Leftover chain | `POST /agents/leftovers` | `leftoverHints` + library matches + optional model suggestion |
| 15 | Multi-step plans with approval gates | `POST /agents/plans`, `POST /agents/plans/:id/steps/:stepId`, `POST /agents/plans/:id/apply` | `buildPlanSteps` (forces `requiresApproval`), `applyStep` |
| 16 | Scheduled agents | `GET/PUT /agents/scheduled` | `apps/workers/trigger/kitchenDigest.job.ts`, gating in `expirySweep.job.ts` and `groceryPriceRefresh.job.ts` |
| 17 | Import with fallback chain | `POST /inbox/extract-recipe` (worker) | `apps/workers/trigger/extractRecipe.job.ts` — JSON-LD → video → text → vision; reports `extractionPath` |
| 18 | Self-critique / verify pass | — | `packages/shared/src/utils/ingredientVerify.ts`, attached to discovery proposals |
| 19 | Memory | `GET /agents/memory-profile` | `loadMemoryProfile` + `memoryBlock` injected into every judgement prompt |
| 20 | Guardrails | all of the above | `isLikelyOffTopic` before any spend, `meterModelCall` quota, `audit()` writes `agent_runs` |

## Rules the endpoints keep

- **Dry by default.** `pantry-reconcile` mutates only with `apply: true`.
  Plan steps are created `pending`; `/apply` runs only `approved` steps, in
  plan order, and records per-step failures instead of aborting the batch.
- **Nothing unapproved is spent.** `order_items` and `deduct_pantry` always
  require an approval flag, whatever the model proposed.
- **Scope first.** Off-topic goals are refused before the quota is consumed
  or the model is called (`OFF_TOPIC_REFUSAL`).
- **Quota.** Every model-backed call consumes one `chatMsgsCount` unit of the
  discovery-chat daily allowance.
- **Audit.** Each mutating run writes an `agent_runs` row with its tool calls,
  so the existing run history UI shows the trail (`GET /agents/audit`).
- **Memory.** The taste profile (likes, dislikes, allergens, conditions) is
  pasted into every prompt that makes a judgement call. Allergens travel with
  preferences so a prompt cannot leave them out by omission.

## Import fallback chain (17)

Order: **JSON-LD** (non-video pages, cheapest and most accurate) → **video
understanding** → **text / subtitles** → **vision OCR**. Voice notes follow
their own path. The rung that produced the recipe is stored as
`sourceAttribution.extractionPath` and returned on the inbox item, so an
import that fell all the way to OCR is visible rather than silent.

## Scheduled agents (16)

`agent_schedules` (migration `0040`) holds per-cook switches. A missing row
means the defaults: weekly digest on, expiry alerts on, price watch off.

- `kitchen-digest` — runs daily at 04:00 UTC; posts the digest on each
  cook's chosen weekday. Built from pantry items expiring within five days
  and library dishes inside a 45-minute prep budget that have not been
  cooked in the last two weeks. No model call: a scheduled nudge must not
  fail when the provider is down.
- `expiry-sweep` — still flips pantry statuses for everyone, but only sends
  the push to cooks with `expiryAlerts` on.
- `grocery-price-refresh` — notifies on a price drop of 5% or more, only for
  cooks with `priceWatch` on.

## Mobile

`apps/mobile/app/agents/kitchen.tsx` (reachable from the Agent Hub) hosts the
six panels: meal plan, shopping, swaps, scale, plans, scheduled. Each panel
keeps failures on screen next to the action that produced them. All copy
goes through `t()` or the Tamizh literal table, and every string is drawn
through `AppText`/`Input`, which apply the locale font — a guard test
(`__tests__/textPrimitiveGuard.test.ts`) fails the build if a screen imports
react-native's `Text`.

## Tests

- `apps/api/src/__tests__/kitchenAgents.test.ts` — the deterministic core (26 tests).
- `packages/shared/src/utils/__tests__/ingredientVerify.test.ts`, `jsonLdRecipe.test.ts` — verify pass and JSON-LD import.
- `apps/mobile/__tests__/textPrimitiveGuard.test.ts` — font/language coverage.

## Environment

`UPSTASH_REDIS_URL` (`rediss://…:6379`) or `REDIS_URL` for BullMQ.
`UPSTASH_REDIS_REST_URL` is an HTTP endpoint and cannot be used by ioredis;
both `apps/workers/bullmq/connection.ts` and the ONDC webhook now refuse it
with an explanatory error instead of failing on the first job.
