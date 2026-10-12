# Choply — API Specification

> **Base URL:** `https://api.choply.app/v1` · **Deep links / public web:** `https://choply.app` (e.g. `https://choply.app/r/{token}`)
> **Stack binding:** Hono on Cloudflare Workers in front of Supabase (Postgres + Auth + Realtime + Storage + pgvector). Long pipelines on Trigger.dev; fan-out on BullMQ. Live sessions over LiveKit + Gemini Live. See `03-Tech-Stack.md`.
> **Conventions:** every requirement traces to a PRD `FR-x.y` ID and every gate to PRD §9. Table names below are canonical snake_case plurals (pending `05-Data-Model.md`; if that file later diverges, `05` wins and this doc is updated).

---

## 0. Canonical resources → tables

| API resource | Table(s) |
|---|---|
| Profile / settings | `profiles`, `user_settings` |
| Recipes | `recipes`, `recipe_versions`, `collections`, `collection_recipes` |
| Imports | `imports` |
| AI Discovery | `ai_chats`, `ai_chat_messages`, `ai_proposals` |
| Cooking Partner | `partner_sessions`, `session_tasks`, `session_timers`, `session_events` |
| Agents | `agent_runs` (tool calls as JSONB `tool_calls[]`) |
| Shopping | `shopping_carts`, `shopping_cart_items`, `linked_accounts`, `autobuy_settings` |
| Pantry | `pantry_items`, `pantry_transactions` |
| Calendar | `calendar_entries`, `calendar_reminders` |
| Sharing | `share_links`, `cook_together_sessions`, `vault_keys`, `user_keys` |
| Workspaces | `workspaces`, `workspace_members`, `workspace_roles`, `workspace_invites`, `workspace_join_requests`, `workspace_audit_log` |
| Inbox / push | `inbox_items`, `devices` |
| Memory | `memories` (pgvector `embedding` column) |
| Community | `channels`, `channel_members`, `posts`, `comments`, `likes`, `reports` |
| Billing | `plans` (static), `subscriptions`, `usage_counters`, `addon_purchases`, `billing_events` |
| Localization | `ingredients`, `ingredient_names` |

IDs are `uuid` v7 rendered as strings. All timestamps are RFC 3339 UTC (`2026-07-26T14:03:11Z`).

---

## 1. Conventions

### 1.1 Transport & format
- REST + JSON over HTTPS (TLS 1.3). Request/response bodies are **camelCase JSON**; the DB layer (Drizzle) maps to snake_case columns — clients never see snake_case.
- Multipart only where stated (voice uploads). Everything else `application/json; charset=utf-8`.
- Compression: gzip/br accepted. Max JSON body 1 MB; multipart 100 MB (voice), enforced at the edge (`PAYLOAD_TOO_LARGE`).
- Dates in query params are RFC 3339 or `YYYY-MM-DD` where stated.

### 1.2 Authentication
- **JWT Bearer** on every endpoint except public ones (§2.9 public view, §4 webhooks): `Authorization: Bearer <access_token>`. _(Reconciled in `adr/0012-clerk-auth.md`: the deployed IdP is **Clerk**, not Supabase Auth — RS256 access tokens verified against Clerk JWKS; same bearer contract, same middleware.)_
- Tokens expire in 1h; clients refresh via `POST /auth/refresh` (Clerk client-SDK call; the API never proxies refresh tokens).
- Webhook endpoints use provider signatures instead (§4), never user JWTs.
- Downstream of the JWT boundary, the internal `profiles.id` UUID — never the raw Clerk `sub` — is what reaches SQL (`adr/0013-rls-session-variable.md`).

### 1.3 Workspace context
- Personal scope is the default. Any workspace-scoped request sends header **`X-Workspace-Id: <uuid>`**.
- Middleware validates the caller's membership + role (`WS_FORBIDDEN`, `WS_ROLE_REQUIRED` on failure) before the handler. Omitting the header = personal scope.
- Resources created with the header set are owned by the workspace (shared library/pantry/calendar per FR-7.5).

### 1.4 Request IDs
- Server generates `requestId` (uuid) per request, returned in **every** response header `X-Request-Id` and inside error bodies. Clients may send `X-Client-Request-Id` for client-side correlation; both are logged.

### 1.5 Idempotency
- `POST /imports`, `POST /partner/sessions`, `POST /agents/:type/runs`, `POST /shopping/carts/:id/checkout`, `POST /pantry/consume`, `POST /billing/addons` and all job-enqueueing POSTs accept **`Idempotency-Key: <uuid>`** (required on those routes).
- Keys are stored 24h scoped to (user, route). Replay with same key + same body → `200/201` with the original response and header `Idempotency-Replayed: true`. Same key + different body → `409 IDEMPOTENCY_CONFLICT`.

### 1.6 Pagination
- Cursor-based on all list endpoints: `?cursor=<opaque>&limit=<1..100>` (default 25, max 100).
- Response envelope: `{ "data": [...], "page": { "nextCursor": "abc" | null, "hasMore": true } }`.
- Cursors are opaque, signed, and encode the sort key; sorts are stable (`createdAt desc, id desc` unless stated).

### 1.7 Rate limits
- Token bucket per user (or per workspace for workspace-scoped routes), enforced at the edge (§5.3 table). Headers on every response: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.
- AI-cost routes (discovery messages, partner sessions, agent runs, imports, voice notes) are gated by **entitlement counters** (PRD §9), not just rate limits; exhaustion returns `ENTITLEMENT_LIMIT` / `SESSION_MINUTES_EXHAUSTED` / `AGENT_CAP_REACHED` with `details.limit`, `details.used`, `details.resetsAt`, and a `details.upgradePlan` hint — the client renders the paywall from this (PRD §11 `paywall_shown`).

### 1.8 Versioning
- Path version `/v1`. Breaking changes → `/v2`; v1 maintained ≥12 months with `Sunset` header. Additive changes (new fields, new enum values) ship unversioned — clients must tolerate unknown fields/enum values.

### 1.9 Error model (RFC 9457 style)

```json
{
  "error": {
    "code": "ENTITLEMENT_LIMIT",
    "message": "Monthly social import limit reached (10 on Free).",
    "details": { "limit": 10, "used": 10, "resetsAt": "2026-08-01T00:00:00Z", "upgradePlan": "pro" },
    "requestId": "9d2f…"
  }
}
```

HTTP status is always consistent with `code`. Full code table:

