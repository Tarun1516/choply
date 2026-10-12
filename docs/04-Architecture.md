# Choply — High-Level Architecture

> System architecture for the Choply Cooking Partner platform. Binds the decisions locked in `03-Tech-Stack.md` (D1–D12) to concrete components, data flows, scaling and reliability strategies. Table/resource names follow `06-API-Specification.md` §0; schema detail lives in `05-Data-Model.md`; crypto and RBAC internals live in `10-Security-RBAC-E2E.md` (whose KEK→UMK→DEK→RCK hierarchy and RLS approach this document mirrors, using the 06 §0 canonical table names).

---

## 1. Overview & Principles

Choply is a mobile-first, AI-native system with four runtime planes:

1. **Client plane** — one React Native + Expo codebase (D1) for iOS + Android, offline-first via PowerSync→SQLite, with native share extensions, camera/mic, and background audio.
2. **API plane** — Hono on Cloudflare Workers in front of **Neon Postgres 16 + pgvector** (pooled connection string; migrated from Supabase-hosted Postgres per `adr/0013`), with **Clerk** as the identity provider (`adr/0012`), Cloudflare R2 for media, and Supabase retained for transient client uploads/Realtime where used. Stateless, edge-deployed, entitlement-enforcing.
3. **Async plane** — Trigger.dev for long AI pipelines (recipe extraction, agent runs, session summaries), BullMQ + Upstash Redis for fan-out (push notifications, reminders, sweeps). Media in Cloudflare R2 (zero egress, D12).
4. **Live plane** — LiveKit Cloud transport bridging the mobile client to Gemini Live (primary, D2) or OpenAI Realtime (fallback), with ephemeral tokens so media never transits our API.

**Architectural principles (normative):**

- **Offline-first.** Recipes, pantry, and calendar must work in airplane mode (FR-1.8). PowerSync syncs Postgres→SQLite; writes queue locally and reconcile through the API. Supabase Realtime channels carry *collaboration hints* (live ticks, inbox badges), not the source of truth (06 §3.1).
- **Media doesn't hairpin through our API (PRD §10).** Live session audio/video flows app ↔ LiveKit ↔ Gemini over DTLS-SRTP, authorized by short-lived ephemeral tokens minted server-side after entitlement checks. The API meters and authorizes; it never terminates media. Camera frames are process-only, never persisted (FR-3.13).
- **One MCP tool layer (D5).** All Choply capabilities — recipe search, pantry, cart, calendar, memory, import — are authored once as MCP servers in `packages/ai`. Gemini Live function-calling (in-session tools) and Mastra agents (async Agent Hub) consume the *same* tool layer, so a tool bug is fixed once and behavior is consistent between the live partner and background agents.
- **Cost-guardrailed AI (PRD §10).** Every AI-spending route passes the entitlement middleware backed by `usage_counters`; per-plan hard caps, per-session cost ceilings, model routing (Gemini Flash for structuring, frontier models only for high-stakes reasoning), and fair-use soft caps on "unlimited*" tiers. Fail closed: over-cap → typed `402` errors the client turns into paywalls, never silent cutoffs.
- **Defense in depth.** API middleware (authn → workspace role → entitlement → idempotency → zod) is layer one; Postgres RLS is the final enforcement layer evaluated with real user identity (06 §5.2). The service role key exists only inside workers/webhooks.
- **Honest-but-curious server.** Vault-enabled recipe content is E2E ciphertext at every server boundary (KEK→UMK→DEK→RCK, D8). The architecture treats the DB dump as a hostile artifact.

---

## 2. System Context

