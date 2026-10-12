# Choply — Monorepo File Structure

> **Repo name:** `choply` · **Tooling:** Turborepo + pnpm workspaces · **Language:** TypeScript strict everywhere.
> This is the skeleton to scaffold. Every directory and key file carries a one-line purpose. Consistent with `01-PRD.md` (FR IDs), `03-Tech-Stack.md` (locked decisions D1–D12), `05-Data-Model.md` (table names), and `06-API-Specification.md` (routes/DTOs).

---

## 1. Complete annotated file tree

```
choply/
├── turbo.json                          # Pipeline: build/lint/typecheck/test/dev with package deps + cache
├── pnpm-workspace.yaml                 # Workspace globs: apps/*, packages/*
├── package.json                        # Root scripts (dev, build, lint, db:*), turbo + prettier devDeps
├── tsconfig.base.json                  # Strict TS base inherited by all packages
├── .env.example                        # Every env var with comment (§5 below)
├── .gitignore                          # node_modules, .expo, dist, .env*, ios/android build dirs
├── .npmrc                              # pnpm settings: strict-peer-deps, expo hoisting for RN
├── AGENTS.md                           # Rules for AI coding agents working in this repo (§4 below)
├── README.md                           # Setup quickstart pointing at docs/
│
├── docs/                               # The 13-file engineering handbook, copied in for agent context
│   ├── 00-README.md … 12-Development-Roadmap.md
│
├── .github/
│   └── workflows/
│       ├── ci.yml                      # pnpm install → lint → typecheck → unit tests → drizzle check (PR gate)
│       ├── eas-build.yml               # EAS Build/Submit on tag; EAS Update (OTA) on main merge
│       └── api-deploy.yml              # Deploy apps/api to Cloudflare Workers + apps/workers to Trigger.dev on main
│
├── apps/
│   ├── mobile/                         # ═══ Expo SDK 57 · Expo Router · RN New Architecture · TS strict ═══
│   │   ├── app.json                    # Expo config: name "Choply", scheme choply://, universal links choply.app,
│   │   │                               # plugins: [expo-share-intent, expo-camera, expo-audio, expo-notifications,
│   │   │                               # expo-background-task, @livekit/react-native, expo-keep-awake,
│   │   │                               # react-native-libsodium, expo-router, expo-localization]
│   │   ├── eas.json                    # Build profiles: development (dev client), preview, production; OTA channels
│   │   ├── package.json                # RN/Expo deps (see 03-Tech-Stack §11 app-side libraries)
│   │   ├── babel.config.js             # NativeWind + module-resolver aliases
│   │   ├── metro.config.js             # Monorepo watchFolders + svg/binary asset handling
│   │   ├── global.css                  # NativeWind entry (imports @choply/config tokens preset)
│   │   ├── +native-intent.ts           # expo-share-intent: maps iOS Share Extension / Android ACTION_SEND payloads
│   │   │                               # → route into app/share-intent.tsx (FR-1.1)
│   │   ├── index.ts                    # expo-router entry
│   │   │
│   │   ├── app/                        # ── Expo Router file-based routes ──
│   │   │   ├── _layout.tsx             # Root: providers (Query, PowerSync, i18n, theme, auth gate), splash, fonts
│   │   │   ├── index.tsx               # Redirect: /(auth)/welcome or /(tabs)/home by session
│   │   │   ├── +not-found.tsx          # 404 screen
│   │   │   ├── share-intent.tsx        # Share-sheet landing: preview → enqueue POST /imports → toast (FR-1.1/1.3)
│   │   │   │
│   │   │   ├── (auth)/                 # Auth group (unauthenticated)
│   │   │   │   ├── _layout.tsx         # Auth stack layout
│   │   │   │   ├── welcome.tsx         # Brand splash + social login CTAs
│   │   │   │   ├── login.tsx           # Email/OAuth via Clerk (adr/0012)
│   │   │   │   ├── signup.tsx          # Account create + consent toggles
│   │   │   │   ├── onboarding.tsx      # Language, units, dietary prefs, skill level (feeds /me/settings)
│   │   │   │   └── vault-setup.tsx     # Recovery-phrase E2E key backup onboarding (FR-6.5)
│   │   │   │
│   │   │   ├── (tabs)/                 # Main tab navigator group
│   │   │   │   ├── _layout.tsx         # 5 tabs: Home, Library, AI, Agents, Community (+ profile avatar)
│   │   │   │   ├── home.tsx            # Feed: resume session card, ask-Choply search bar, planned meals, pantry alerts
│   │   │   │   ├── library.tsx         # Recipe library: search/tags/filters/sort/bulk (FR-1.7) + Imports tab
│   │   │   │   ├── ai.tsx              # AI Discovery chat list + entry (F2)
│   │   │   │   ├── agents.tsx          # Agent Hub: 7 agent cards with runs-remaining (F4)
│   │   │   │   └── community.tsx       # Community feed + my channels (F12)
│   │   │   │
│   │   │   ├── recipe/
│   │   │   │   ├── [id].tsx            # Recipe detail: hero, ingredients, steps, versions, scale, share, START PARTNER CTA
│   │   │   │   ├── edit.tsx            # Manual editor + autosave drafts (FR-1.5); voice-dictate mic button (FR-1.6)
│   │   │   │   ├── scale.tsx           # Serving scaler with unit-aware rounding (F10)
│   │   │   │   └── share.tsx           # Share-link manager + cook-together start (F6)
│   │   │   │
│   │   │   ├── partner/
│   │   │   │   ├── setup.tsx           # Pre-session sheet: servings, camera, language, voice (FR-3.1)
│   │   │   │   └── session/[id].tsx    # Live session: LiveKit room, SubtitleOverlay, task list, timers,
│   │   │   │                           # End Recipe CTA, camera preview, background-mode handling (FR-3.2–3.12)
│   │   │   │
│   │   │   ├── ai/
│   │   │   │   ├── chat/[id].tsx       # Discovery chat: SSE stream, SourceCards, ProposalCards (FR-2.2/2.3)
│   │   │   │   └── history.tsx         # Chat history with search; re-add discarded proposals (FR-2.4)
│   │   │   │
│   │   │   ├── agents/
│   │   │   │   ├── [type].tsx          # Agent launcher per type (input forms / voice command)
│   │   │   │   ├── run/[id].tsx        # Run detail: live status, tool-call log, confirm-before-act sheet (FR-4.1/4.9)
│   │   │   │   └── history.tsx         # Run History screen (FR-4.9)
│   │   │   │
│   │   │   ├── calendar/
│   │   │   │   ├── index.tsx           # Month/week/day views, drag-move, slots (FR-5.1)
│   │   │   │   └── entry/[id].tsx      # Entry detail: servings scale, inventory flags, reminders (FR-5.2/5.3)
│   │   │   │
│   │   │   ├── pantry/
│   │   │   │   ├── index.tsx           # Status views: in stock / missing / run out / expired / expiring (FR-8.2)
│   │   │   │   ├── add.tsx             # Manual + voice + receipt-photo entry modes (FR-8.3)
│   │   │   │   └── item/[id].tsx       # Item edit: qty, quality, mfg/expiry, thresholds (FR-8.1)
│   │   │   │
│   │   │   ├── workspaces/
│   │   │   │   ├── index.tsx           # My workspaces + create + search-to-join (FR-7.1/7.4)
│   │   │   │   └── [id]/
│   │   │   │       ├── index.tsx       # WS home: shared library/pantry/calendar switcher (FR-7.5)
│   │   │   │       ├── members.tsx     # Member list, role management, invites, join requests (FR-7.2–7.4)
│   │   │   │       ├── roles.tsx       # Custom role bundles (Team)
│   │   │   │       └── audit.tsx       # Audit log viewer (Team+, FR-7.7)
│   │   │   │
│   │   │   ├── channels/
│   │   │   │   ├── [id].tsx            # Channel feed: recipe cards, like/comment, add-to-library (FR-12.2/12.3)
│   │   │   │   └── create.tsx          # Create channel (FR-12.2)
│   │   │   │
│   │   │   ├── inbox/
│   │   │   │   └── index.tsx           # Unified inbox: invites/join requests w/ accept-decline, alerts (FR-7.3/7.4)
│   │   │   │
│   │   │   ├── memory/
│   │   │   │   └── index.tsx           # Memory browser: recall search, edit/delete, category toggles, wipe (FR-11.4)
│   │   │   │
│   │   │   └── settings/
│   │   │       ├── index.tsx           # Settings hub
│   │   │       ├── profile.tsx         # Display name, avatar, account deletion (30-day purge)
│   │   │       ├── language.tsx        # UI/AI language + units (F9)
│   │   │       ├── billing.tsx         # Plan, usage meters, add-ons, upgrade (RevenueCat/Razorpay)
│   │   │       ├── autobuy.tsx         # Auto-buy caps + linked payment (role-gated, FR-4.2)
│   │   │       ├── linked-accounts.tsx # Grocery platform linking (Blinkit/Zepto/… ONDC)
│   │   │       └── vault.tsx           # E2E keys, recovery phrase, device keys (FR-6.5)
│   │   │
│   │   ├── components/                 # ── Shared UI (design system driven, 11-Design-System.md) ──
│   │   │   ├── ui/                     # Primitives: Button, Card, Chip, Sheet, Toast, Dialog, TextField,
│   │   │   │                           # Badge (Herb/Ghee/Chili semantics), Skeleton, Avatar, SegmentedControl
│   │   │   ├── RecipeCard.tsx          # Library/card + community rich recipe card
│   │   │   ├── TaskListItem.tsx        # Partner task row with satisfying tick (Herb green, FR-3.7)
│   │   │   ├── SubtitleOverlay.tsx     # Live subtitles: white text + 70% black scrim (FR-3.2)
│   │   │   ├── TimerPill.tsx           # Concurrent named timers + persistent notification bridge (FR-3.8)
│   │   │   ├── AgentCard.tsx           # Agent Hub card: name, desc, runs remaining, launch
│   │   │   ├── SourceCard.tsx          # Discovery citation card (FR-2.2)
│   │   │   ├── ProposalCard.tsx        # Add/discard proposal card (FR-2.3)
│   │   │   ├── PantryItemRow.tsx       # Qty/quality/expiry row with status icon+label (FR-8.2)
│   │   │   ├── InventoryFlagChip.tsx   # Calendar missing/insufficient/expiring flags (FR-5.3)
│   │   │   ├── WorkspaceSwitcher.tsx   # Personal ↔ workspace scope switch (sets X-Workspace-Id)
│   │   │   ├── PaywallSheet.tsx        # ENTITLEMENT_LIMIT renderer: limit/used/reset/upgrade (§1.7 API doc)
│   │   │   └── CookTogetherBar.tsx     # Participant bar: live task/timer/step state (FR-6.2)
│   │   │
│   │   ├── features/                   # ── Domain modules; each has api.ts + hooks.ts + store.ts ──
│   │   │   ├── auth/                   # session (Clerk), token refresh, auth gate — apps/mobile/lib/session.tsx
│   │   │   ├── import/                 # Share intake, POST /imports, status polling, dedupe toast (F1)
│   │   │   ├── recipes/                # Recipe CRUD, scale, versions, PDF export, voice-note upload (F1/F10)
│   │   │   ├── discovery/              # AI chats, SSE client, proposals (F2)
│   │   │   ├── partner/                # Session lifecycle, LiveKit wiring, task store, resumption (F3)
│   │   │   ├── agents/                 # Catalog, runs, confirm flow (F4)
│   │   │   ├── shopping/               # Cart drafts, checkout hand-off, linked accounts, autobuy (F4.2)
│   │   │   ├── pantry/                 # Items CRUD, views, consume, voice add (F8)
│   │   │   ├── calendar/               # Entries, move, reminders, inventory checks (F5)
│   │   │   ├── sharing/                # Share links, cook-together, vault envelopes (F6)
│   │   │   ├── workspaces/             # WS CRUD, members, invites, join requests, roles, audit (F7)
│   │   │   ├── inbox/                  # Inbox list, read state, push registration (devices)
│   │   │   ├── memory/                 # Recall, browse, edit, wipe (F11)
│   │   │   ├── community/              # Channels, posts, comments, likes, reports (F12)
│   │   │   └── billing/                # Entitlements cache, usage meters, add-ons, RC/Razorpay clients
│   │   │
│   │   ├── lib/
│   │   │   ├── session.tsx             # Clerk session provider + auth gate (reconciled: was supabase.ts; adr/0012)
│   │   │   ├── api.ts                  # Fetch wrapper: base URL, JWT, X-Workspace-Id, Idempotency-Key, error model
│   │   │   ├── powersync.ts            # PowerSync client + schema + sync rules connector (offline-first, D4)
│   │   │   ├── livekit.ts              # LiveKit RN room setup, data-channel codec (choply.control schemas)
│   │   │   ├── crypto.ts               # libsodium: DEK/KEK Argon2id, XChaCha20-Poly1305, Curve25519 boxes (D8)
│   │   │   ├── notifications.ts        # expo-notifications: local meal reminders, partner timers, push handler
│   │   │   ├── shareIntent.ts          # expo-share-intent hook wrapper + offline share queue (FR-1.1)
│   │   │   ├── deepLinks.ts            # choply.app/r/{token} universal link routing
│   │   │   ├── analytics.ts            # PostHog events (PRD §11 event names)
│   │   │   ├── sentry.ts               # Crash reporting init + request-id tagging
│   │   │   ├── i18n/                   # i18next init, locale detection, RTL handling
│   │   │   │   └── index.ts
│   │   │   └── theme/
│   │   │       ├── tokens.ts           # GENERATED from @choply/config design tokens (do not hand-edit)
│   │   │       └── ThemeProvider.tsx   # Light/dark + dynamic type provider
│   │   │
│   │   ├── assets/                     # App icons, splash, brand marks, illustration set, audio cues (tick sound)
│   │   └── __tests__/                  # Component + feature-hook tests (jest-expo), pseudo-loc screenshot tests
│   │
│   ├── api/                            # ═══ Hono on Cloudflare Workers — implements 06-API-Specification.md ═══
│   │   ├── wrangler.toml               # Worker config: routes api.choply.app, KV (rate limits/idem), R2 bindings, queues
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── index.ts                # Hono app: middleware chain mount, route registry, /v1 prefix
│   │   │   ├── env.ts                  # Typed env bindings (wrangler secrets) — single access point
│   │   │   ├── db.ts                   # Drizzle client (Neon Postgres, pooled) + app.user_id RLS binding (adr/0013)
│   │   │   │
│   │   │   ├── routes/                 # Mirrors API spec §2 one file per domain
│   │   │   │   ├── auth.ts             # /auth/refresh passthrough
│   │   │   │   ├── me.ts               # /me, /me/settings, /me/autobuy, DELETE /me purge scheduler
│   │   │   │   ├── recipes.ts          # /recipes CRUD + /scale + /export.pdf + /versions + /from-voice
│   │   │   │   ├── imports.ts          # /imports + /retry, share ingestion enqueue
│   │   │   │   ├── discovery.ts        # /ai/chats, /messages (SSE), /proposals accept|decline
│   │   │   │   ├── partner.ts          # /partner/sessions + tasks + events + /minutes-balance
│   │   │   │   ├── agents.ts           # /agents catalog, /:type/runs, /runs/:id, /confirm
│   │   │   │   ├── shopping.ts         # /shopping/cart-drafts, /carts/:id/checkout, /linked-accounts
│   │   │   │   ├── pantry.ts           # /pantry/items (+bulk), /views/:view, /consume, /from-voice
│   │   │   │   ├── calendar.ts         # /calendar CRUD, /move, /reminders, /inventory-check
│   │   │   │   ├── sharing.ts          # /share-links, /public/r/:token, /cook-together
│   │   │   │   ├── workspaces.ts       # /workspaces, members, invites, join-requests, roles, audit-log
│   │   │   │   ├── inbox.ts            # /inbox, /devices push tokens
│   │   │   │   ├── memory.ts           # /memories, /recall, /wipe
│   │   │   │   ├── community.ts        # /channels, /posts, comments, likes, /reports
│   │   │   │   └── billing.ts          # /billing/plans, /entitlements, /usage, /addons
│   │   │   │
│   │   │   ├── middleware/             # Order per API spec §5.1 — do not reorder
│   │   │   │   ├── requestId.ts        # X-Request-Id generation/propagation
│   │   │   │   ├── rateLimit.ts        # Edge token buckets (KV), per-plan table §5.3
│   │   │   │   ├── auth.ts             # Clerk JWT verify → c.var.user (adr/0012)
│   │   │   │   ├── workspaceRole.ts    # X-Workspace-Id membership + permission check
│   │   │   │   ├── entitlement.ts      # Plan gates + usage counters from @choply/shared constants
│   │   │   │   ├── idempotency.ts      # Idempotency-Key store (KV, 24h) + replay
│   │   │   │   ├── validate.ts         # Zod schema validator (@choply/shared/schemas)
│   │   │   │   └── errors.ts           # RFC-9457 error envelope + Sentry capture
│   │   │   │
│   │   │   ├── services/               # Business logic; routes stay thin
│   │   │   │   ├── importPipeline.ts   # Resolve → metadata → fetch (yt-dlp/Apify) → Gemini extract → save (FR-1.2)
│   │   │   │   ├── partnerSession.ts   # Session create/end, minutes metering, LiveKit room + Gemini ephemeral token mint
│   │   │   │   ├── agentRunner.ts      # Mastra run dispatch (Trigger.dev), run logging, confirm-resume (FR-4.1/4.9)
│   │   │   │   ├── pantryService.ts    # Status computation, thresholds, consume transactions (FR-8.2/8.4)
│   │   │   │   ├── calendarService.ts  # Scaling + inventory flags + reminder scheduling (FR-5.3/5.5)
│   │   │   │   ├── sharingService.ts   # Share-link lifecycle, public view render, vault envelope pass-through
│   │   │   │   ├── workspaceService.ts # Membership, invites/join-requests + dual notifications, audit writes (F7)
│   │   │   │   ├── memoryService.ts    # pgvector recall, retention enforcement, wipe jobs (F11)
│   │   │   │   ├── billingService.ts   # Entitlement computation (RC+Razorpay merge), usage counters, add-ons
│   │   │   │   └── notificationService.ts # Inbox writes + Expo push fan-out (BullMQ)
│   │   │   │
│   │   │   ├── mcp/                    # MCP tool servers — ONE tool layer shared by Gemini Live function-calling
│   │   │   │   ├── server.ts           # and Mastra agents (D5). Mounted at /mcp/*
│   │   │   │   ├── recipeTools.ts      # recipe.get/search/scale/version-diff
│   │   │   │   ├── pantryTools.ts      # pantry.check/add/consume
│   │   │   │   ├── cartTools.ts        # cart.draft/price-compare/checkout-handoff
│   │   │   │   ├── calendarTools.ts    # calendar.book/check-inventory
│   │   │   │   └── memoryTools.ts      # memory.recall/write
│   │   │   │
│   │   │   ├── realtime/
│   │   │   │   ├── livekit.ts          # LiveKit webhook ingress + room/participant token minting
│   │   │   │   ├── sse.ts              # SSE stream helpers for discovery chat
│   │   │   │   └── supabaseRealtime.ts # Broadcast projections (cook-together state, partner tasks)
│   │   │   │
│   │   │   └── webhooks/
│   │   │       ├── revenuecat.ts       # Signature verify → subscription upsert → entitlement recompute
│   │   │       ├── razorpay.ts         # HMAC verify → payments/subscriptions/mandates → GST invoice records
│   │   │       ├── ondc.ts             # (v1.5 stub) Beckn on_* callbacks → ACK + async queue
│   │   │       └── trigger.ts          # Trigger.dev job callbacks → imports/memory/inbox updates
│   │   │
│   │   └── __tests__/                  # Route contract tests vs zod schemas + middleware-order tests
│   │
│   └── workers/                        # ═══ Background jobs: Trigger.dev (long AI) + BullMQ (fan-out) ═══
│       ├── package.json
│       ├── trigger.config.ts           # Trigger.dev project config
│       ├── trigger/                    # Long-running AI pipelines (no timeouts)
│       │   ├── extractRecipe.job.ts    # FR-1.2: URL/media/voice → Gemini video understanding → Recipe JSON, ×3 backoff
│       │   ├── visionDiff.job.ts       # FR-3.4: async frame-vs-step diff passes (Gemini Flash) during sessions
│       │   ├── sessionSummary.job.ts   # FR-3.11: end-of-session summary card → cook history + memory
│       │   ├── memoryEmbed.job.ts      # FR-11.1: embed memories (text-embedding-3-large) → pgvector
│       │   ├── reminderDispatch.job.ts # FR-5.2: push fallback for meal reminders
│       │   ├── expirySweep.job.ts      # FR-8.2: nightly expiry/expiring-soon sweep → pantry alerts
│       │   └── groceryPriceRefresh.job.ts # FR-4.2: quick-commerce price refresh for cart comparisons
│       ├── bullmq/
│       │   ├── connection.ts           # Upstash Redis connection (shared)
│       │   ├── queues.ts               # Queue registry: notifications, fanout
│       │   ├── notifications.worker.ts # Expo push fan-out (inbox events, invites, import-done)
│       │   └── fanout.worker.ts        # Workspace fan-out: audit log, realtime broadcast triggers
│       └── src/lib/
│           ├── gemini.ts               # Gemini client (Flash extract + Live token ops) w/ retry+cost telemetry
│           ├── sarvam.ts               # Saarika STT / Bulbul TTS clients (Indic, code-mixed)
│           ├── fetchers.ts             # yt-dlp wrapper + Apify actors + oEmbed
│           └── storage.ts              # R2 signed URLs, media lifecycle (no video retention, FR ToS posture)
│
├── packages/
│   ├── db/                             # ═══ Drizzle ORM schema — mirrors 05-Data-Model.md EXACTLY ═══
│   │   ├── package.json                # @choply/db; drizzle-kit scripts (generate, migrate, studio)
│   │   ├── drizzle.config.ts           # Points at Neon Postgres (DATABASE_URL)
│   │   ├── drizzle/                    # Generated SQL migrations (checked in, reviewed)
│   │   ├── schema/                     # One file per domain, each exports pgTable definitions
│   │   │   ├── index.ts                # Barrel export of all tables + relations
│   │   │   ├── users.ts                # profiles, user_settings, devices, user_keys
│   │   │   ├── recipes.ts              # recipes, recipe_versions, collections, collection_recipes
│   │   │   ├── imports.ts              # imports
│   │   │   ├── discovery.ts            # ai_chats, ai_chat_messages, ai_proposals
│   │   │   ├── partner.ts              # partner_sessions, session_tasks, session_timers, session_events
│   │   │   ├── agents.ts               # agent_runs
│   │   │   ├── shopping.ts             # shopping_carts, shopping_cart_items, linked_accounts, autobuy_settings
│   │   │   ├── pantry.ts               # pantry_items, pantry_transactions
│   │   │   ├── calendar.ts             # calendar_entries, calendar_reminders
│   │   │   ├── sharing.ts              # share_links, cook_together_sessions, vault_keys
│   │   │   ├── workspaces.ts           # workspaces, workspace_members, workspace_roles,
│   │   │   │                           # workspace_invites, workspace_join_requests, workspace_audit_log
│   │   │   ├── inbox.ts                # inbox_items
│   │   │   ├── memory.ts               # memories (+ vector(1536) embedding, HNSW index)
│   │   │   ├── community.ts            # channels, channel_members, posts, comments, likes, reports
│   │   │   ├── billing.ts              # plans, subscriptions, usage_counters, addon_purchases, billing_events
│   │   │   └── ingredients.ts          # ingredients, ingredient_names (canonical + localized, FR-9.3)
│   │   ├── rls/                        # Raw SQL RLS policies applied via migration (defense in depth, API spec §5.2)
│   │   │   ├── personal.sql            # owner-based policies (recipes, pantry, calendar, memories…)
│   │   │   ├── workspaces.sql          # membership + role-permission policies
│   │   │   └── public.sql              # share-link public read policy (revoked/expired excluded)
│   │   └── seed/
│   │       ├── ingredients.ts          # Canonical ingredients with 10 Indic locales + en/es/fr/de/pt/ar/ja names
│   │       └── plans.ts                # Static plans + add-ons rows (mirrors PRD §8)
│   │
│   ├── shared/                         # ═══ @choply/shared — types/schemas/constants used by ALL apps ═══
│   │   ├── package.json
│   │   ├── types/
│   │   │   ├── api.ts                  # API DTOs (Recipe, PantryItem, CalendarEntry, SessionTask, AgentRun…)
│   │   │   ├── enums.ts                # PlanId, AgentType, ImportStatus, SessionStatus, WsRole, permissions…
│   │   │   └── realtime.ts             # LiveKit data-channel + Supabase Realtime message types (API spec §3)
│   │   ├── schemas/
│   │   │   ├── recipe.ts               # zod recipeSchema — schema.org/Recipe compatible (import target shape)
│   │   │   ├── requests.ts             # zod schemas for every API request body (drives middleware/validate.ts)
│   │   │   ├── pantry.ts               # PantryItemInput, consume payload
│   │   │   ├── agents.ts               # Per-agent input/output schemas (7 agents)
│   │   │   └── workspace.ts            # Roles/permissions vocabulary, invite/join payloads
│   │   ├── constants/
│   │   │   ├── plans.ts                # ENTITLEMENT MATRIX AS TYPED CONSTANTS — PRD §9 EXACTLY
│   │   │   │                           # (imports/mo, voice/mo, msgs/day, partner min, agent caps, pantry items,
│   │   │   │                           # share links, reminders, calendar window, retentions, seats, vision mode…)
│   │   │   ├── pricing.ts              # PRD §8 prices + add-on catalog (₹349/₹2,999, ₹699/₹5,999, ₹2,499/₹22,999…)
│   │   │   ├── limits.ts               # Technical limits: body sizes, video max 60 min, audio max 10 min, cursor limits
│   │   │   └── errorCodes.ts           # The full error-code union from API spec §1.9 (single source of truth)
│   │   ├── i18n/                       # UI strings, one JSON per locale (FR-9.1)
│   │   │   ├── en.json  hi.json  ta.json  te.json  bn.json  mr.json  kn.json  ml.json  gu.json  pa.json
│   │   │   ├── es.json  fr.json  de.json  pt.json  ar.json  ja.json  # world languages; ar/ur RTL-safe
│   │   │   └── index.ts                # Locale registry + type-safe key generation
│   │   └── utils/
│   │       ├── units.ts                # Metric/imperial + Indian conventions (katori, tsp/tbsp), scaling rounding
│   │       ├── cursor.ts               # Cursor encode/decode (signed)
│   │       ├── time.ts                 # RFC3339 helpers, period-reset math for usage counters
│   │       └── result.ts               # Result/Either helpers shared by services
│   │
│   ├── ai/                             # ═══ @choply/ai — prompts, Mastra agents, tools, memory, evals ═══
│   │   ├── package.json
│   │   ├── prompts/
│   │   │   ├── discoverySystem.ts      # Food-only scoping + refusal redirect + citation rules (FR-2.1/2.2)
│   │   │   ├── partnerSystem.ts        # Cooking Partner persona: step guidance, barge-in, safety guardrails,
│   │   │   │                           # substitution replanning, own-recipe inference (FR-3.2–3.13)
│   │   │   ├── extractionSchema.ts     # Gemini structured-output schema (schema.org/Recipe) + field-accuracy rules
│   │   │   ├── shoppingAgent.ts        # Missing-delta → cart draft → price compare, confirm-before-act
│   │   │   ├── nutritionAgent.ts       # Macros/micros, goal nudges (FR-4.3)
│   │   │   ├── budgetAgent.ts          # Spend tracking, cheaper swaps (FR-4.4)
│   │   │   ├── learningAgent.ts        # Technique explainers, post-session feedback (FR-4.5)
│   │   │   ├── recipeImprovementAgent.ts # Diff-style improvement proposals (FR-4.6)
│   │   │   ├── eventPlanningAgent.ts   # Menu + scaling + shopping hand-off + cook-day timeline (FR-4.7)
│   │   │   └── kitchenAgent.ts         # Personal insights / Team station prep, par levels, wastage (FR-4.8)
│   │   ├── agents/
│   │   │   ├── index.ts                # Mastra registry: all 7 agents + model routing (Flash cheap / frontier high-stakes)
│   │   │   ├── shopping.ts  nutrition.ts  budget.ts  learning.ts
│   │   │   ├── recipeImprovement.ts  eventPlanning.ts  kitchenManagement.ts
│   │   │   └── workflows.ts            # Suspend/resume confirm-before-act workflows (FR-4.1)
│   │   ├── tools/
│   │   │   └── index.ts                # MCP tool implementations — thin wrappers calling apps/api services;
│   │   │                               # registered to BOTH Mastra agents and the Live function-calling bridge
│   │   ├── memory/
│   │   │   ├── retrieval.ts            # pgvector recall + structured filters (name+timestamp guarantee, FR-11.2)
│   │   │   ├── summarizers.ts          # Session→memory compaction, preference extraction
│   │   │   └── contextPacker.ts        # Sliding-window context compression for long sessions (D3, FR-3.10)
│   │   └── evals/
│   │       ├── extraction.eval.ts      # ≥90% field accuracy on standard test set (FR-1 acceptance)
│   │       ├── discovery.eval.ts       # Citation presence, off-topic refusal, ≤15s p95
│   │       ├── partner.eval.ts         # 5-recipe guided-cook suite, substitution replan coherence (FR-3 acceptance)
│   │       └── scaling.eval.ts         # 50-recipe sane-quantity scaling suite (FR-10 acceptance)
│   │
│   └── config/                         # ═══ @choply/config — shared tooling presets ═══
│       ├── package.json
│       ├── eslint/                     # Flat config: ts strict, react-native, import-order, no-restricted-imports
│       ├── tsconfig/                   # base.json, app.json (RN), node.json (api/workers)
│       ├── tailwind/                   # NativeWind preset: design tokens → colors/spacing/type
│       │   └── preset.ts               # Ember Saffron #E85D04, Curry Leaf Teal #0F766E, Herb/Ghee/Chili semantics
│       └── design-tokens/
│           ├── tokens.json             # Source of truth (from 11-Design-System.md)
│           └── build.ts                # Generates apps/mobile/lib/theme/tokens.ts + tailwind preset values
│
└── scripts/
    ├── dev.sh                          # One-command local dev: supabase start + api + workers + expo
    ├── gen-theme.ts                    # Runs design-tokens build
    └── check-handbook-sync.ts          # CI guard: errorCodes/plans constants match docs (06 + PRD §9)
```