| Code | HTTP | Meaning / typical trigger |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Zod schema failure; `details.fields[]` has per-field issues |
| `AUTH_REQUIRED` | 401 | Missing/ malformed Bearer token |
| `AUTH_TOKEN_EXPIRED` | 401 | JWT expired → client refreshes |
| `AUTH_INVALID_TOKEN` | 401 | Bad signature / revoked session |
| `CLERK_NOT_CONFIGURED` | 500 | Clerk issuer missing server-side (`CLERK_ISSUER` unset) — fail-closed, never a bypass |
| `AUTH_FORBIDDEN` | 403 | Authenticated but not allowed (object-level) |
| `WS_FORBIDDEN` | 403 | Not a member of `X-Workspace-Id`, or workspace header invalid |
| `WS_ROLE_REQUIRED` | 403 | Role lacks permission; `details.requiredPermission` e.g. `members.approve` |
| `WS_SEAT_LIMIT` | 402 | Workspace seats exhausted (PRD §9.7) |
| `ENTITLEMENT_PLAN_REQUIRED` | 402 | Feature absent from plan (e.g. PDF export on Free) |
| `ENTITLEMENT_LIMIT` | 402 | Plan cap hit (imports, voice notes, messages/day, share links, reminders, pantry items…) |
| `SESSION_MINUTES_EXHAUSTED` | 402 | Cooking Partner minutes for the period consumed |
| `AGENT_CAP_REACHED` | 402 | Per-plan agent run hard cap (FR-4.9) |
| `VAULT_KEY_MISSING` | 428 | Client must supply/unlock vault key material before reading E2E content (F6) |
| `VAULT_PREVIEW_REQUIRED` | 400 | Sharing a vault recipe requires the client-encrypted previewBlob so accountless viewers can render it (F6) |
| `NOT_FOUND` | 404 | Resource missing or invisible under RLS |
| `CONFLICT` | 409 | State conflict (e.g. invite already resolved) |
| `IDEMPOTENCY_CONFLICT` | 409 | Idempotency key reused with different body |
| `MEMBER_EXISTS` | 409 | Invite/join for an existing member |
| `LINK_REVOKED` / `LINK_EXPIRED` | 410 | Share link dead (FR-6.1) |
| `INVITE_EXPIRED` | 410 | Workspace invite past TTL (7d) |
| `IMPORT_FAILED` | 422 | Ingestion pipeline failed; `details.stage` = `fetch|extract|structure` |
| `NOT_A_RECIPE` | 422 | Content is not a recipe (FR-1.3) — client offers bookmark/manual fallback |
| `IMPORT_DUPLICATE` | 409 | Same canonical URL already in this user's library (FR-1.4); `details.recipeId` |
| `UNSUPPORTED_MEDIA` | 415 | >60-min video, unsupported codec (FR-1 edge cases) |
| `PAYLOAD_TOO_LARGE` | 413 | Body over limit |
| `RATE_LIMITED` | 429 | Edge bucket exhausted; `Retry-After` header set |
| `PROVIDER_ERROR` | 502 | Upstream failure (Gemini, RevenueCat, Razorpay, fetcher) — safe to retry |
| `JOB_NOT_RETRYABLE` | 409 | Import/agent run in a state that cannot retry |
| `INTERNAL` | 500 | Unhandled; reported to Sentry with `requestId` |

---

## 2. Endpoint reference

Field-table types: `string`, `uuid`, `int`, `number`, `bool`, `iso8601`, `enum{...}`, `object`, `T[]`. `?` = optional. Every endpoint requires `Authorization` unless marked **Public** or **Webhook**.

---

### 2.1 Auth & Profile

#### POST /auth/refresh
Supabase passthrough — exchanges a refresh token for a new access/refresh pair.
| Auth: none | Gate: none |

| Field | Type | Notes |
|---|---|---|
| `refreshToken` | string | Supabase refresh token |

→ `200 { accessToken, refreshToken, expiresIn, user: { id, email } }` · Errors: `AUTH_INVALID_TOKEN`.
*Notes:* thin proxy so mobile uses one base URL; all other Auth flows (OAuth, magic link, phone OTP) talk to the IdP directly from the client SDK. _(Reconciled: the SDK is **Clerk** — `@clerk/expo` / `@clerk/clerk-js`; see `adr/0012-clerk-auth.md`.)_

#### GET /me
| Auth: user | Gate: none |

→ `200 { id, email, displayName, avatarUrl, plan: enum{free,pro,ai_pro_plus,team,enterprise}, settings, createdAt, workspaceMemberships: [{ workspaceId, role, name }] }`

#### PATCH /me
| Field | Type | Notes |
|---|---|---|
| `displayName?` | string(1..60) | |
| `avatarUrl?` | string(url) | R2-backed upload URL from `POST /recipes` media flow |

→ `200` updated profile.

#### PATCH /me/settings
| Field | Type | Notes |
|---|---|---|
| `language?` | enum{bcp47} | UI+AI default; one of the 16 launch locales (F9) |
| `units?` | enum{metric,imperial} | FR-9.4 |
| `dietary?` | object | `{ diets: string[], allergies: string[], dislikes: string[], cuisinePrefs: string[], skillLevel: enum{beginner,home,pro} }` — read by Discovery personalization (FR-2.5) |
| `voice?` | object | `{ partnerVoice: string, speechLocale: string }` |
| `consentToggles?` | object | `{ pantryContext: bool, memoryPersonalization: bool }` (FR-2.5) |
| `expiringSoonDays?` | int(1..30) | FR-8.2 default 3 |

→ `200` updated settings. Errors: `VALIDATION_FAILED`.

#### DELETE /me
Schedules account deletion with **30-day purge** (DPDP/GDPR, PRD §10).
| Field | Type | Notes |
|---|---|---|
| `confirm` | string | Must equal the user's email |

→ `202 { purgeAt }` — token revoked; data hard-deleted at `purgeAt`. Owned workspaces must be transferred/deleted first (`CONFLICT` otherwise).

---

### 2.2 Recipes & Imports (F1, F10)

#### GET /recipes
| Auth: user | Gate: library caps (§9.1) |

Query: `?q=` (full-text + ingredient, FR-1.7), `?tag=`, `?collectionId=`, `?cuisine=`, `?diet=`, `?sort=recent|az|last_cooked|most_cooked`, cursor params.
→ `200 { data: RecipeSummary[], page }` where `RecipeSummary = { id, title, coverUrl, cuisine, tags, servings, totalMinutes, source: { type: enum{manual,voice,import,ai_discovery,community}, platform?, author?, url? }, lastCookedAt?, cookCount, updatedAt }`.