```mermaid
flowchart LR
    subgraph Client["User devices"]
        APP["Choply mobile app<br/>Expo RN · iOS + Android<br/>(share extension, camera, mic,<br/>PowerSync SQLite, libsodium)"]
    end

    subgraph Choply["Choply platform"]
        API["Hono API<br/>Cloudflare Workers"]
        SB[("Neon Postgres 16 + pgvector<br/>(pooled; migrated from Supabase,<br/>adr/0013) · Supabase Storage<br/>transient uploads · Realtime")]
        CL["Clerk (IdP)<br/>OTP · Google · Apple · SAML<br/>(adr/0012)"]
        PS["PowerSync service<br/>(Postgres→SQLite sync)"]
        TRIG["Trigger.dev<br/>long AI pipelines"]
        BMQ["BullMQ workers<br/>+ Upstash Redis"]
        R2[("Cloudflare R2<br/>media, zero egress")]
        AGENTH["LiveKit Agents host<br/>(session bridge, vision-diff worker)"]
    end

    subgraph LiveAI["Live & AI providers"]
        LK["LiveKit Cloud<br/>WebRTC transport"]
        GL["Gemini Live API<br/>native audio + 1 FPS video"]
        GF["Gemini Flash<br/>extraction · structuring · vision diff"]
        OAI["OpenAI Realtime API<br/>(fallback)"]
        SARV["Sarvam<br/>Indic STT/TTS"]
        DG["Deepgram<br/>EN async STT"]
    end

    subgraph External["External services"]
        SOCIAL["Apify / yt-dlp<br/>IG · TikTok · YT · Pinterest fetch"]
        GROC["ONDC + quick-commerce<br/>Blinkit/Zepto/Instamart/BigBasket<br/>deep links"]
        RC["RevenueCat<br/>store IAP entitlements"]
        RZP["Razorpay<br/>UPI/cards · mandates · GST invoices"]
        XP["Expo Push<br/>FCM/APNs"]
        OBS["Sentry + PostHog<br/>crash & product analytics"]
    end

    APP -- "REST/JSON · Supabase JWT" --> API
    APP -- "sync rules" --> PS
    APP -- "Realtime channels" --> SB
    APP -- "auth: OTP / OAuth / SAML" --> CL
    APP -- "audio + 1 FPS frames (DTLS-SRTP)" --> LK
    API -- "verify JWTs (JWKS)" --> CL
    API --> SB
    PS --> SB
    API -- "enqueue" --> TRIG
    API -- "enqueue" --> BMQ
    TRIG --> SB
    BMQ --> SB
    TRIG --> SOCIAL
    TRIG --> GF
    TRIG --> SARV
    TRIG --> DG
    TRIG --> R2
    LK --> AGENTH
    AGENTH -- "ephemeral token session" --> GL
    AGENTH -- "fallback" --> OAI
    AGENTH -- "MCP tool calls" --> API
    AGENTH -- "vision-diff passes" --> GF
    API -- "mint tokens" --> LK
    API -- "deep link / ONDC init hand-off" --> GROC
    RC -- "entitlement webhook" --> API
    RZP -- "payment webhook" --> API
    BMQ -- "push dispatch" --> XP
    XP --> APP
    API --> OBS
    TRIG --> OBS
```

**Boundary notes** (trust zones per `10-Security-RBAC-E2E.md` §1.3): plaintext vault recipes never leave the device; camera frames never touch Postgres/R2; ingestion fetchers run network-isolated (SSRF guard stack §6.4 of the security doc); AI providers receive minimum per-session context.

---

## 3. Container Diagram

```mermaid
flowchart TB
    subgraph Mono["Turborepo + pnpm monorepo"]
        subgraph Apps["apps/"]
            MOB["apps/mobile<br/>Expo SDK 57+ RN · TS strict<br/>Expo Router · TanStack Query<br/>PowerSync SQLite · expo-share-intent<br/>LiveKit RN SDK · react-native-libsodium<br/>NativeWind + design tokens"]
            API2["apps/api<br/>Hono on Cloudflare Workers<br/>middleware chain §5.1 (06)<br/>zod validation · entitlement service<br/>token mint (LiveKit + Gemini ephemeral)<br/>Mastra mounted as Hono routes"]
            WRK["apps/workers<br/>Trigger.dev tasks:<br/>extractRecipe · sessionSummary · memoryEmbed<br/>visionDiff · agentRun · sweeps<br/>BullMQ: reminderDispatch · notify · expirySweep"]
        end
        subgraph Packages["packages/"]
            SHR["packages/shared<br/>zod schemas · plan constants<br/>(single source of truth for §9 entitlements)<br/>types · i18n keys"]
            DB["packages/db<br/>Drizzle ORM schema + migrations<br/>packages/db/rls/ policy files<br/>seed: ~500 canonical ingredients"]
            AI["packages/ai<br/>Mastra agents + workflows (suspend/resume)<br/>MCP servers: recipeTools · pantryTools<br/>cartTools · calendarTools · memoryTools · importTools<br/>model routing · prompts · evals"]
        end
        MOB --> SHR
        API2 --> SHR
        API2 --> DB
        API2 --> AI
        WRK --> DB
        WRK --> AI
        MOB --> AI
    end

    subgraph Data["Supabase Pro (Mumbai region)"]
        PG[("Postgres 16<br/>+ pgvector (HNSW)<br/>RLS on every table")]
        AUTH["Clerk (IdP)<br/>phone OTP · Google · Apple · SAML (Ent.)<br/>adr/0012-clerk-auth.md"]
        RT["Supabase Realtime<br/>CDC channels"]
        STOR["Supabase Storage<br/>transient uploads"]
        SUPA["Supavisor<br/>connection pooling"]
        PG --- SUPA
    end

    PSync["PowerSync Cloud<br/>sync rules → per-user / per-workspace buckets"]
    LKC["LiveKit Cloud<br/>rooms · data channels<br/>agents bridge to Gemini/OpenAI"]
    R2B[("Cloudflare R2<br/>recipe media, receipts,<br/>session photos, PDF exports")]

    MOB -- "JWT" --> AUTH
    MOB -- "sync" --> PSync
    MOB -- "channels" --> RT
    MOB -- "WebRTC" --> LKC
    MOB -- "signed URLs (15 min)" --> R2B
    API2 -- "user JWT passthrough (RLS)" --> SUPA
    WRK -- "service role (workers only)" --> SUPA
    PSync --> PG
    LKC -- "webhooks" --> API2
    WRK --> R2B
```

