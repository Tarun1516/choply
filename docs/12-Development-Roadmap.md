# Choply — Development Roadmap

> Build order, milestones, testing, launch, budget, and risks. Companion to PRD `01-PRD.md` (FR IDs are normative), Tech Stack `03-Tech-Stack.md` (D1–D12 locked), Security `10-Security-RBAC-E2E.md`.
>
> **Velocity model:** solo founder + AI coding agents (Cursor / Claude Code), ~40 focused build hours/week, each milestone sized as agent sessions (§3). A 3-engineer alternative is given per phase. Dates assume start **4 August 2026**; adjust proportionally.

---

## 1. Guiding Build Strategy

1. **Walking skeleton first.** In the first 6 weeks one thin path works end-to-end on a real phone: auth → save a recipe manually → library renders from PowerSync → ONE Cooking Partner voice session against that recipe → hit the minute cap → RevenueCat paywall. Everything else hangs off this spine.
2. **AI-cost guardrails before scale.** Minute metering, per-plan hard caps, and per-session cost telemetry (PRD §10) ship **with** the first Partner session in M2 — not retrofitted. No "unlimited" anything reaches users before caps do.
3. **India-first.** Phone OTP auth, EN+HI AI voice first, Razorpay rails, quick-commerce deep links, Indic ingredient localization from the first pantry build. App-store policy and DPDP are launch gates, not afterthoughts.
4. **Buy the commodity, build the moat.** Auth/DB/sync/billing = Supabase/PowerSync/RevenueCat. Engineering depth goes only into: ingestion quality (F1), the Partner session runtime (F3), and agent tool layer (F4).
5. **Ship gated, not perfect.** Every feature lands behind a remote feature flag; closed-beta cohorts see it first (§5).
6. **FR traceability.** Every PR title carries FR IDs; CI checks the pattern. The phase tables below are the single source of truth for "what ships when."

---

## 2. Phase Plan M0–M6

Legend: **FR-x.y** = PRD requirement ID · **Exit criteria** are testable · **Sellable** = monetization activated at phase end.

### M0 — Scaffold & Design System · Weeks 1–2 (Aug 4 – Aug 15, 2026)

**Goal:** a buildable, deployable skeleton that agents can extend without re-architecture.

| Scope | Detail |
|---|---|
| Monorepo | Turborepo + pnpm per `07-File-Structure.md`; `apps/mobile`, `apps/api`, `packages/shared` (Zod schemas), `packages/ui` |
| Backend | Supabase project (Mumbai region), first migrations (profiles, recipes — plaintext phase), RLS enabled from table #1 (CI check, see 10-Security §3.3) |
| Sync | PowerSync instance + sync rules for `recipes`; TanStack Query wired |
| Auth shell | Clerk (reconciled from Supabase Auth — adr/0012): phone OTP + Google + Apple; JWT verification middleware in Hono API |
| Design system | Tokens + core components per `11-Design-System.md` (NativeWind), light/dark, Ember Saffron / Curry Leaf Teal |
| CI/CD | GitHub Actions: typecheck, lint, unit tests, security gates (gitleaks/semgrep/audit, 10-Security §8.2); EAS Build + internal distribution; EAS Update channel strategy |
| Observability | Sentry + PostHog + structured API logs; analytics event envelope per PRD §11 |

**FR coverage:** none user-facing (enables all). **Exit criteria:** CI green; app installs via internal track; user can sign up with phone OTP and see an empty library rendered from PowerSync. **Risks:** PowerSync/Expo SDK version friction (mitigate: lock versions, dev builds from day 1). **Sellable:** nothing.

---

### M1 — Core Capture & Library · Weeks 3–6 (Aug 17 – Sep 12, 2026)

**Goal:** the habit loop — share any recipe from any app, plus manual/voice creation, fully offline-capable.

| FR | Scope |
|---|---|
| FR-1.1 | iOS Share Extension + Android `ACTION_SEND` via expo-share-intent; enqueue + toast + push on processed |
| FR-1.2 | Ingestion pipeline v1: URL resolve → oEmbed/og → yt-dlp/Apify fetch → Gemini video understanding → schema.org/Recipe JSON; **SSRF guard stack from 10-Security §6.4 is mandatory in this milestone** |
| FR-1.3 | Library → Imports with `queued/processing/ready/failed/not-a-recipe` states, retry, manual-edit fallback |
| FR-1.4 | Canonical-URL dedupe per user |
| FR-1.5 | Full manual recipe editor + autosave drafts |
| FR-1.6 | Voice notes → Sarvam/Deepgram STT → LLM structuring → review & save (EN+HI first) |
| FR-1.7 | Library: search, tags, collections, filters, sort, bulk actions |
| FR-1.8 | Offline read of cached recipes; queued edits; LWW field-level conflict on reconnect |
| §9.1 | Import/voice-note caps per plan; RevenueCat integrated; first paywall (import cap) |