---

## 2. Naming conventions & import rules

### 2.1 Naming
| Thing | Convention | Example |
|---|---|---|
| DB tables / columns | snake_case (plural tables) | `pantry_items.quantity` |
| JSON (API + realtime) | camelCase | `expiryDate`, `workspaceId` |
| TS types / enums | PascalCase | `PartnerSession`, `AgentType` |
| Files (components) | PascalCase.tsx | `RecipeCard.tsx` |
| Files (everything else) | kebab-case or camelCase per layer convention: routes/hooks/services camelCase, app routes Expo-Router style | `importPipeline.ts`, `[id].tsx` |
| Env vars | SCREAMING_SNAKE_CASE | `GEMINI_API_KEY` |
| FR traceability | Commit/PR titles reference FR IDs | `feat(partner): FR-3.7 task engine` |
| Package names | `@choply/*` | `@choply/shared` |

### 2.2 Import aliases (module-resolver + tsconfig paths)
| Alias | Resolves to | Rule |
|---|---|---|
| `@choply/shared` | `packages/shared` | The **only** source of DTOs, zod schemas, plan constants, error codes. Never redefine locally. |
| `@choply/db` | `packages/db` | Used by `apps/api` + `apps/workers` only — **never** by `apps/mobile`. |
| `@choply/ai` | `packages/ai` | Used by `apps/api` + `apps/workers` only. Prompts never live in app code. |
| `@choply/config` | `packages/config` | Tooling presets only; no runtime imports except theme tokens. |
| `@/*` (mobile) | `apps/mobile/*` | App-internal imports (`@/components/...`, `@/features/...`). No relative `../../..` beyond one level. |