**Key container decisions:**
- `apps/api` is **stateless** — all session state lives in Postgres or the LiveKit room; Workers scale to zero and burst horizontally.
- `packages/shared/constants/plans.ts` is the single source of truth for the PRD §9 entitlement matrix; the API middleware, the mobile paywall renderer, and `GET /billing/entitlements` all read it.
- `packages/ai` MCP servers are consumed three ways: (1) LiveKit Agents host maps them to Gemini Live function declarations; (2) Mastra agents call them in Trigger.dev runs; (3) the API exposes a thin internal route for the agent host.
- Drizzle migrations in `packages/db` are the only schema mutation path; RLS policies ship as separate SQL files in `packages/db/rls/` with a CI check that every table has RLS enabled.

---

## 4. Core Flows

### 4.1 F1 — Share ingestion pipeline (FR-1.1 … FR-1.4, D6)

```mermaid
sequenceDiagram
    autonumber
    participant EXT as Share extension<br/>(iOS/Android)
    participant APP as Mobile app
    participant API as Hono API (Workers)
    participant DB as Supabase Postgres
    participant TD as Trigger.dev<br/>extractRecipe.job
    participant F as Fetcher chain<br/>oEmbed/og → yt-dlp → Apify<br/>(SSRF-guarded pool)
    participant G as Gemini Flash<br/>video understanding
    participant RT as Supabase Realtime
    participant PUSH as BullMQ → Expo Push

    EXT->>APP: shared URL/text/media (expo-share-intent)
    Note over APP: offline? cache locally, replay on login (FR-1.1)
    APP->>API: POST /imports {kind, url} + Idempotency-Key
    API->>API: middleware: authn → entitlement (10/mo Free) → idempotency → zod
    API->>DB: canonical-URL dedupe check (per user)
    alt duplicate
        DB-->>API: existing recipe
        API-->>APP: 200 {importId, status:"ready", duplicate:true} (no quota charge, FR-1.4)
    else new
        API->>DB: INSERT imports(status='queued') + import_jobs
        API->>TD: enqueue extractRecipe {importId}
        API-->>APP: 202 {importId, status:"queued"}
        TD->>F: resolve URL → metadata (oEmbed/og-tags)
        F-->>TD: {platform, author, thumbnail, videoUrl?}
        alt video post
            TD->>F: fetch video (yt-dlp, Apify fallback; no full-video storage — D6/ToS posture)
            F-->>TD: transient MP4 stream
            TD->>G: video understanding direct → structured output (schema.org/Recipe)
        else image/screenshot
            TD->>G: vision OCR + structuring
        else text post
            TD->>G: LLM structuring
        end
        G-->>TD: Recipe JSON candidate
        TD->>TD: zod validate (packages/shared) · confidence score · not-a-recipe check
        alt valid recipe
            TD->>DB: INSERT recipes + recipe_steps + recipe_ingredients + recipe_media<br/>UPDATE imports(status='ready', recipe_id), import_jobs(fetcher_used, confidence)
            TD->>RT: inbox_items INSERT → inbox:{userId} event
            TD->>PUSH: "Recipe saved" push
            PUSH-->>APP: toast + push (≤60s p95)
        else not a recipe / failure
            TD->>DB: imports(status='not_a_recipe'|'failed', details.stage)
            Note over TD: auto-retry ×3 exponential backoff (PRD §10);<br/>terminal → user can retry / edit / save-as-bookmark (FR-1.3)
        end
    end
```

**Guards:** fetchers run in a network-isolated pool with scheme allowlist, DNS+IP denylist re-validated per redirect, 20s timeouts, 100MB cap, 60-min video rejection (`UNSUPPORTED_MEDIA`). Schema-constrained Gemini output + zod keeps hallucinated recipes out of the library.