**Exit criteria:** PRD F1 acceptance — share a public IG Reel → structured recipe ≤60s p95, ≥90% field accuracy on the 50-item test set (§4); 90s Hindi voice note → structured recipe; airplane-mode read + sync without conflict dialogs. **Risks:** social extractor breakage (top risk, §7); Gemini extraction hallucination (schema-constrained output + review UI). **Sellable:** **Free + Pro** (import caps make Pro meaningful from here on).

---

### M2 — Cooking Partner MVP · Weeks 7–12 (Sep 14 – Oct 24, 2026)

**Goal:** the flagship, voice-first; vision follows in the second half.

| FR | Scope |
|---|---|
| FR-3.1 | Entry CTA + pre-session sheet (servings, camera on/off, language EN/HI, voice) |
| FR-3.2 | Gemini Live session via LiveKit; barge-in; live subtitles (design-system scrim); type-instead-of-speak |
| FR-3.3 | Step-by-step guided flow with confirmation gating |
| FR-3.7 | Recipe → task-list compiler; task engine as AI working state; auto-complete ticks |
| FR-3.8 | Named concurrent timers, persistent notifications, timer-end resume |
| FR-3.9 | End Recipe + auto-end within 30s of final task |
| FR-3.10 | **Session resilience engineered from day 1 (D3):** context compression, resumption tokens, GoAway handling, local task-state persistence, "Resume session?" |
| FR-3.12 | Locked-screen continuation (iOS background audio, Android foreground service) |
| FR-3.13 | Kitchen-safety guardrails; camera frames process-only |
| FR-3.11 | Summary card → cook history; rating/notes; inventory-decrement prompt stub |
| FR-3.4 | Vision path-check @1 FPS (second half of M2) |
| FR-3.5 | Substitution replanning of pending tasks |
| FR-3.6 | Own-recipe next-step inference (basic) |
| §9.3 | **Minute metering + hard caps + per-session cost telemetry + minute-pack add-ons** — all ship with the first session |

**Exit criteria:** standard 5-recipe guided-cook suite passes (PRD F3 acceptance); barge-in ≤1.5s p50; voice-only works with camera denied; kill-app → resume restores task state; p50 voice round-trip ≤1.2s on Indian 4G. **Risks:** Gemini Live 2-min video / 15-min audio caps (D3 mitigations are the whole ballgame); LiveKit RN + background-audio store-review friction. **Sellable:** **AI Pro+** (minutes + full vision), minute-pack add-ons.

---

### M3 — AI Surface: Discovery, Memory, Languages · Weeks 13–16 (Oct 26 – Nov 21, 2026)

**Goal:** the "ask Choply" habit and long-term partner feel.

| FR | Scope |
|---|---|
| FR-2.1 | Food-scoped assistant (system prompt + tool limits + refusal redirect) |
| FR-2.2 | Tools: web_search, fetch_page (via SSRF-guarded fetcher), social_fetch, youtube_transcript, recipe_site_parse; citation cards |
| FR-2.3 | Proposal flow: add-to-library within caps / discard-retrievable; variants before deciding |
| FR-2.4 | Chat history with plan retention (7d/1yr/unlimited) |
| FR-2.5 | Personalization with consent toggles (diet/cuisine/skill/pantry) |
| FR-2.6 | Entry points: home search bar, AI tab, "Find similar" |
| FR-11.1 | Memory store: structured + pgvector embeddings; cook events, summaries, preferences |
| FR-11.2 | Partial-clue recall returning name + timestamp, top-3 |
| FR-11.3 | Memory-in-context for Discovery/Partner/agents + "why I suggested this" chips |
| FR-11.4 | Memory screen: browse/edit/delete, per-category toggles, wipe; plan retention |
| FR-9.1 | Full UI localization: 10 Indian + 6 world languages, RTL; language switcher |
| FR-9.2 | AI voice EN+HI at quality bar; Sarvam STT/TTS fallback path for other Indic languages |
| FR-9.3 | Canonical ingredient entities + localized names (`ingredients` / `ingredient_names`) |
| FR-9.4 | Metric/Imperial + Indian unit conventions |