Hard rules enforced by ESLint `no-restricted-imports`: mobile cannot import `@choply/db` or `@choply/ai`; api/workers cannot import from `apps/mobile`; nothing imports generated `tokens.ts` by relative path.

### 2.3 "Where does new code go?" decision table

| I need to add… | Put it in… | Never in… |
|---|---|---|
| A new API endpoint | `apps/api/src/routes/<domain>.ts` + zod in `packages/shared/schemas/requests.ts` + service in `services/` | directly in `index.ts`; never duplicate the schema in mobile |
| A new screen | `apps/mobile/app/<area>/` + feature module in `features/` for its data | `components/` (those are reusable UI only) |
| A new DB column/table | `packages/db/schema/<domain>.ts` → `pnpm db:generate` → migration → RLS policy in `rls/` | hand-written SQL outside migrations |
| A plan/limit change | `packages/shared/constants/plans.ts` **and** PRD §9 — they must never drift | hard-coded numbers in services or UI |
| A new error code | `packages/shared/constants/errorCodes.ts` + table in `06-API-Specification.md` §1.9 | string literals in handlers |
| A new AI prompt / agent | `packages/ai/prompts/`, `packages/ai/agents/` | mobile app or route files |
| A tool the AI should call | `apps/api/src/mcp/` + register in `packages/ai/tools/` | agent-only implementations (Live must share it — D5) |
| A background job | `apps/workers/trigger/` (long AI) or `apps/workers/bullmq/` (fan-out < 30s) | inline in API routes (no inline processing of webhooks/jobs) |
| A UI string | `packages/shared/i18n/<locale>.json` (all launch locales, English first; implementation carries **36 locale files** — the PRD §9.6 16 plus world expansion; `scripts/gen-i18n.ts` enforces key parity every build) | hard-coded strings in components (CI pseudo-loc check fails) |
| A design token/color | `packages/config/design-tokens/tokens.json` → `pnpm gen:theme` | hex literals in components |
| A shared pure helper | `packages/shared/utils/` | copy-paste across packages |