### 4.2 F3 — Cooking Partner live session (FR-3.1 … FR-3.13, D2/D3/D5)

```mermaid
sequenceDiagram
    autonumber
    participant APP as Mobile app
    participant API as Hono API
    participant DB as Supabase Postgres
    participant LK as LiveKit Cloud
    participant AGT as LiveKit Agents host<br/>(session bridge + MCP client)
    participant GL as Gemini Live<br/>(OpenAI Realtime = fallback)
    participant VD as Vision-diff worker<br/>(Trigger.dev, Gemini Flash)
    participant RT as Supabase Realtime<br/>channel partner:{sessionId}

    APP->>API: POST /partner/sessions {recipeId, camera, language} + Idempotency-Key
    API->>API: entitlement: minutes balance > 0 · vision gate (§9.3) · language gate
    API->>DB: INSERT partner_sessions + session_tasks (compiled task list FR-3.7)<br/>reserve minutes
    API->>LK: create room + participant token
    API->>API: mint Gemini ephemeral token (15-min TTL, single-use)
    API-->>APP: 201 {sessionId, livekit{url,room,token}, gemini{ephemeralToken}, tasks[], resumptionToken}
    APP->>LK: join room (mic; camera on/off per FR-3.1)
    LK->>AGT: dispatch session agent
    AGT->>GL: open session w/ ephemeral token (native audio; 1 FPS JPEG frames in-band)
    Note over APP,GL: media flows app ↔ LiveKit ↔ Gemini (DTLS-SRTP)<br/>— never through Choply API (PRD §10)

    loop Live conversation
        APP->>LK: audio stream (+ frames @1 FPS if camera on)
        GL-->>AGT: function call e.g. complete_task / set_timer / substitution_replan
        AGT->>API: MCP tool call (packages/ai — same layer as Mastra agents)
        API->>DB: UPDATE session_tasks / session_timers<br/>INSERT session_events (substitution|barge_in|replan|vision_flag)
        DB->>RT: CDC → partner:{sessionId} broadcast
        RT-->>APP: task tick / timer state (cook-together viewers too, FR-6.2)
        AGT-->>LK: data channel topic choply.control:<br/>task.update · timer.set · subtitle · replan · vision.flag
        LK-->>APP: live subtitles (white text + 70% scrim, FR-3.2)
    end

    par Async vision path-check (FR-3.4)
        VD->>LK: subscribe frame thumbnails
        VD->>VD: Gemini Flash diff vs expected step state (~20 passes/session)
        VD-->>AGT: off-path signal ("onions browning too fast")
        AGT-->>APP: vision.flag nudge + GL proactive audio
    end

    Note over AGT,GL: caps: ~2 min video / ~15 min audio / ~10 min per WebSocket (D3)
    AGT->>AGT: sliding-window context compression; rotate resumption token (2h validity);<br/>GoAway → transparent re-connect
    AGT-->>APP: data channel resumption {token}
    APP->>API: POST /partner/sessions/:id/end {reason: user|auto|error}
    API->>DB: settle minutes → usage_counters; partner_sessions(status='ended')
    API->>TD: sessionSummary.job → memories + memory_embeddings (F11)<br/>+ pantry-decrement proposal (FR-3.11/5.4)
    API-->>APP: 200 {minutesUsed, summary, pantryDecrementProposal}
```

**Fallbacks:** Gemini Live errors/quota → LiveKit agent re-bridges to OpenAI Realtime (frames injected as images, no continuous video); REST `PATCH .../tasks/:taskId` mirrors data-channel ticks; kill-app → relaunch → "Resume session?" restores task state from PowerSync-local copy (FR-3.10).

### 4.3 F4 — Shopping Agent run (FR-4.1/4.2/4.9, D5/D11)