**Exit criteria:** PRD F2/F9/F11 acceptance — cited proposal ≤15s p95; off-topic refusal with ≤1 LLM turn; seeded 2-year-old cook event recalled top-3; Tamil UI switch with zero layout breakage in pseudo-loc screenshot tests. **Risks:** Indic native-audio quality variance (per-language launch gates, PRD §13); memory recall precision (golden-set evals, §4). **Sellable:** AI Pro+ fully differentiated (memory retention, unlimited* discovery).

---

### M4 — Agents & Commerce · Weeks 17–22 (Nov 23, 2026 – Jan 2, 2027)

**Goal:** the Operate pillar: pantry, calendar, scaling, and the agent hub (minus regulated auto-buy).

| FR | Scope |
|---|---|
| FR-4.1 | Mastra agent framework: scoped toolsets, run logs, suspend/resume confirm-before-act, hard caps |
| FR-4.3 | Nutrition Coach (macro/micro, goals, nudges) — **first agent shipped** (low risk, high demo value) |
| FR-4.4 | Budget Agent (spend tracking, per-recipe cost, alerts) |
| FR-8.1–8.6 | Pantry: qty/quality/mfg/expiry, status views, manual + voice + receipt-photo entry, thresholds, deduction |
| FR-5.1–5.5 | Meal calendar, local push reminders (3 active Free), calendar↔inventory checks, post-cook consumption, serving-aware scaling |
| FR-10.1–10.3 | Serving prediction, unit-aware scaling engine, AI Pro+ bulk-scale mode |
| FR-4.2 | Shopping Agent **search + cart draft + deep-link hand-off** to Blinkit/Zepto/Instamart/BigBasket (D11 phase 1); price-comparison data API. **No auto-buy yet.** |
| FR-4.5 | Learning Agent (technique explainers, post-session feedback) |
| FR-4.6 | Recipe Improvement Agent (diff proposals) |
| FR-4.7 | Event Planning Agent (menu, scaled quantities, consolidated shopping, cook-day timeline) |
| FR-4.8 | Kitchen Management Agent — personal tier (expiry insights, restock reminders) |
| FR-4.9 | Run History screen with tool-call detail; per-plan caps wired to entitlements |
| §5 (Security) | Confirm-before-act, per-transaction caps — implemented now so auto-buy is a config flip later |

**Exit criteria:** PRD F4/F5/F8/F10 acceptance — 3-recipe cart draft with 60% pantry overlap ≤45s; reminders fire with app killed; expired item flagged on planned date; 50-recipe scaling QA suite sane; every run visible in Run History. **Risks:** quick-commerce deep-link fragility (fallback = list export); agent cost control (model routing: Flash default, frontier only for Event/Improvement). **Sellable:** full Pro/AI Pro+ agent surface per §9.4.

---

### M5 — Social & B2B: Sharing, Vault, Workspaces, Community · Weeks 23–28 (Jan 4 – Feb 13, 2027)

**Goal:** virality loops + the Team revenue line. Security doc `10-Security-RBAC-E2E.md` is implemented in full here.

| FR | Scope |
|---|---|
| FR-6.3 + FR-6.5 | **E2E Vault:** libsodium key hierarchy, signup keygen, Argon2id KEK, 64-digit recovery phrase, new-device restore, plaintext→vault migration job, not-encrypted-metadata trade-off UI (10-Security §2) |
| FR-6.1 + FR-6.4 | Share links (`/r/{token}#{key}` — fragment never sent to server), CSP-hardened web viewer, per-link permissions/expiry/revoke, anti-enumeration |
| FR-6.2 | Cook Together v1: shared task/timer/step state via Realtime + chat |
| FR-7.1–7.2 | Workspace create, built-in roles (Owner/Admin/Editor/Member) |
| FR-7.3 | Email invite flow: push + Inbox + Accept/Decline + both-party notifications; token expiry/rate limits |
| FR-7.4 | Join-request flow with anti-enumeration search |
| FR-7.5 | Workspace surfaces: shared library (workspace DEK), shared pantry, shared calendar, role management, seats (10 incl., ₹149 extra) |
| FR-7.6 | Leave/remove/transfer/delete with **automatic workspace key rotation on removal** |
| FR-7.7 | Audit log (Team 30-day) |
| §3.3 (Security) | workspaceRole.ts middleware + full RLS policy set as the final enforcement |
| FR-12.1–12.5 | Community feed, channels (public/private, moderation), recipe posts with "Add to my recipes", report/block + moderation queue, lightweight profiles |
| FR-4.8 | Kitchen Management Agent — Team tier (prep lists, par-level alerts, task assignment, wastage log) |