---

## 3. Scaffold command sequence

```bash
# 0. Prereqs: node ≥ 20, pnpm 9, watchman (mac), supabase CLI, wrangler, eas-cli, trigger.dev CLI

# 1. Monorepo shell
pnpm dlx create-turbo@latest choply --package-manager pnpm --skip-install
cd choply
# prune the demo apps/packages, then create the workspace layout:
mkdir -p apps/mobile apps/api apps/workers packages/db packages/shared packages/ai packages/config docs scripts
# pnpm-workspace.yaml:
#   packages:
#     - "apps/*"
#     - "packages/*"

# 2. Mobile app (Expo SDK 57, Expo Router, NativeWind)
pnpm create expo-app@latest apps/mobile --template tabs   # then convert to the app/ tree in §1
cd apps/mobile
pnpm add @choply/shared # (workspace:*)
pnpm add expo-share-intent expo-camera expo-audio expo-notifications expo-background-task \
         expo-keep-awake expo-localization expo-image expo-video \
         @livekit/react-native livekit-client react-native-webrtc \
         @powersync/react-native @tanstack/react-query \
         react-native-libsodium i18next react-i18next \
         react-hook-form zod nativewind react-native-reanimated moti \
         react-native-calendars victory-native posthog-react-native sentry-expo
cd ../..

# 3. API (Hono on Cloudflare Workers)
pnpm create hono@latest apps/api --template cloudflare-workers
cd apps/api && pnpm add hono zod @hono/zod-validator drizzle-orm @choply/shared @choply/db @choply/ai \
         @mastra/core @ai-sdk/google livekit-server-sdk @upstash/redis && cd ../..

# 4. Workers (Trigger.dev + BullMQ)
mkdir -p apps/workers && cd apps/workers
pnpm init && pnpm add @trigger.dev/sdk bullmq @upstash/redis @choply/shared @choply/db @choply/ai
pnpm dlx trigger.dev@latest init
cd ../..

# 5. Packages
for p in db shared ai config; do (cd packages/$p && pnpm init); done
cd packages/db && pnpm add drizzle-orm postgres && pnpm add -D drizzle-kit && cd ../../..
cd packages/shared && pnpm add zod && cd ../..
cd packages/ai && pnpm add @mastra/core @ai-sdk/google ai && cd ../..

# 6. Wire workspace deps (in each consumer's package.json): "@choply/shared": "workspace:*" etc.
# 7. Copy the 13 handbook docs into docs/; write root AGENTS.md (§4) and .env.example (§5)
# 8. Configure turbo.json pipeline (build dependsOn ^build; db:generate; gen:theme)

# 9. Database
supabase init && supabase start
cd packages/db && pnpm drizzle-kit generate && pnpm drizzle-kit migrate && pnpm tsx seed/ingredients.ts && cd ../..

# 10. Theme tokens + i18n keys
pnpm gen:theme

# 11. Run everything
pnpm dev          # turbo: expo start + wrangler dev + trigger dev + bullmq workers

# 12. CI
# commit .github/workflows/{ci,eas-build,api-deploy}.yml; add repo secrets (EAS_TOKEN, CLOUDFLARE_API_TOKEN, …)
```