```mermaid
sequenceDiagram
    autonumber
    participant APP as Mobile app
    participant API as Hono API
    participant DB as Supabase Postgres
    participant TD as Trigger.dev<br/>Mastra agent runtime
    participant MCP as MCP tools<br/>recipeTools · pantryTools · cartTools
    participant PR as Price/product search<br/>(quick-commerce data APIs)
    participant PUSH as BullMQ → Expo Push
    participant GROC as Quick-commerce app /<br/>ONDC buyer network

    APP->>API: POST /agents/shopping/runs {recipeIds[3], mode:"missing"} + Idempotency-Key
    API->>API: gates: plan cap (5 drafts/mo Pro…) · AGENT_CAP hard cap
    API->>DB: INSERT agent_runs(status='queued')
    API-->>APP: 202 {runId}
    TD->>DB: run started (status='running')
    TD->>MCP: recipeTools.getIngredients(recipeIds, servings)
    MCP-->>TD: consolidated ingredient list
    TD->>MCP: pantryTools.delta(ingredients) — qty AND quality/expiry aware (FR-5.3)
    MCP-->>TD: missing-items delta (60% pantry overlap → 40% missing)
    TD->>PR: product search per platform (Blinkit/Zepto/Instamart/BigBasket)
    PR-->>TD: matches {platform, title, priceInr, available, deepLink}
    TD->>DB: INSERT shopping_carts + shopping_cart_items;<br/>UPDATE agent_runs(status='awaiting_confirmation', requiresConfirmation)
    TD->>PUSH: "Cart draft ready — ₹X across 3 platforms"
    PUSH-->>APP: push + inbox_items(agent_confirmation)
    APP->>API: POST /agents/runs/:id/confirm {approve:true}
    API->>DB: role check (Team: agents.autobuy / role-gated confirm)
    API->>TD: resume suspended Mastra workflow
    TD->>API: POST /shopping/carts/:id/checkout {platform, mode}
    alt deep_link (v1 default, D11 phase 1)
        API-->>APP: 200 {handoff:{type:"deep_link", url}} → opens grocery app with cart
    else ondc_init (v1.5, where available)
        API->>GROC: Beckn init → transactionId
        GROC-->>APP: on_status callbacks via webhook
    end
    TD->>DB: agent_runs(status='succeeded', tool_calls[], cost_usd) — Run History (FR-4.9)
    Note over TD: price drift >10% at checkout → 409 CONFLICT, re-confirm (F4 edge);<br/>auto-buy only via this confirm path, caps ≤₹15,000 (UPI Autopay), never direct
```

### 4.4 F7 — Workspace invite flow (FR-7.3)

```mermaid
sequenceDiagram
    autonumber
    participant OWN as Owner app
    participant API as Hono API
    participant DB as Supabase Postgres
    participant BMQ as BullMQ notify job
    participant RT as Supabase Realtime<br/>inbox:{userId}
    participant PUSH as Expo Push
    participant INV as Invitee app

    OWN->>API: POST /workspaces/:id/invites {email, role} (X-Workspace-Id)
    API->>API: middleware: authn → workspaceRole(members.invite) → seat pre-check
    API->>DB: INSERT workspace_invites(status='pending', expires now()+7d)<br/>INSERT workspace_audit_log(ws_invite_sent)
    API-->>OWN: 201 {inviteId, expiresAt}
    API->>BMQ: enqueue notify(invitee)
    BMQ->>DB: INSERT inbox_items(kind='invite', payload{inviteId, actions:[accept,decline]})
    DB->>RT: inbox:{inviteeUserId} INSERT event
    BMQ->>PUSH: "{Owner} invited you to join {Workspace}"
    PUSH-->>INV: push + inbox badge (both per FR-7.3)
    alt Accept
        INV->>API: POST /invites/:id/accept
        API->>API: verified-email match (citext) · token valid · single-use
        API->>DB: TXN: SELECT workspace FOR UPDATE (seat re-check, no TOCTOU)<br/>INSERT workspace_members · UPDATE invite(status='accepted')<br/>INSERT workspace_audit_log(ws_invite_resolved{accept})
        DB-->>API: committed
        API->>BMQ: notify BOTH parties (FR-7.3/F7 acceptance)
        BMQ->>PUSH: push to Owner ("{X} joined {WS}") AND to Invitee ("Welcome to {WS}")
        BMQ->>DB: inbox_items for both
        API-->>INV: 200 {workspaceId}
    else Decline
        INV->>API: POST /invites/:id/decline
        API->>DB: UPDATE invite(status='declined') + audit row
        API->>BMQ: notify BOTH parties (declined)
        API-->>INV: 204
    end
    Note over API,DB: expired token → 410 INVITE_EXPIRED; anti-enumeration 404s with jitter;<br/>join-request flow (FR-7.4) is symmetric with members.approve as the resolver role
```

---

## 5. Environments, Deployment & Secrets

### 5.1 Environments

| Env | Mobile | API | Supabase | Jobs | LiveKit | Purpose |
|---|---|---|---|---|---|---|
| **dev** | Expo dev client, local PowerSync | `wrangler dev` / local Hono | Supabase CLI local stack (Docker) | Trigger.dev `dev` CLI, local Redis | LiveKit dev project | Inner loop; seeded fixtures (~500 ingredients, demo workspace) |
| **staging** | EAS internal distribution build | Workers `staging` env (`api-staging.choply.app`) | Staging Supabase project (Mumbai), PITR off | Trigger.dev staging, Upstash dev DB | LiveKit staging project | PR-preview deploys, QA, restore drills, RLS regression suite |
| **prod** | EAS Build → App Store / Play | Workers `production` (`api.choply.app`) | Supabase Pro (Mumbai), PITR on (pre-M5), daily backups | Trigger.dev prod, Upstash prod | LiveKit Cloud prod | Real traffic; canary via Workers gradual deployments |