**Exit criteria:** PRD F6/F7/F12 acceptance — DB dump contains zero plaintext vault recipe bodies; share link opens accountless on web; revoked link 403s; invite + join-request flows deliver both-party push+inbox; Member role blocked server-side (proven by an RLS penetration test, §4); removed member loses workspace data after key rotation. **Risks:** E2E key-loss UX (explicit copy per 10-Security §2.7); scope creep (community is the descope candidate if M5 slips >2 weeks). **Sellable:** **Team ₹2,499/mo** + seat add-ons. **Enable PITR on Postgres before this phase (10-Security §8.4).**

---

### M6 — Enterprise Hardening & Auto-Buy v2 · Weeks 29–32 (Feb 15 – Mar 13, 2027)

**Goal:** Enterprise readiness + regulated commerce.

| FR | Scope |
|---|---|
| FR-4.2 (auto-buy) | Auto-buy via Razorpay UPI Autopay mandates (₹15,000 cap, pre-debit notices), linked-account token vault, webhook signature verification, role-gated workspace auto-buy — all per 10-Security §5 |
| ONDC v1.5 | Buyer-side Beckn integration (BigBasket + kiranas) where deep links insufficient (D11 phase 2) |
| FR-7.7 Ent | Audit retention 1–7yr, partitioned retention jobs, customer-managed export |
| §3.6 (Security) | SSO/SAML via Clerk (adr/0012), domain enforcement, "no external share links" org policy |
| Enterprise ops | Admin console (multi-workspace), GST invoicing/PO flow, 99.9% SLA plumbing (status page, uptime telemetry), DR drill sign-off |
| Hardening | Pen-test remediation, cert-pin rotation drill, load test to 100K MAU headroom (PRD §10) |

**Exit criteria:** auto-buy cannot execute without per-run confirmation + linked account + payment (attempted-bypass test passes); UPI mandate lifecycle (create/notify/pause/revoke) works in Razorpay sandbox + 10 live pilot txns; SAML login into a test IdP; restore-from-PITR drill < 4h. **Risks:** auto-buy regulation shifts (phased rollout per cohort); SSO edge cases per IdP. **Sellable:** **Enterprise (custom, sales-led)** + auto-buy for AI Pro+/Team.

---

### Calendar summary

| Phase | Solo + AI agents | 3-engineer team (mobile / backend+AI / design-eng) |
|---|---|---|
| M0 Scaffold | 2 wk | 1 wk |
| M1 Core capture | 4 wk | 3 wk |
| M2 Partner MVP | 6 wk | 4 wk |
| M3 AI surface | 4 wk | 2.5 wk |
| M4 Agents & commerce | 6 wk | 4 wk |
| M5 Social & B2B | 6 wk | 4 wk |
| M6 Enterprise | 4 wk | 3 wk |
| **Total to full launch** | **~32 wk (≈ 8 mo)** | **~21 wk (≈ 5 mo)** |

Public launch target (solo): **open beta ~week 20** (after M4, pre-B2B); **full launch week 32**.

---

## 3. Milestone Sizing as Agent Sessions

Each session = one focused Cursor/Claude Code run (2–6h human-supervised). Repo contains `/docs` (this handbook) and root `AGENTS.md` per `00-README.md` §How-to-use. Example prompts (copy-paste ready):