#### POST /recipes
Manual create (FR-1.5).
| Field | Type | Notes |
|---|---|---|
| `title` | string(1..200) | |
| `description?` | string | |
| `servings` | number(>0) | |
| `prepMinutes?` / `cookMinutes?` | int | |
| `ingredients` | object[] | `{ name, quantity?, unit?, group?, ingredientId? }` — `ingredientId` links canonical `ingredients` (FR-9.3) |
| `steps` | object[] | `{ position, text, timerMinutes?, mediaUrl? }` |
| `cuisine?`, `course?`, `dietTags?` | string / string[] | |
| `notes?`, `tags?`, `collectionIds?` | | |
| `coverUrl?` | string | |
| `vault` | bool | If true, body fields `ingredients/steps/description` carry client-side E2E ciphertext envelopes (FR-6.3); server stores opaque |

→ `201 Recipe` (full object incl. `version: 1`). Errors: `VALIDATION_FAILED`, `ENTITLEMENT_LIMIT`.

#### GET /recipes/:id → `200 Recipe`. RLS hides others' recipes → `NOT_FOUND`.
#### PATCH /recipes/:id — partial update; creates a new `recipe_versions` row. Workspace recipes require Editor+ role. → `200 Recipe`.
#### DELETE /recipes/:id → `204`. Logged to `workspace_audit_log` when workspace-owned (FR-7.7).

#### POST /recipes/:id/scale (F10)
| Auth: user | Gate: basic all plans; bulk ×>10 requires `ai_pro_plus`+ (FR-10.3) |

| Field | Type | Notes |
|---|---|---|
| `servings` | number(>0) | Target servings |

→ `200 { servings, ingredients: [{ name, quantity, unit }], notes: string[] }` — unit-aware rounding + pan/time notes (FR-10.2); AI Pro+ adds `batches` advice. Errors: `ENTITLEMENT_PLAN_REQUIRED`.

#### POST /recipes/:id/export.pdf
| Auth: user | Gate: `pro`+ (§9.1) |
→ `202 { jobId }` → push/poll; final GET returns `{ url }` (R2 signed URL, 15-min TTL). Errors: `ENTITLEMENT_PLAN_REQUIRED`.

#### GET /recipes/:id/versions
→ `200 { data: [{ version, changedAt, changedBy, diffSummary }] }` — powers Recipe Improvement Agent accept-flow (FR-4.6).

#### POST /recipes/from-voice
Voice note → recipe (FR-1.6). `multipart/form-data`: `audio` (m4a/mp3/wav ≤ 100 MB, ≤ 10 min), `locale` (STT hint, code-mixed OK).
| Auth: user | Gate: voice-note quota 5/mo Free · 60/mo Pro · unlimited* AI Pro+ (§9.1) | Idempotency-Key required |
→ `202 { importId, status: "queued" }` — pipeline = Sarvam/Deepgram STT → LLM structuring; poll `GET /imports/:id`. Resulting recipe keeps `audioUrl` + `transcript` attached. Errors: `ENTITLEMENT_LIMIT`, `UNSUPPORTED_MEDIA`.

#### GET /imports
Library → Imports list (FR-1.3). Query `?status=queued|processing|ready|failed|not_a_recipe`.
→ `200 { data: Import[], page }`, `Import = { id, kind: enum{url,text,media,voice}, sourceUrl?, status, failureReason?, recipeId?, createdAt, platform?, author?, thumbnailUrl? }`.

#### POST /imports
Share-sheet ingestion (FR-1.1/1.2). Mobile share extension posts here after login; offline shares are cached client-side and replayed.
| Auth: user | Gate: social import 10/mo Free · unlimited* paid (§9.1) | Idempotency-Key required |

| Field | Type | Notes |
|---|---|---|
| `kind` | enum{url,text,media} | |
| `url?` | string(url) | kind=url — any social/blog URL |
| `text?` | string | kind=text — pasted post text |
| `mediaUploadId?` | uuid | kind=media — pre-uploaded screenshot/video (multipart `POST /imports` with `media` file also accepted) |

→ `202 { importId, status: "queued" }` · dedupe by canonical URL per user: existing → `200 { importId, status:"ready", recipeId, duplicate: true }` (FR-1.4, no second charge against quota).
Pipeline (Trigger.dev `extractRecipe.job.ts`): resolve → metadata (oEmbed/og) → fetch video via yt-dlp/Apify → Gemini video understanding → schema.org/Recipe JSON → save with source attribution. Errors: `IMPORT_DUPLICATE` (hard mode off), `ENTITLEMENT_LIMIT`, `VALIDATION_FAILED`.

#### GET /imports/:id
→ `200 Import` with `status` transitions `queued → processing → ready | failed | not_a_recipe`. Terminal failures include `details.stage` and allow manual edit / save-as-bookmark (FR-1.3).

#### POST /imports/:id/retry
Re-enqueues a `failed`/`not_a_recipe` import (≤3 auto retries already attempted with backoff, PRD §10). → `202 { importId, status:"queued" }`. Errors: `JOB_NOT_RETRYABLE`.

---

### 2.3 AI Discovery (F2)

#### GET /ai/chats — history list, retention 7d Free / 1y Pro / unlimited AI Pro+ (§9.2). → `200 { data: [{ id, title, lastMessageAt, messageCount }] }`.
#### POST /ai/chats — `{ title? }` → `201 { id }`.

#### GET /ai/chats/:id/messages
Cursor (oldest→newest via `?after=`). → `200 { data: ChatMessage[] }`, `ChatMessage = { id, role: enum{user,assistant}, content, sourceCards?: [{ title, site, url, thumbnailUrl }], proposalId?, createdAt }`.

#### POST /ai/chats/:id/messages — **SSE stream**
| Auth: user | Gate: messages/day 15 Free · 100 Pro · unlimited* AI Pro+ (§9.2) |

| Field | Type | Notes |
|---|---|---|
| `content` | string(1..4000) | |
| `contextRecipeId?` | uuid | "Find similar" entry point (FR-2.6) |

→ `200 text/event-stream`. Events: `token` `{delta}`, `sources` `{sourceCards[]}` (FR-2.2), `proposal` `{proposal: AiProposal}`, `done` `{messageId}`, `error` (error model §1.9). Off-topic → single `token` refusal + `done` (FR-2.1, no tool spend).
`AiProposal = { id, recipe: RecipeDraft, citations: [{ title, site, url }], aiCreated: bool }` — `aiCreated: true` labels original generations (F2 edge cases).

#### POST /ai/proposals/:id/accept
Writes proposal to library (`source: ai_discovery` + citations), respecting import caps (FR-2.3). → `201 { recipeId }`. Errors: `ENTITLEMENT_LIMIT`, `NOT_FOUND`.
#### POST /ai/proposals/:id/decline
Discards card; chat stays in history and proposal remains re-acceptable (FR-2.3/2.4). → `204`.