Promotions: PR → staging auto-deploy → tag → prod. Database migrations (Drizzle) apply via CI to staging first, then prod in the same release pipeline; RLS files in `packages/db/rls/` apply with the same migration run. EAS Update ships JS-only hotfixes (prompt/logic iteration) without store review; native changes go through full EAS Build/Submit.

### 5.2 Deployment topology

- **GitHub Actions** CI: typecheck → lint (zod-coverage, RLS-coverage) → unit → API contract tests → `gitleaks`/dep scans → deploy.
- **apps/api**: `wrangler deploy` per environment; secrets via Workers secrets.
- **apps/workers**: Trigger.dev deploy per environment; BullMQ workers on a small container host (Fly.io-class) with Upstash Redis.
- **apps/mobile**: EAS Build/Submit per release train; EAS Update channels `staging`/`production`.
- **Web viewer** (`choply.app/r/{token}`): static page on Cloudflare Pages with the hardened CSP from `10-Security-RBAC-E2E.md` §6.7; libsodium-wasm decrypts client-side from the URL fragment.

### 5.3 Secrets summary (mirror of security doc §8.1)

| Secret | Location | Purpose |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Workers API + job workers only | Server-side writes (bypasses RLS — guarded) |
| `SUPABASE_JWT_SECRET` / JWKS URL | API | User JWT verification |
| `GEMINI_API_KEY`, `OPENAI_API_KEY` | LiveKit Agents host | Live sessions + Flash extraction (never client) |
| `SARVAM_API_KEY` | workers | Indic STT/TTS |
| `APIFY_API_TOKEN` | workers | Social ingestion |
| `LIVEKIT_API_KEY/SECRET` | API | Room/participant token mint |
| `RAZORPAY_KEY_ID/SECRET`, `RAZORPAY_WEBHOOK_SECRET` | API | Payments + webhook verify |
| `REVENUECAT_WEBHOOK_AUTH` | API | Webhook verify |
| `LINKED_ACCOUNT_KEK` | API + workers | AES-256-GCM wrap of grocery tokens (`linked_accounts`) |
| `SENTRY_DSN`, `POSTHOG_KEY` | API/workers | Observability |

Rule zero: **no secrets in the app binary or repo** (CI `gitleaks` gate). The app ships only the Supabase anon key, RevenueCat public SDK key, and PostHog public key.

---

## 6. Scaling

| Dimension | Strategy |
|---|---|
| **Live session scale** | Ephemeral-token direct connect: clients attach to LiveKit Cloud + Gemini Live directly; our API does zero media proxying, so session count scales with LiveKit/Gemini quotas, not our Workers. LiveKit Agents host autoscales per room dispatch; OpenAI fallback absorbs Gemini quota spikes. |
| **API** | Stateless Hono on Cloudflare Workers — global anycast, automatic horizontal scale; CPU-bound work (PDF export, structuring) pushed to Trigger.dev so Workers stay under CPU limits. |
| **Job queues** | Trigger.dev autoscales long pipelines; BullMQ concurrency tuned per queue (ingestion vs notifications); ingestion fan-out bounded by per-platform fetcher rate budgets and Apify concurrency. |
| **Postgres connections** | **Supavisor** transaction pooling in front of Postgres 16; API connects per-request with user JWT passthrough; workers use a small service-role pool. |
| **Vector memory** | pgvector **HNSW** index (`vector_cosine_ops`) on `memory_embeddings`; per-user memory is thousands of vectors → millions of rows total is comfortable; Qdrant migration path documented at ~10M vectors (D10). |
| **Media** | R2 zero egress (D12): recipe images/thumbnails served via signed URLs and CDN cache; no egress bill growth with MAU. |
| **Offline sync** | PowerSync buckets partition sync load: per-user buckets for personal data, per-workspace buckets for shared data — a workspace member never downloads another user's personal bucket; server-only tables (billing, vault recipient keys) never sync. |
| **Realtime** | Supabase Realtime channels are scoped (`partner:{sessionId}`, `inbox:{userId}`, `cook:{id}`) — no broadcast storms; collaboration hints are small JSON deltas, source of truth stays in Postgres/PowerSync. |
| **Headroom** | MVP infra (≈$100–150/mo) carries 100K MAU per PRD §10; the first scale ceilings expected are LiveKit concurrent-participant minutes and Gemini Live quota — both contractual, not architectural. |