1. **M0-scaffold:** *"Scaffold the Turborepo+pnpm monorepo exactly per docs/07-File-Structure.md: apps/mobile (Expo SDK 57, Expo Router, TS strict, NativeWind), apps/api (Hono), packages/shared (Zod). Wire GitHub Actions CI with typecheck, lint, vitest, gitleaks, semgrep. No features."*
2. **M0-design:** *"Implement docs/11-Design-System.md tokens + components (Button, Card, Chip, TaskListItem, SubtitleOverlay) in packages/ui with light/dark themes. Ember Saffron #E85D04 primary. Add Storybook-style preview screen."*
3. **M0-auth:** *"Implement Clerk auth in apps/mobile: phone OTP, Google, Apple sign-in; session persistence; /me profile bootstrap. API: Hono authMiddleware verifying Clerk JWTs (JWKS). Reference docs/10-Security-RBAC-E2E.md §4."*
4. **M1-share:** *"Implement FR-1.1: expo-share-intent share target for text/image/video on iOS+Android, enqueue to ingestion_jobs, toast + push on completion, offline queue for logged-out shares. Follow docs/08-User-Flows.md share flow."*
5. **M1-ingest:** *"Implement FR-1.2 ingestion worker per docs/09-AI-System-Design.md §Recipe Extraction: URL resolve → oEmbed → yt-dlp/Apify → Gemini video understanding → schema.org/Recipe. Apply the SSRF guard stack in docs/10-Security §6.4 exactly (IP denylist, redirect re-validation, isolated pool)."*
6. **M1-library:** *"Implement FR-1.7 + FR-1.8: library list with PowerSync-backed search/tags/filters/sort, offline reads, queued edits with field-level LWW sync."*
7. **M2-session:** *"Implement FR-3.1–3.3, FR-3.7–3.9: Partner session with LiveKit RN + Gemini Live via ephemeral tokens from POST /sessions, task-list compiler, named timers, barge-in, live subtitles, End/auto-end. Enforce minute metering server-side per PRD §9.3."*
8. **M2-resilience:** *"Implement FR-3.10 + FR-3.12: sliding-window context compression, resumption tokens, GoAway handling, kill-app→resume task state, locked-screen audio (iOS bg audio / Android foreground service). Tech stack D3 is non-negotiable."*
9. **M2-vision:** *"Implement FR-3.4 + FR-3.5: 1 FPS frame streaming to the Live session, path-check vs expected step state, substitution replanning of pending tasks with session-record logging. Frames process-only per FR-3.13."*
10. **M3-discovery:** *"Implement FR-2.1–2.6: food-scoped Discovery chat with tools (web_search, fetch_page via SSRF-guarded fetcher, social_fetch, youtube_transcript), citation cards, proposal add/discard flow, plan-based history retention."*
11. **M3-memory:** *"Implement FR-11.1–11.4: memory_entries table + pgvector embeddings, cook-event capture from session summaries, partial-clue recall endpoint returning name+timestamp, Memory settings screen with per-category toggles and wipe."*
12. **M4-pantry:** *"Implement FR-8.1–8.5: pantry_items schema, qty/quality/mfg/expiry, status views (in stock/missing/run-out/expired/expiring-soon), manual+voice+receipt-photo entry, consumption decrement from FR-5.4."*
13. **M4-shopping:** *"Implement FR-4.2 (draft phase): missing-ingredients delta vs pantry, product search via quick-commerce data API, cart draft with price comparison, deep-link hand-off to Blinkit/Zepto/Instamart. Mastra suspend/resume confirmation; NO auto-buy."*
14. **M5-vault:** *"Implement FR-6.3 + FR-6.5 exactly per docs/10-Security-RBAC-E2E.md §2: react-native-libsodium key hierarchy (UMK/KEK Argon2id/collection DEK/RCK), 64-digit recovery phrase, new-device restore, plaintext→vault migration. Server must never receive plaintext keys — add a CI test asserting no key material in API payloads."*
15. **M5-rbac:** *"Implement FR-7.1–7.7 + docs/10-Security §3: workspaces, roles, workspaceRole.ts middleware, the full RLS policy SQL, invite + join-request flows with anti-enumeration, key rotation on member removal, audit_logs."*

---

## 4. Testing Strategy per Phase

| Layer | Tooling | When |
|---|---|---|
| Unit | Vitest (shared/utils, scaling engine, task compiler, entitlement math) | Every PR, from M0 |
| Schema/RLS | pgTAP + RLS penetration suite (user A cannot read user B / Member cannot write / removed member post-rotation) | Every migration; hard gate in M5 |
| API integration | Hono test client + Supabase local (supabase CLI) | Every API PR |
| AI golden sets | `09-AI-System-Design.md` evals: 50-item extraction set (FR-1.2 ≥90% field accuracy), 5-recipe guided-cook suite (FR-3), 100-prompt discovery set (FR-2.1 refusal rate), 50-recipe scaling QA (FR-10.2), memory-recall set (FR-11.2) | Nightly from the phase that introduces the feature; regression budget: no metric may drop >2pp |
| E2E mobile | **Maestro** (primary; AI-codegen friendly) — Detox only if Maestro flakes on LiveKit flows | Core flows from M1; full regression pre-launch |
| Voice/session soak | Scripted 30-min Partner sessions on device farm; reconnect/kill chaos | Weekly from M2 |
| Localization | Pseudo-loc CI + screenshot diff per FR-9.1 acceptance | From M3 |
| Beta program | TestFlight + Play internal → closed testing tracks; cohort flags via remote config | From M2 end |