---

### 2.4 Cooking Partner (F3)

#### POST /partner/sessions
Creates a session: reserves minutes, compiles the recipe task list, provisions a **LiveKit room**, and returns an **ephemeral Gemini token minted server-side** (media never hairpins through the API, PRD §10).
| Auth: user | Gate: minutes balance > 0; camera requires vision entitlement (§9.3: trial 10 min Free, limited Pro, full AI Pro+) | Idempotency-Key required |

| Field | Type | Notes |
|---|---|---|
| `recipeId` | uuid | |
| `servings?` | number | Pre-session scale (FR-3.1) |
| `camera` | bool | Voice-only allowed (FR-3.1) |
| `language` | bcp47 | Free tier AI voice: EN + HI only (§9.6) |
| `voice?` | string | |
| `dietaryTweaks?` | string | Free-text session overlay |
| `resumeSessionId?` | uuid | Resume after drop (FR-3.10) |

→ `201 { sessionId, livekit: { url, roomName, participantToken }, gemini: { ephemeralToken, model, expiresAt }, tasks: SessionTask[], minutesRemaining, resumptionToken }`.
`SessionTask = { id, position, kind: enum{prep,ingredient_addition,process,timer}, label, status: enum{pending,active,done,skipped}, timerMinutes? }` (FR-3.7).
Errors: `SESSION_MINUTES_EXHAUSTED`, `ENTITLEMENT_PLAN_REQUIRED` (camera on Free past trial), `NOT_FOUND`.

#### GET /partner/sessions/:id
→ `200 { id, recipeId, status: enum{active,paused,ended,errored}, startedAt, endedAt?, minutesUsed, camera, language, summary?, tasks: SessionTask[], timers: [{ id, label, endsAt, status }] }`.

#### POST /partner/sessions/:id/end
User end or auto-end at final task (FR-3.9). Server finalizes: minutes settlement, summary card enqueue (`sessionSummary.job.ts` → memory F11), optional pantry-decrement prompt payload (FR-3.11/5.4).
| Field | Type | Notes |
|---|---|---|
| `reason` | enum{user,auto,error} | |
| `rating?` | int(1..5) | |
| `notes?` | string | |

→ `200 { minutesUsed, minutesRemaining, summary: { cookedTitle, duration, substitutions[], photos[] }, pantryDecrementProposal?: { items: [{ pantryItemId, quantity, unit }] } }`.

#### GET /partner/sessions/:id/tasks → `200 { data: SessionTask[] }`.

#### PATCH /partner/sessions/:id/tasks/:taskId
Manual complete/skip (FR-3.7 — ticks also arrive over LiveKit data channel; this is the REST fallback).
| Field | Type | Notes |
|---|---|---|
| `status` | enum{done,skipped,active} | |

→ `200 SessionTask`. Broadcast to Supabase Realtime channel `partner:{sessionId}`.

#### GET /partner/sessions
History (FR-3.11 cook history). `?from&to` + cursor. → `200 { data: [{ id, recipeId, title, startedAt, minutesUsed, status, rating? }] }`.

#### POST /partner/sessions/:id/events
Audit trail (FR-3.5 substitution log, barge-ins, FR-11.1 memory fodder).
| Field | Type | Notes |
|---|---|---|
| `type` | enum{substitution,barge_in,replan,safety_warning,off_path_flag} | |
| `payload` | object | e.g. substitution `{ fromIngredient, toIngredient, affectedTaskIds[] }` |

→ `201 { id }`.

#### GET /partner/minutes-balance
→ `200 { plan, includedMinutes, usedMinutes, addonMinutes, remainingMinutes, resetsAt, pooled: bool, workspaceId? }` — Team shows seat pool (300/seat, §9.3).

---

### 2.5 Agents (F4)

`type` enum: `shopping | nutrition | budget | learning | recipe_improvement | event_planning | kitchen_management`.

#### GET /agents
Catalog + remaining runs for the caller's plan (FR-4.9).
→ `200 { data: [{ type, name, description, available: bool, requiresPlan?, runsRemaining: int|null, hardCap: int|null, resetAt }] }` — `runsRemaining: null` = unlimited* fair-use.

#### POST /agents/:type/runs
| Auth: user (+ workspace role where mutating shared data) | Gate: per-agent plan caps §9.4; `event_planning` requires ai_pro_plus+; auto-buy requires ai_pro_plus+ / Team role-gate | Idempotency-Key required |

| Field | Type | Notes |
|---|---|---|
| `input` | object | Per-agent: shopping `{ recipeIds?: uuid[], mode?: enum{missing,selected} }`; nutrition `{ recipeId? | dateRange? }`; budget `{ month? }`; learning `{ topic? | sessionId? }`; recipe_improvement `{ recipeId }`; event_planning `{ guests, date, preferences? }`; kitchen_management `{ scope: enum{personal,workspace} }` |
| `voiceTranscript?` | string | Voice-invoked command text (FR-4.1) |

→ `202 { runId, status: "queued" }`. Runs on Mastra via Trigger.dev with MCP tools (`recipeTools`, `pantryTools`, `cartTools`, `calendarTools`, `memoryTools`). Errors: `AGENT_CAP_REACHED`, `ENTITLEMENT_PLAN_REQUIRED`, `VALIDATION_FAILED`.

#### GET /agents/runs/:id
→ `200 { id, type, status: enum{queued,running,awaiting_confirm,completed,failed,cancelled}, input, toolCalls: [{ name, args, resultSummary, durationMs }], output?, costUsd, requiresConfirmation?: { action: enum{purchase,mutation}, summary, amountInr?, cartId? }, createdAt, finishedAt? }` (FR-4.9 transparency).

#### POST /agents/runs/:id/confirm
Confirm-before-act (FR-4.1/4.2). Approves a spend or shared-data mutation; the Mastra workflow resumes from suspension.
| Field | Type | Notes |
|---|---|---|
| `approve` | bool | |
| `paymentMethodId?` | string | Required for auto-buy; per-transaction cap from `autobuy_settings` enforced (`VALIDATION_FAILED` over cap) |

→ `200 { runId, status }`. Errors: `CONFLICT` (not awaiting), `AUTH_FORBIDDEN` (role-gate), `ENTITLEMENT_PLAN_REQUIRED`.

#### GET /agents/runs — Run History screen. `?type=&status=` + cursor → `200 { data: AgentRunSummary[], page }`.

---

### 2.6 Shopping, Carts & Linked Accounts (F4.2)