---

## 4. Root `AGENTS.md` (full suggested content — write verbatim into the repo)

```markdown
# Choply repo rules for AI coding agents

1. **Read first.** Before writing any code, read `/docs/01-PRD.md` and
   `/docs/03-Tech-Stack.md`. Follow `/docs/05-Data-Model.md` for all schema
   work and `/docs/06-API-Specification.md` for all API work. Never deviate
   from the entitlement matrix in the PRD §9 — its machine-readable form is
   `packages/shared/constants/plans.ts`, and the two must never drift.

2. **Locked stack.** Expo RN (SDK 57) + Expo Router mobile; Hono on
   Cloudflare Workers API; Neon Postgres; Clerk (auth); Supabase (storage/realtime where used);
   Drizzle ORM; Mastra agents; MCP tools shared between Gemini Live
   function-calling and agents; LiveKit transport; Gemini Live primary /
   OpenAI Realtime fallback; PowerSync offline; Trigger.dev + BullMQ jobs;
   Cloudflare R2 media; RevenueCat + Razorpay billing; libsodium E2E.
   Do not introduce alternatives without an explicit human-approved ADR.

3. **Traceability.** Every commit/PR title references the FR ID(s) it
   implements (e.g. `feat(pantry): FR-8.2 status views`). Every entitlement
   check cites the PRD §9 cell in a comment.

4. **Single sources of truth.**
   - API request/response shapes → `packages/shared/schemas` (zod) + `types/`.
   - Error codes → `packages/shared/constants/errorCodes.ts` (must match
     docs/06 §1.9 table; CI guard `scripts/check-handbook-sync.ts` enforces).
   - Table names → `packages/db/schema/` mirroring docs/05. Schema changes
     only via drizzle migrations + matching RLS policy in `packages/db/rls/`.
   - UI strings → `packages/shared/i18n/` (all locales shipped today: 36, superset of PRD's 16 launch locales; never hard-code).
   - Colors/spacing → design tokens (`packages/config/design-tokens`), never
     hex literals.

5. **Import boundaries** (ESLint-enforced): mobile never imports `@choply/db`
   or `@choply/ai`; api/workers never import app code; cross-layer sharing
   only via `@choply/shared`. Placement rules: see docs/07 §2.3 decision table.

6. **Security invariants.** Middleware order (requestId → rateLimit → authn →
   workspaceRole → entitlement → idempotency → validate → handler) is fixed.
   RLS is mandatory on every user table — server-side enforcement, never
   UI-only hiding. E2E vault content is ciphertext end-to-end; never log or
   persist plaintext recipe bodies, camera frames, tokens, or keys. Webhooks:
   verify provider signatures before parsing, ACK fast, process async,
   idempotent on provider event id.

7. **AI rules.** Prompts live in `packages/ai/prompts`. The Discovery AI is
   food-scoped with a polite off-topic refusal (FR-2.1). Any agent action that
   spends money or mutates shared data requires a confirm-before-act
   suspend/resume (FR-4.1). Respect per-plan hard caps; over-cap returns the
   documented entitlement errors — never silently degrade.

8. **Realtime AI limits (non-negotiable).** Gemini Live sessions need sliding
   window context compression + resumption tokens from day 1 (D3): audio+video
   sessions otherwise die at ~2 minutes. Session state must survive app kill
   and reconnect (FR-3.10).

9. **Testing.** Route contract tests against shared zod schemas; evals in
   `packages/ai/evals/` must pass before changing extraction/discovery/partner
   prompts; pseudo-localization + RTL screenshot tests for new screens.

10. **When unsure, stop and ask the human.** Do not invent endpoints, tables,
    plan values, or libraries not present in /docs.
```