Quality gates per phase = the phase's PRD acceptance criteria (§2 tables) + crash-free ≥99.7% on the beta cohort before widening.

---

## 5. Launch Plan

| Stage | When | Audience | Gate to advance |
|---|---|---|---|
| **Closed beta** | End of M2 (wk 12) | 100 users (founder network + 20 hotel/cloud-kitchen design partners) | F1 + F3 acceptance green; crash-free ≥99.5%; AI COGS/user within model (§6) |
| **Open beta (India)** | End of M4 (wk 22) | Public waitlist, EN+HI | DPDP consent + privacy policy live; minute caps + paywalls verified; support runbook |
| **Launch** | End of M5 (wk 28) consumer; M6 (wk 32) full incl. Enterprise | Play + App Store India, then global English | M5 exit criteria + store review approval |

**Store listing assets checklist:** icon (adaptive + iOS), 6.7"/5.5" iPhone screenshots, 7"/10" tablet, feature graphic (Play), short demo video (Partner session, 30s), localized listings EN+HI first, privacy nutrition labels (Apple) + Data safety form (Play) reflecting §7 consent matrix, age rating 18+ (or guardian consent flow) for DPDP.

**Compliance at launch:** privacy policy + terms (DPDP consent notice, Grievance Officer named), in-app consent toggles (§7.2 of security doc), account deletion ≤30d verified end-to-end, Razorpay KYC for payouts/invoicing, GST registration for B2B invoicing, store-billing policy re-audit (Apple IAP mandate on iOS; Google user-choice billing in India — per tech stack §9).

---

## 6. Team & Budget

### 6.1 Infra cost ramp (excl. AI COGS)

| Scale | Monthly infra | Composition |
|---|---|---|
| MVP (→1K MAU) | **$100–150** | Supabase Pro $25 + PowerSync $49 + Upstash ~$10 + Trigger.dev free + R2 pennies + EAS ~$45 (tech stack §5) |
| Closed→open beta (10K MAU) | **$400–700** | + PowerSync scale tier, Trigger.dev paid, Upstash growth, R2 ~$15, LiveKit starter |
| Launch (50K MAU) | **$1,500–2,500** | Supabase compute add-on + PITR, LiveKit scale, worker autoscale |
| 100K MAU | **$2,500–4,500** | + read replicas, R2 ~$60/TB, observability tiers; still ≤ ₹4/user/mo |

### 6.2 AI COGS ramp (per tech stack §2.3: ~$0.12–0.15 audio-only / $0.30–0.75 vision per 10-min session)

| Stage | Assumptions | Monthly AI COGS |
|---|---|---|
| Closed beta | 100 users × 8 sessions/mo × $0.30 avg | ~$250 |
| Open beta | 10K MAU × 20% partner users × 4 sessions × $0.25 | ~$2,000 |
| 100K MAU steady | 25% partner adoption (PRD §3), 6 sessions/mo, 60/40 audio/vision mix | **~$38–45K** → covered by AI Pro+ ₹699 pricing at ≥5% conversion (PRD targets); free-tier minutes are the subsidy to watch |

Guardrails that must stay ahead of COGS: plan minute caps (§9.3), per-session ceilings, model routing to Flash for structuring, cached embeddings, Sarvam for Indic async (8× cheaper).

### 6.3 Hiring plan

| Trigger | Hire |
|---|---|
| Now → M2 | Solo founder + AI agents; fractional design review at M0 |
| Open beta (M4 end) | **#1 Mobile engineer** (RN performance, LiveKit edge cases) |
| M5 | **#2 Backend/AI engineer** (agent runtime, RLS/security, cost engineering) |
| M5–M6 | **#3 Product designer** (B2B surfaces, design-system debt) |
| Post-launch | Support/ops (India languages), Enterprise sales lead when ≥10 Team pilots convert |

---