#### POST /shopping/cart-drafts
| Auth: user | Gate: 5 drafts/mo Pro · full AI Pro+/Team (§9.4) | Idempotency-Key required |

| Field | Type | Notes |
|---|---|---|
| `recipeIds?` | uuid[] | |
| `items?` | object[] | Explicit `{ name, quantity, unit }` (from calendar inventory-check, FR-5.3) |
| `pantryAware` | bool | Default true — computes missing delta vs `pantry_items` |

→ `201 { cartId, items: [{ name, quantity, unit, inPantry: bool, productMatches: [{ platform, title, priceInr, available, deepLink? }] }], priceComparison: [{ platform, totalInr, missingCount }] }` (≤45s p95, FR-4.2 acceptance).

#### GET /shopping/carts/:id → `200` full cart incl. matches + chosen platform.

#### POST /shopping/carts/:id/checkout
v1 rails: **deep-link hand-off** to Blinkit/Zepto/Instamart/BigBasket, or **ONDC** init where available; auto-buy only via an `agent_runs` confirmation (§2.5), never directly here.
| Field | Type | Notes |
|---|---|---|
| `platform` | enum{blinkit,zepto,instamart,bigbasket,ondc} | |
| `mode` | enum{deep_link,ondc_init} | |

→ `200 { handoff: { type: enum{deep_link,ondc_transaction}, url? , transactionId? } }`. Price drift >10% since draft → `409 CONFLICT` with `details.newTotalInr` forcing re-confirm (FR-4.2 edge).

#### Linked accounts (OAuth/link flow for grocery platforms)
- **GET /linked-accounts** → `200 { data: [{ id, platform, status: enum{active,expired,revoked}, linkedAt, scopes[] }] }`.
- **POST /linked-accounts** `{ platform, authCode, redirectUri }` → `201` — token exchange server-side; refresh tokens stored encrypted (never returned).
- **DELETE /linked-accounts/:id** → `204` — revokes + wipes tokens. Auto-buy disabled until relinked.

#### GET /me/autobuy → `200 { enabled, perTransactionCapInr, monthlyCapInr, requireConfirmation: true, defaultPaymentMethodId? }` (`requireConfirmation` is always true in v1 — FR-4.2).
#### PATCH /me/autobuy — same fields (caps ≤ ₹15,000/txn per UPI Autopay rules, `03-Tech-Stack.md` §7) → `200`. Errors: `ENTITLEMENT_PLAN_REQUIRED` (below ai_pro_plus).

---

### 2.7 Pantry (F8)

All pantry routes honor `X-Workspace-Id` for shared inventory (FR-8.6, change attribution via `updatedBy`).

#### GET /pantry/items
`?view=` shortcut or filters `?location=fridge|pantry|freezer`, `?q=` (localized names). → `200 { data: PantryItem[], page }`,
`PantryItem = { id, name, localizedName, ingredientId?, quantity: { value, unit }, quality: enum{fresh,good,use_soon,poor}, mfgDate?, expiryDate?, location, brand?, barcode?, purchasePriceInr?, lowStockThreshold?, status: enum{in_stock,run_out,expired,expiring_soon}, updatedBy, updatedAt }` (FR-8.1/8.2 — `status` is server-computed).

#### POST /pantry/items
| Auth: user | Gate: item caps 40 Free / 300 Pro / 1,000 AI Pro+ / shared unlimited* Team (§9.5) |
Single `{ item }` or bulk `{ items: PantryItemInput[] }` (receipt-parse flow, FR-8.3). → `201 { data: PantryItem[] }`. Errors: `ENTITLEMENT_LIMIT`.

#### PATCH /pantry/items/:id → `200 PantryItem` (partial; logs `pantry_transactions`).
#### DELETE /pantry/items/:id → `204`.

#### GET /pantry/views/:view
`view` enum `in_stock | missing | run_out | expired | expiring_soon` (FR-8.2). `missing` = needed by planned meals/saved recipes but absent (join vs `calendar_entries` + recipe ingredients). → `200 { data: PantryItem[] | MissingItem[] }`, `MissingItem = { name, ingredientId?, neededBy: [{ source: enum{calendar,recipe}, refId, date?, quantity, unit }] }`.

#### POST /pantry/consume
Post-cook decrement (FR-8.4/5.4).
| Idempotency-Key required |
| Field | Type | Notes |
|---|---|---|
| `items` | object[] | `{ pantryItemId, quantity: { value, unit } }` — from session summary proposal or manual "cooked it" |
| `sourceSessionId?` / `sourceEntryId?` | uuid | attribution |

→ `200 { updated: PantryItem[] }` — crossing a threshold flips `status` and may emit restock reminders (FR-4.8).

#### POST /pantry/from-voice
Voice add (FR-8.3). Multipart `audio` + `locale`. → `202 { jobId }`; STT → structured line items → applied, result pushed via inbox + Realtime. Quota shared with voice notes (§9.1).

---

### 2.8 Calendar (F5)

Workspace calendar when `X-Workspace-Id` set (FR-5.1).

#### GET /calendar?from&to
`from`/`to` `YYYY-MM-DD` (range ≤ 92 days). Free tier reads/writes within a rolling **7-day** window (§9.5) — outside → `ENTITLEMENT_PLAN_REQUIRED`.
→ `200 { data: CalendarEntry[] }`, `CalendarEntry = { id, recipeId, title, coverUrl, date, slot: enum{breakfast,lunch,dinner,snack}, servings, notes?, recurrence?: { rule: string(rrule) }, inventoryFlags: [{ kind: enum{missing,insufficient,expiring}, ingredientName }], cookedAt?, createdBy }` (flags per FR-5.3).

#### POST /calendar/entries
| Field | Type | Notes |
|---|---|---|
| `recipeId` | uuid | |
| `date` / `slot` | YYYY-MM-DD / enum | |
| `servings` | number | Drives scaling before inventory checks (FR-5.5) |
| `notes?`, `recurrence?` | | |

→ `201 CalendarEntry` with `inventoryFlags` computed. Errors: `ENTITLEMENT_PLAN_REQUIRED`.

#### PATCH /calendar/entries/:id — edit servings/notes/slot; recomputes flags. → `200`.
#### PATCH /calendar/entries/:id/move — drag-move `{ date, slot }` → `200`. Recurring entries accept `scope: enum{this,following,all}`.
#### DELETE /calendar/entries/:id → `204`.