---

## 7. Reliability

- **Retries & backoff.** Ingestion pipeline retries ×3 with exponential backoff + jitter (PRD §10); terminal failure → `imports.status='failed'` with `details.stage` and a user retry path (`POST /imports/:id/retry`). Webhook handlers 2xx only after durable enqueue; provider retries are idempotent on event ID.
- **Dead-letter queues.** Trigger.dev failed runs land in its run inspector with replay; BullMQ queues have DLQ queues (`*.dlq`) with alerting on depth > 0; DLQ entries are replayable from an internal ops route.
- **Idempotency.** `Idempotency-Key` required on all job-enqueueing and mutating POSTs (06 §1.5); keys stored 24h scoped to (user, route); same key + body → replay original response; same key + different body → `409 IDEMPOTENCY_CONFLICT`. Natural dedupe: canonical URL per user (FR-1.4), single-use invite tokens, `ON CONFLICT` upserts for devices and usage counters.
- **Live session resilience (D3, FR-3.10).** Gemini Live caps — ~2-min video / ~15-min audio without compression, ~10-min per WebSocket — are engineered around from day 1: sliding-window **context compression** keeps sessions unbounded; **session-resumption tokens** (2h validity, rotated over the data channel) survive drops; `GoAway` handling triggers transparent reconnect; task-list state is in Postgres/PowerSync so a killed app offers "Resume session?" with exact position. OpenAI Realtime fallback covers provider-level outages (audio-only degradation).
- **Offline conflicts.** Single-owner records, **last-writer-wins per field** (PRD §10 NFR) — no conflict dialogs for single-device edits. Pantry quantity deltas are applied as `pantry_transactions` (append-only deltas) so concurrent decrements commute; shared-workspace records attribute every change (`updated_by`) and rely on RLS + version columns for detection of cross-user races.
- **Minutes metering integrity.** Session heartbeats decrement server-side (client tampering can only lose the user's own minutes); settlement on `end` reconciles reserved vs used.
- **Data durability.** Supabase PITR (RPO ≤5 min, RTO ≤4h) with quarterly restore drills into staging; R2 versioning + lifecycle; backups contain vault ciphertext + opaque key blobs only, so a backup leak is not a recipe-IP leak.
- **Graceful degradation ladder.** Gemini Live → OpenAI Realtime → voice-only async coaching; video extractor → audio-only STT → vision OCR of screenshots → manual entry; product search APIs down → shopping list export instead of cart draft.

---

## 8. Architecture Decision Records

> ADRs reference the locked decision register D1–D12 in `03-Tech-Stack.md` §12. These are trade-off records, not re-deliberations.

### ADR-001 — Gemini Live primary, OpenAI Realtime fallback (D2, D3)
- **Decision:** Native speech-to-speech via Gemini Live with in-band 1 FPS camera frames; OpenAI Realtime as a hot fallback behind the LiveKit agent bridge.
- **Trade-offs accepted:** Gemini's session caps (2-min video/15-min audio/10-min WebSocket) force real engineering — sliding-window context compression, resumption tokens, `GoAway` handling (D3) — in exchange for the *only* API with native continuous camera input, 3–4× lower audio cost (~$0.12–0.14 per 10-min session vs ~$0.50), and native Indic-language audio. Fallback sessions lose continuous vision (frames injected as images) — documented degradation, acceptable because audio guidance is the core loop.
- **Rejected:** Pipecat/Daily as primary transport (fine docs, smaller RN ecosystem); ASR→LLM→TTS pipelines (latency cannot hit p50 ≤1.2s round-trip, PRD §3).

### ADR-002 — Supabase + PowerSync + Hono edge API (D4)
- **Decision:** Supabase Pro (Postgres 16, Auth, RLS, Realtime, Storage, pgvector, Supavisor, Mumbai region) as the system of record; PowerSync for offline-first SQLite sync; Hono on Cloudflare Workers as the only write path. _(Reconciled: Postgres now runs on **Neon** and the IdP is **Clerk** — `adr/0012-clerk-auth.md`, `adr/0013-rls-session-variable.md`; RLS, PowerSync and the Workers write path are unchanged from this decision.)_
- **Trade-offs accepted:** Two realtime-ish systems (PowerSync sync + Supabase Realtime) must be kept conceptually separate — PowerSync = source-of-truth sync, Realtime = collaboration hints. PowerSync adds $49+/mo and sync-rule maintenance. In exchange: offline pantry/recipes/calendar with near-zero custom sync code, RLS as a real second enforcement layer, and an API that scales to zero.
- **Rejected:** ElectricSQL (maturing), Zero (web-only — disqualified), Firebase (30–50% costlier at mid-scale, weaker relational/RLS model).

### ADR-003 — One MCP tool layer for Live function-calling and Mastra agents (D5)
- **Decision:** All Choply tools (recipe, pantry, cart, calendar, memory, import) authored once as MCP servers in `packages/ai`; Gemini Live function declarations and Mastra agents bind to the same servers.
- **Trade-offs accepted:** MCP adds a protocol hop inside our own backend and constrains tool schemas to JSON-schema-ish shapes both runtimes accept; the LiveKit agent must translate Gemini function calls into MCP invocations. In exchange: one implementation, one test suite, identical behavior between the live partner and background agents, and no drift between "what the voice AI can do" and "what agents can do."
- **Rejected:** Duplicating tools per runtime (drift); LangGraph.js (revisit only if Enterprise demands durable auditable graphs); agentic browser automation for any tool (fragile, ToS-hostile).

### ADR-004 — Direct Gemini video understanding for recipe extraction (D6)
- **Decision:** Social video goes straight to Gemini Flash video understanding with schema-constrained output, collapsing the classic Whisper + keyframes + LLM 3-stage pipeline.
- **Trade-offs accepted:** Provider lock-in for the extraction step and dependence on fetcher reliability (yt-dlp/Apify can break on platform changes). Mitigations: fetcher chain with graceful degradation ladder (video → audio-only STT via Sarvam/Deepgram → screenshot OCR → manual), zod-validated structured output, in-app review states (`queued/processing/ready/failed/not_a_recipe`, FR-1.3). In exchange: higher accuracy on caption-less reels, one model call instead of three pipeline stages, and free YouTube-URL understanding in preview.
- **Rejected:** Self-hosted Whisper+CV pipeline (ops burden, worse accuracy on code-mixed Indic audio); storing full videos (ToS posture: no media storage, attribution only).

### ADR-005 — libsodium envelope E2E vault, not Signal/MLS (D8)
- **Decision:** Per-recipe RCK (XChaCha20-Poly1305) wrapped by per-collection/workspace DEKs, wrapped by the on-device UMK, wrapped by an Argon2id KEK (KEK→UMK→DEK→RCK per `10-Security-RBAC-E2E.md` §2.2); sharing via Curve25519 boxes; share links carry the RCK in the URL fragment.
- **Trade-offs accepted (standing product trade-offs, §2.9 of the security doc):** server-side full-text search cannot cover vault bodies (search runs client-side over the decrypted PowerSync cache); server-side agents cannot read vault recipes without per-run, on-device decryption grants; key loss = data loss by design (recovery-phrase UX is mandatory). Rotation on member removal re-wraps envelopes, never re-encrypts bodies.
- **Rejected:** Signal protocol / MLS (solves group *messaging*, not content vaults; no official RN support); server-side field-level encryption only (fails the hotel-IP threat model — DB dump must not yield recipes).

### ADR-006 — Grocery rails: deep links → ONDC → auto-buy; dual billing rails (D9, D11)
- **Decision:** v1 shopping = cart draft + deep-link hand-off to Blinkit/Zepto/Instamart/BigBasket; v1.5 = ONDC buyer-side (Beckn); v2 = auto-buy via Razorpay UPI Autopay mandates (≤₹15,000/txn) with confirm-before-act enforced by Mastra workflow suspension. Billing = RevenueCat (store IAP) + Razorpay (UPI/web/Team invoicing).
- **Trade-offs accepted:** v1 "checkout" is a hand-off, not a transaction — conversion attribution is weak and price data comes from scrape-based APIs that can drift (hence the >10% drift re-confirm rule). ONDC coverage is partial. Dual billing rails double webhook surface (both verified, deduped, reconciled nightly). In exchange: only compliant path that exists today (no Blinkit/Zepto public APIs), store-policy compliance in India, and GST invoicing for B2B.
- **Rejected:** Agentic browser automation of consumer apps (demo-grade, ToS-hostile); building own fulfillment (out of scope); store-only billing (blocks UPI and B2B invoicing).

---

*Cross-references: PRD → `01-PRD.md` · Tech stack decisions → `03-Tech-Stack.md` · Schema → `05-Data-Model.md` · API contracts → `06-API-Specification.md` · AI internals → `09-AI-System-Design.md` · Security/RBAC/E2E → `10-Security-RBAC-E2E.md` · Build order → `12-Development-Roadmap.md`.*