---

## 5. `.env.example` (every variable, commented)

```bash
# ══ Supabase (transient uploads only; auth moved to Clerk — adr/0012) ══
EXPO_PUBLIC_SUPABASE_URL=            # https://<project>.supabase.co — public, used by mobile client
EXPO_PUBLIC_SUPABASE_ANON_KEY=       # Supabase anon key (public; RLS protects data)
SUPABASE_SERVICE_ROLE_KEY=           # SECRET — workers/webhooks only, bypasses RLS; never in mobile
DATABASE_URL=                        # Postgres connection string (Drizzle, pooler :6543)
SUPABASE_JWT_SECRET=                 # LEGACY (test-only HS256 dev path); production verification is Clerk JWKS RS256

# ══ API / edge (apps/api — wrangler secrets) ══
API_BASE_URL=                        # https://api.choply.app/v1
WEB_BASE_URL=                        # https://choply.app — deep links + public recipe viewer
CF_ACCOUNT_ID=                       # Cloudflare account (wrangler deploys)
R2_BUCKET=                           # choply-media — recipe images, PDF exports (15-min signed URLs)
R2_ACCESS_KEY_ID=                    # R2 S3-compat credentials
R2_SECRET_ACCESS_KEY=                # SECRET
RATE_LIMIT_KV_NAMESPACE=             # Cloudflare KV namespace id for token buckets + idempotency keys

# ══ Gemini / Google AI ══
GEMINI_API_KEY=                      # SECRET — extraction (Flash video understanding) + Live ephemeral-token minting
GEMINI_LIVE_MODEL=                   # e.g. gemini-2.5-flash-preview-native-audio-dialog
GEMINI_EXTRACT_MODEL=                # e.g. gemini-3-flash — structured recipe extraction

# ══ OpenAI (fallback realtime + embeddings) ══
OPENAI_API_KEY=                      # SECRET — Realtime fallback, text-embedding-3-large for memory
OPENAI_REALTIME_MODEL=               # e.g. gpt-realtime-2.1

# ══ LiveKit ══
LIVEKIT_URL=                         # wss://<project>.livekit.cloud
LIVEKIT_API_KEY=                     # SECRET — participant token minting
LIVEKIT_API_SECRET=                  # SECRET

# ══ LiveKit Agents worker ══
LIVEKIT_AGENTS_API_KEY=              # SECRET — server-side agent deployment
GOOGLE_APPLICATION_CREDENTIALS=      # (if agent worker uses GCP speech fallback)

# ══ Sarvam (Indic STT/TTS) ══
SARVAM_API_KEY=                      # SECRET — Saarika STT (voice notes, code-mixed Hinglish), Bulbul TTS

# ══ Ingestion fetchers (F1/F2) ══
APIFY_TOKEN=                         # SECRET — Instagram/social scraper actors fallback
YTDLP_COOKIES_B64=                   # Optional — platform cookies for yt-dlp where required

# ══ Jobs ══
TRIGGER_SECRET_KEY=                  # SECRET — Trigger.dev project
TRIGGER_API_URL=                     # https://api.trigger.dev
UPSTASH_REDIS_REST_URL=              # BullMQ connection (notifications/fanout queues)
UPSTASH_REDIS_REST_TOKEN=            # SECRET

# ══ PowerSync ══
EXPO_PUBLIC_POWERSYNC_URL=           # PowerSync instance URL (public)
POWERSYNC_TOKEN=                     # SECRET — server-side sync connector JWT (if custom backend mode)

# ══ Billing ══
REVENUECAT_WEBHOOK_SECRET=           # SECRET — Authorization header check on /billing/revenuecat/webhook
REVENUECAT_API_KEY=                  # SECRET — server-side entitlement verification
EXPO_PUBLIC_REVENUECAT_IOS_KEY=      # public SDK key (iOS)
EXPO_PUBLIC_REVENUECAT_ANDROID_KEY=  # public SDK key (Android)
RAZORPAY_KEY_ID=                     # web-direct + Team/Enterprise invoicing
RAZORPAY_KEY_SECRET=                 # SECRET
RAZORPAY_WEBHOOK_SECRET=             # SECRET — X-Razorpay-Signature HMAC verification

# ══ ONDC (v1.5, buyer-side) ══
ONDC_SUBSCRIBER_ID=                  # Beckn subscriber id (registered buyer app)
ONDC_SIGNING_PRIVATE_KEY=            # SECRET — Beckn Authorization signatures
ONDC_REGISTRY_LOOKUP_URL=            # registry gateway lookup

# ══ Grocery price data (F4 cart comparisons) ══
GROCERY_DATA_API_KEY=                # SECRET — third-party quick-commerce price API

# ══ Observability ══
SENTRY_DSN=                          # API + workers
EXPO_PUBLIC_SENTRY_DSN=              # mobile crash reporting
EXPO_PUBLIC_POSTHOG_KEY=             # product analytics (PRD §11 events)
POSTHOG_HOST=                        # https://us.i.posthog.com
OTEL_EXPORTER_OTLP_ENDPOINT=         # workers tracing

# ══ E2E Vault ══
VAULT_KEK_PEPPER=                    # SECRET — server-side pepper for wrapped recovery blobs (client keys stay client-side)

# ══ Expo / EAS ══
EAS_TOKEN=                           # CI builds/submits
EXPO_TOKEN=                          # OTA updates on main merge
```

---

## 6. Notes for the scaffolder

- **Order of first build:** `packages/shared` → `packages/db` → `packages/config` → `packages/ai` → `apps/api` → `apps/workers` → `apps/mobile` (mirrors `12-Development-Roadmap.md`).
- `turbo.json` pipeline keys: `build`, `dev`, `lint`, `typecheck`, `test`, `db:generate`, `db:migrate`, `gen:theme`, `eval` (packages/ai evals, run pre-merge on prompt changes).
- The CI guard `scripts/check-handbook-sync.ts` fails the build if `errorCodes.ts` ≠ docs/06 §1.9 table or `plans.ts` ≠ PRD §9 values — entitlements and error contracts are documentation-locked.
- Keep `docs/` in sync with the handbook folder; agents read these files in-context (see root `AGENTS.md` rule 1).

*Cross-references: API routes → `06-API-Specification.md`; schema names → `05-Data-Model.md`; stack decisions D1–D12 → `03-Tech-Stack.md`; design tokens → `11-Design-System.md`; build order → `12-Development-Roadmap.md`.*