#### GET /calendar/entries/:id/reminders → `200 { data: [{ id, offsetMinutes, kind: enum{local_push} }] }`.
#### PUT /calendar/entries/:id/reminders
| Auth: user | Gate: 3 active reminders Free (§9.5) |
Replace-set: `{ reminders: [{ offsetMinutes }] }` (default  morning-of 08:00 + 60 min before). Server schedules local-notification payloads; BullMQ `reminderDispatch.job.ts` covers push fallback. → `200`. Errors: `ENTITLEMENT_LIMIT`.

#### GET /calendar/entries/:id/inventory-check
Explicit recheck (FR-5.3): quantity **and** quality/expiry per ingredient. → `200 { flags: [{ ingredientName, kind, have?: { value, unit }, need: { value, unit }, expiryDate? }], shoppingDraftHint: { items: [...] } }` — one tap → `POST /shopping/cart-drafts`.

---

### 2.9 Sharing, Cook Together & Vault (F6)

#### POST /recipes/:id/share-links
| Auth: user | Gate: 3 active links Free (§9.6) |

| Field | Type | Notes |
|---|---|---|
| `permission` | enum{view,cook_together} | FR-6.4 |
| `expiresAt?` | iso8601 | |
| `recipientPublicKey?` | string(b64) | When set, server stores the client-computed Curve25519 DEK box for E2E recipients (FR-6.3) |

→ `201 { token, url: "https://choply.app/r/{token}", permission, expiresAt? }`. Errors: `ENTITLEMENT_LIMIT`, `VAULT_KEY_MISSING` (vault recipe without wrapped key).

#### GET /share-links/:token — owner's management view → `200 { token, recipeId, permission, state: enum{active,revoked,expired}, createdAt, expiresAt? }`.
#### DELETE /share-links/:token — revoke → `204` (subsequent fetches `410 LINK_REVOKED`).

#### GET /public/r/:token
**Public** (no auth) read-only web view backing `https://choply.app/r/{token}` (FR-6.1, web viewer in scope).
→ `200 { recipe: PublicRecipe, permission, cookTogetherAvailable: bool }`. Non-vault recipes render server-side; vault recipes return `{ encrypted: true, envelope }` and decryption happens client-side with the key fragment in the URL. Errors: `LINK_REVOKED`, `LINK_EXPIRED`, `NOT_FOUND`. Aggressively rate-limited (§5.3).

#### POST /cook-together
Host a shared session (FR-6.2): host runs a Partner session; participants get live task/timer/step state.
| Field | Type | Notes |
|---|---|---|
| `sessionId` | uuid | Host's active partner session |
| `shareToken?` | string | Restrict join to link recipients |

→ `201 { id, sessionId, joinCode, realtimeChannel: "cook:{id}" }`.

#### POST /cook-together/:id/join
`{ joinCode }` (or valid share token) → `200 { realtimeChannel, supabaseRealtimeToken, state: { tasks, timers, currentPosition } }`. Errors: `NOT_FOUND`, `AUTH_FORBIDDEN`.

---

### 2.10 Workspaces (F7)

All member-management routes require `X-Workspace-Id` + role permission; enforced **server-side via middleware + RLS**, never just hidden UI (F7 acceptance).

#### POST /workspaces
| Auth: user | Gate: pro → 1 home WS (2 members), ai_pro_plus → 1 home WS (5), team → paid WS (§9.7) |
| Field | Type | Notes |
|---|---|---|
| `name` | string(1..80) | |
| `type` | enum{home,cloud_kitchen,hotel,restaurant} | FR-7.1 |
| `avatarUrl?` | string | |

→ `201 Workspace` (`{ id, name, type, plan, seats, role: "owner" }`). Errors: `ENTITLEMENT_PLAN_REQUIRED`, `ENTITLEMENT_LIMIT`.

#### GET /workspaces — caller's memberships → `200 { data: Workspace[] }`.
#### GET /workspaces/search?name= — join-request discovery (FR-7.4): exact/prefix name match, returns `{ data: [{ id, name, type, memberCount, joinPolicy: enum{request,closed} }] }`. Never leaks members/content.
#### GET /workspaces/:id → `200 Workspace` + `me: { role, permissions[] }`.
#### PATCH /workspaces/:id (Owner/Admin) / **DELETE /workspaces/:id** (Owner + `{ confirmName }`, 7-day soft-delete, FR-7.6) → `200`/`202 { purgeAt }`.

#### Members — GET /workspaces/:id/members
→ `200 { data: [{ userId, displayName, avatarUrl, role, customRoleId?, joinedAt, invitedBy? }] }`.
#### POST /workspaces/:id/members — direct add by Owner (initial adds, FR-7.2) `{ userId | email, role }` → `201`. Errors: `MEMBER_EXISTS`, `WS_SEAT_LIMIT` (extra seats ₹149/mo via billing).
#### PATCH /workspaces/:id/members/:userId — role change `{ role | customRoleId }` (needs `members.manage`; ownership transfer `{ role: "owner" }` Owner-only, FR-7.6) → `200`.
#### DELETE /workspaces/:id/members/:userId — remove (confirm + notify, FR-7.6) or self-leave → `204`.

#### POST /workspaces/:id/invites
Email invite flow (FR-7.3): `{ email, role }` → `201 { inviteId, expiresAt }` (7-day TTL). Invitee gets **push + inbox** with Accept/Decline; Owner sees pending list (resend via re-POST, revoke via DELETE on the invite).
#### POST /invites/:id/accept | /decline (invitee, matched by email) → `200 { workspaceId }` / `204`; **both parties** notified on either outcome (F7 acceptance). Errors: `INVITE_EXPIRED`, `MEMBER_EXISTS`, `WS_SEAT_LIMIT`.

#### POST /workspaces/:id/join-requests
Join-request flow (FR-7.4): `{ message? }` → `201 { requestId }`. Owner / `members.approve` roles get inbox + push.
#### POST /join-requests/:id/accept | /decline → both parties notified either way → `200 { workspaceId }` / `204`.

#### GET /workspaces/:id/audit-log
| Gate: team+ (30-day retention Team, 1–7yr Enterprise, §9.7) |
`?action=member.*|role.*|recipe.*|delete.*` + cursor → `200 { data: [{ id, actorId, action, targetType, targetId, metadata, createdAt }] }`.

#### Roles
- **GET /workspaces/:id/roles** → built-ins (`owner, admin, editor, member`) + custom bundles with `permissions[]` (permission vocabulary: `recipes.read|write|delete`, `pantry.read|write`, `calendar.read|write`, `members.invite|approve|manage`, `agents.run|confirm`, `billing.manage`, `audit.read`).
- **POST /workspaces/:id/roles** (Team+ custom roles, §9.7) `{ name, permissions[] }` → `201`. Errors: `ENTITLEMENT_PLAN_REQUIRED`.