## 7. Risk Register (top 10)

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| 1 | Social-platform scraping breakage / ToS enforcement (IG/TikTok extractor churn) | High | High | Screenshot-import zero-risk path; Apify+yt-dlp dual fetchers; degrade to `not-a-recipe` gracefully (FR-1.3); user-initiated "access on behalf" posture; no media storage |
| 2 | Gemini Live pricing/session-cap changes (2-min video cap, rate limits) | Medium | High | D3 compression+resumption engineered from day 1; OpenAI Realtime fallback behind provider abstraction; per-session cost telemetry alerts |
| 3 | AI COGS blowout on unlimited* tiers | Medium | High | Hard caps + minute packs (§9.3); model routing (Flash default); free-tier models for low-stakes tasks; monthly COGS/user dashboard with kill-switches |
| 4 | Store policy (India): Apple IAP mandate, billing-fee changes | Medium | Medium | RevenueCat abstraction; Razorpay web-direct for Team/Enterprise; re-audit policy at launch (tech stack §9) |
| 5 | Auto-buy regulation (RBI recurring-payment rules, UPI mandate limits) | Medium | Medium | Auto-buy deferred to M6; confirmation-first design; ₹15,000 mandate cap; deep-link commerce works with zero regulatory surface |
| 6 | E2E key-loss support burden + bad UX press | Medium | Medium | Mandatory recovery-phrase onboarding with confirm-back; explicit copy (10-Security §2.7); test-restore flow in onboarding |
| 7 | LiveKit/background-audio store-review rejection | Low-Med | High | Early review-submission of M2 build; foreground-service justification docs; degrade to screen-on mode if rejected |
| 8 | Indic native-audio quality below bar | Medium | Medium | Sarvam STT/TTS fallback; per-language launch gates — ship EN+HI first, others behind flags |
| 9 | Solo-founder velocity risk (single point of failure) | Medium | High | Agent-session discipline (§3); hire #1 at open beta; community (F12) pre-approved as first descope candidate |
| 10 | Workspace recipe-IP leak (B2B trust killer) | Low | Very High | E2E vault + RLS final enforcement + key rotation on removal + watermarking + audit log; pen-test before M6 |

---

## 8. KPI Dashboard Spec (ties to PRD §3)

Implementation: PostHog dashboards + nightly Postgres materialized views into a `metrics` schema; events per PRD §11. Every tile shows current, 4-week trend, and target line.

| Tile | Definition | Source events/views | Target (12-mo) |
|---|---|---|---|
| North star | Weekly Partner-assisted cooks per active user | `partner_session_ended{reason}` / WAU | trending ↑ |
| Capture habit | Recipes saved per MAU / month | `import_completed`, `recipe_created` | ≥ 8 |
| Partner adoption | % WAU starting ≥1 session/week | `partner_session_started` | ≥ 25% |
| Session quality | Completion rate (finished or user-ended vs error) | `partner_session_ended{reason}` | ≥ 70% |
| Voice latency | p50/p95 round-trip (user stops → AI starts) | session telemetry | ≤1.2s / ≤2.5s |
| AI retention | D30 retention of users with ≥3 discovery msgs in week 1 | `discovery_message` cohort | ≥ 45% |
| Conversion | Free→paid % of MAU | `plan_purchased` | ≥ 5% |
| B2B | Paying Team workspaces | entitlements view | ≥ 200 |
| Language wedge | % sessions in non-English Indian languages (India) | `partner_session_started{language}` | ≥ 30% |
| Reliability | Crash-free sessions | Sentry | ≥ 99.7% |
| Ingestion health | Share→processed p95, failure rate by platform | `share_received`, `import_completed{platform,status}` | ≤60s p95 |
| COGS guard | AI cost per MAU, per plan, per session; margin per plan | cost telemetry | within §6.2 model |
| Commerce | Cart drafts, auto-buy conversion, cap-hit rate | `cart_draft_created`, `autobuy_confirmed` | trend only |
| Workspace health | Invites accepted %, join-request approve %, removal/key-rotation count | `ws_invite_resolved`, `ws_join_request_resolved` | trend only |
| Memory value | Recall success rate | `memory_recall{succeeded}` | ≥ 80% |
| Paywall funnel | paywall_shown{trigger} → plan_purchased by trigger surface | both events | optimize |

Review cadence: weekly founder review; the COGS-guard tile has automated alerts (Slack) at 80%/100% of monthly budget.

---

*Change control: phase FR mappings here and the entitlement matrix in PRD §9 must never diverge — any scope change updates both in the same PR.*