---

### 2.11 Inbox, Notifications & Devices

#### GET /inbox
Unified inbox (invites, join requests, import completions, agent confirmations, pantry alerts, community mentions). `?unread=true` + cursor.
→ `200 { data: [{ id, kind: enum{invite,join_request,import_done,agent_confirmation,pantry_alert,mention,system}, title, body, payload, readAt?, createdAt }] }` — `payload` carries deep links (e.g. `{ inviteId, actions: ["accept","decline"] }`).

#### POST /inbox/:id/read → `204`. (`POST /inbox/read-all` also available.)

#### POST /devices
Register push token: `{ expoPushToken, platform: enum{ios,android}, deviceName?, locale }` → `201 { deviceId }`. Idempotent per token. **DELETE /devices/:id** on logout → `204`.

---

### 2.12 Memory (F11)

#### GET /memories
Browse screen (FR-11.4). `?category=cook_history|preference|session_summary|dietary` + cursor. Retention: 30d Free / 2y Pro / full AI Pro+ (§9.6) — older rows return `ENTITLEMENT_PLAN_REQUIRED`-flagged tombstones.
→ `200 { data: [{ id, category, text, recipeId?, cookedAt?, source: enum{session,chat,manual}, createdAt }] }`.

#### POST /memories/recall
Semantic recall (FR-11.2) — "that thing I made two years ago with spinach and paneer".
| Field | Type | Notes |
|---|---|---|
| `query` | string(1..1000) | partial clues OK |
| `limit?` | int(1..10) | default 5 |

→ `200 { candidates: [{ memoryId, recipeId?, title, cookedAt, snippet, score }] }` — always includes **name + timestamp** for the one-tap-open card. pgvector HNSW over `memories.embedding` + structured filters.

#### PATCH /memories/:id — edit text/category toggles → `200`.
#### DELETE /memories/:id → `204`.
#### POST /memories/wipe — "forget everything" `{ confirm: true, categories?: [...] }` → `202 { jobId }` (async purge incl. embeddings).

---

### 2.13 Community (F12)

#### GET /channels — discovery `?q=&mine=true` → `200 { data: [{ id, name, description, coverUrl, visibility: enum{public,private}, memberCount, isMember, role? }] }`.
#### POST /channels — `{ name, description?, coverUrl?, visibility }` → `201`; creator becomes channel owner/moderator (FR-12.2).
#### POST /channels/:id/join — public → instant `200`; private → `202 { status: "pending" }` (owner approval).
#### POST /channels/:id/leave → `204`.

#### GET /channels/:id/posts — feed, ≤2s freshness (F12 acceptance) → `200 { data: Post[], page }`, `Post = { id, author: { id, displayName, avatarUrl, cookedCount }, kind: enum{recipe,tip,photo}, recipeId?, text?, mediaUrls[], likeCount, commentCount, likedByMe, pinned, createdAt }`.
#### POST /channels/:id/posts — `{ kind, recipeId?, text?, mediaUrls? }` → `201` (recipe posts render the rich card, FR-12.3; moderation pipeline screens async, `reports` + auto-filters per FR-12.4).

#### POST /posts/:id/add-to-library
Files the post's structured recipe into the caller's library (FR-12.3), respecting import caps. → `201 { recipeId }`. Errors: `ENTITLEMENT_LIMIT`, `NOT_FOUND`.

#### Comments & likes
- **GET /posts/:id/comments** (cursor) · **POST /posts/:id/comments** `{ text }` → `201` · **DELETE /comments/:id** (author or channel moderator) → `204`.
- **POST /posts/:id/like** / **DELETE /posts/:id/like** → `200 { likeCount }` (idempotent).

#### POST /reports
`{ targetType: enum{post,comment,channel,user}, targetId, reason: enum{spam,nsfw,harassment,ip,other}, details? }` → `201 { reportId }` — lands in the moderation queue (auto + human, FR-12.4). Workspace content is never reportable here because it never appears in community (FR-12.4).

---

### 2.14 Billing

#### GET /billing/plans
**Public**. → `200 { data: [{ id: enum{free,pro,ai_pro_plus,team,enterprise}, monthlyInr, yearlyInr, features }], addons: [{ id: enum{minutes_60,minutes_300,extra_seat,extra_workspace,priority_voice}, priceInr }] }` — mirrors PRD §8 exactly (₹349/₹2,999 Pro; ₹699/₹5,999 AI Pro+; ₹2,499/₹22,999 Team; add-ons ₹99/₹399/₹149/₹2,499/₹79).

#### GET /billing/entitlements
→ `200 { plan, source: enum{revenuecat,razorpay,manual}, expiresAt?, entitlements: { socialImportsPerMonth, voiceNotesPerMonth, discoveryMsgsPerDay, partnerMinutesPerMonth, agentCaps: {...}, pantryItems, shareLinks, reminders, calendarWindowDays, memoryRetentionDays, chatRetentionDays, workspaces, seatsPerWorkspace, auditRetentionDays, visionMode: enum{none,trial,limited,full}, aiVoices: string[] } }` — the **typed mirror of PRD §9**; clients cache ≤5 min.

#### GET /billing/usage
→ `200 { periodStart, periodEnd, counters: [{ key, used, limit, resetsAt }] }` — every §9 counter (imports, voice notes, messages, minutes incl. add-on breakdown, agent runs by type, pantry items, share links, reminders, seats).

#### POST /billing/addons
Purchase add-on minutes/seats (store IAP via RevenueCat receipt or Razorpay order).
| Field | Type | Notes |
|---|---|---|
| `addonId` | enum (above) | |
| `rail` | enum{revenuecat,razorpay} | |
| `receiptOrOrderId` | string | Store receipt / Razorpay order id |

→ `201 { addonPurchaseId, applied: { minutesAdded? | seatsAdded? } }`. Server verifies with the provider before crediting. Errors: `PROVIDER_ERROR`, `VALIDATION_FAILED`, `ENTITLEMENT_PLAN_REQUIRED` (seat add-on without Team).

#### POST /billing/revenuecat/webhook · POST /billing/razorpay/webhook
**Webhook** (§4) — server-to-server entitlement lifecycle.

---

## 3. Realtime contracts

Three transports; the app multiplexes all three.

### 3.1 Supabase Realtime (Postgres CDC channels)
Channel naming: `{domain}:{scopeId}` where scopeId = `user:{userId}` (personal) or `ws:{workspaceId}` (workspace). Auth via Supabase Realtime JWT; RLS applies to subscribed tables.

| Channel | Tables / events | Payload (camelCase) |
|---|---|---|
| `pantry:{scopeId}` | `pantry_items` INSERT/UPDATE/DELETE | full `PantryItem` + `updatedBy` |
| `calendar:{scopeId}` | `calendar_entries` changes | full `CalendarEntry` (flags recomputed) |
| `tasks:{sessionId}` → `partner:{sessionId}` | `session_tasks`, `session_timers` | `SessionTask` / timer state |
| `inbox:{userId}` | `inbox_items` INSERT | inbox item (badge update) |
| `cook:{cookTogetherId}` | host session projection | `{ tasks, timers, currentPosition, chatMessage? }` (FR-6.2) |

Note: PowerSync handles offline-first table sync for recipes/pantry/calendar; the Realtime channels above are for **live collaboration hints** (presence-style freshness), not the source of truth.

### 3.2 LiveKit data channel (in-session, FR-3.x)
Topic `choply.control` on the session room; JSON messages:

```jsonc
// server → client
{ "type": "task.update",   "task": SessionTask }                       // auto/manual ticks (FR-3.7)
{ "type": "timer.set",     "timer": { "id", "label", "endsAt" } }      // FR-3.8
{ "type": "timer.done",    "timerId": "…" }
{ "type": "subtitle",      "text": "…", "final": false, "locale": "hi-IN" }  // live subtitles (FR-3.2)
{ "type": "replan",        "substitution": {...}, "affectedTaskIds": [] }    // FR-3.5
{ "type": "vision.flag",   "kind": "off_path", "message": "Onions are browning too fast" }  // FR-3.4
{ "type": "session.ending","reason": "auto" }                          // FR-3.9
{ "type": "resumption",    "token": "…" }                              // FR-3.10 rotation
// client → server
{ "type": "task.manual",   "taskId": "…", "status": "done" }
{ "type": "user.text",     "text": "how much salt?" }                  // typed fallback (FR-3.2)
{ "type": "barge_in" }                                                 // telemetry (FR-3.2)
```

### 3.3 SSE (AI Discovery streaming)
`POST /ai/chats/:id/messages` → `text/event-stream` (§2.3): events `token`, `sources`, `proposal`, `done`, `error`. Client sends `Last-Event-ID` on reconnect; server replays from message buffer.

---

## 4. Inbound webhooks (server-to-server)

| Endpoint | Provider | Verification | Handled events |
|---|---|---|---|
| `POST /billing/revenuecat/webhook` | RevenueCat | `Authorization` header shared secret | `INITIAL_PURCHASE`, `RENEWAL`, `CANCELLATION`, `EXPIRATION`, `PRODUCT_CHANGE` → upsert `subscriptions`, recompute entitlements |
| `POST /billing/razorpay/webhook` | Razorpay | `X-Razorpay-Signature` HMAC-SHA256 | `payment.captured`, `subscription.activated/halted/charged`, mandate events (UPI Autopay) → entitlements + GST invoice records |
| `POST /webhooks/ondc` *(future, v1.5)* | ONDC/Beckn | Beckn `Authorization` signature | `on_status`, `on_confirm` callbacks for buyer-side transactions (`03-Tech-Stack.md` §7) — returns `ACK` immediately, async processing |
| `POST /webhooks/trigger` | Trigger.dev | `X-Trigger-Signature` | job callbacks: `extractRecipe` → update `imports`; `sessionSummary` → write memory + inbox; `memoryEmbed`, `visionDiff`, `reminderDispatch`, `expirySweep`, `groceryPriceRefresh` completions |

Rules: signature verification **before** parsing; all deliveries logged to `billing_events` / job tables with raw payload hash; idempotent on provider event ID; 2xx only after durable enqueue (never process inline); replay-safe.

---

## 5. Security

### 5.1 Middleware order (every authenticated route, Hono)
```
requestId → rateLimit → authn (Supabase JWT)
          → workspaceRole (X-Workspace-Id membership + permission)
          → entitlement (plan gate + usage counter, PRD §9)
          → idempotency (where required)
          → validate (zod schema from packages/shared)
          → handler
```
Failure short-circuits with the §1.9 error model. Entitlement checks read the **same typed constants** as `GET /billing/entitlements` (`packages/shared/constants/plans.ts`) — single source of truth.

### 5.2 RLS reliance
Supabase Row-Level Security is the **second** enforcement layer (defense in depth) on all user tables: owner-based policies on personal tables, membership-based on workspace tables (`workspace_members` join), role permissions for mutations. The API connects as the end user (JWT passthrough) so RLS always evaluates with real identity; a service role is used only inside workers/webhooks. Member-role users are blocked server-side even if the UI bugs out (F7 acceptance). Full policies in `packages/db/rls/`.

### 5.3 Rate-limit table (edge token buckets)

| Bucket | Free | Pro | AI Pro+ | Team | Scope |
|---|---|---|---|---|---|
| General API | 300/min | 600/min | 900/min | 1,200/min per seat | user |
| `POST /imports` | 10/min | 30/min | 30/min | 60/min | user |
| Discovery messages | plan counter (15/day) | 100/day | fair-use | pooled | user/ws |
| Partner session create | 5/hr | 10/hr | 20/hr | 20/hr per seat | user |
| Agent runs | plan caps §9.4 | | | | user/ws |
| `GET /public/r/:token` | 60/min per IP | — | — | — | ip |
| Voice uploads | 5/hr | 20/hr | 40/hr | 40/hr | user |
| Webhooks | provider-bounded; signature-verified, replay-protected | | | | provider |

429s always include `Retry-After`. AI cost guardrails (per-session ceilings, fair-use soft caps) live in the entitlement service, not the edge bucket (PRD §10).

### 5.4 Additional controls
- E2E vault content is ciphertext at the API boundary; `VAULT_KEY_MISSING` gates vault reads; server never sees DEKs (F6, `10-Security-RBAC-E2E.md`).
- LiveKit participant tokens and Gemini ephemeral tokens are short-lived (≤ session TTL), minted server-side only.
- Camera frames stream directly client→Gemini/LiveKit and are not persisted (FR-3.13); R2 signed URLs expire in 15 min.
- Audit: every mutation in workspace scope writes `workspace_audit_log`; every agent run writes `agent_runs` with tool-call detail (FR-4.9).

*Cross-references: PRD → `01-PRD.md` (FR IDs, §8 pricing, §9 entitlements); stack → `03-Tech-Stack.md`; flows/state machines → `08-User-Flows.md`; AI internals → `09-AI-System-Design.md`; security design → `10-Security-RBAC-E2E.md`.*
