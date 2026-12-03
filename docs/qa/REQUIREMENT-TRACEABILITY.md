# Choply — PRD requirement traceability

**Source of truth:** `docs/01-PRD.md` (F1–F12, entitlement matrix §9, NFR §10).
**Executed:** 2 December 2026 against a real local stack — embedded Postgres 18.4
with every migration and RLS file applied, the real Hono API, real database rows,
test-controlled RS256 JWKS + dev-token identity, and the real Expo web app in
Chromium via Playwright. No production credential or paid AI/provider key was used.

## Status legend

| Status | Meaning |
| --- | --- |
| **PASS** | Exercised end-to-end in this run through the real UI/API/DB; acceptance behaviour observed. |
| **PARTIAL** | Code, route or screen exists and basic behaviour works, but a provider/device branch, an edge case, or the full acceptance path is unverified. |
| **FAIL** | The requirement's primary path is broken, or a required surface is absent. |
| **NOT RUN** | No evidence in this run; native/provider/device prerequisites unavailable. |

Counts from this run: **1,279 automated tests, all passing** across API/mobile/
shared/AI/workers/DB, **60 full-stack API E2E checks pass**, and the browser E2E
passes **19/19 steps** across the signed-in UI.
An Android release APK built and passed static checks, but no device/emulator run
was possible: the host has no `/dev/kvm`, `adb devices` is empty, and the
`Pixel_10_Pro` AVD fails to boot. Device-only claims below are therefore not
marked PASS.

## F1 — Social import, manual recipes, voice notes

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-1.1 | Native share target on iOS/Android, offline share cache | **FAIL** | `app/+native-intent.tsx` exports a React component default, but Expo Router's `+native-intent` contract is a `redirectSystemPath()` function; the app never mounts `ShareIntentProvider`. Native share routing cannot fire. Web `/share-intent` route itself renders. |
| FR-1.2 | URL/video/image/text ingestion into structured recipe | **PARTIAL** | Worker extraction code and 227 worker tests pass (incl. image extraction, video segmenter); no live provider key, so no real Instagram/YouTube ingestion was executed. |
| FR-1.3 | Imports review states, retry, bookmark fallback | **PARTIAL** | `/imports` screen renders; retry/bookmark routes exist. No full queued→processing→ready/failed lifecycle was driven because the async trigger is a no-op without `TRIGGER_SECRET_KEY`. |
| FR-1.4 | Canonical-URL dedupe, no quota charge on re-share | **PASS** | `new-features-e2e.test.ts`: first import 202, `?utm_source` re-share returns `duplicate:true`, counter stays at 1, imports 2–10 succeed, 11th returns 402. |
| FR-1.5 | Full manual recipe editor, autosave | **PASS** | Browser: create from dock → detail → edit title → persisted in API and rendered. API: create/PATCH/delete 200. |
| FR-1.6 | Voice note → structured recipe with audio + transcript | **FAIL** | The client still sends `body: { uri, name, type }` to a raw-audio endpoint (not a Blob/FormData/stream). The idempotency key is now valid, but the audio body is not uploadable as written. |
| FR-1.7 | Search, tags, collections, cuisine/diet filters, sort, bulk actions | **PASS** | API E2E: collection create/filter, bulk add, sort+diet 200, bad sort 400. Library UI renders and survives reload. |
| FR-1.8 | Offline cached recipes, queued edits, reconnect sync | **PARTIAL** | 10 offline unit tests pass (cache list/entity, offline banner, queue). No airplane-mode/device test. |

## F2 — AI recipe discovery

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-2.1 | Food-only domain scoping | **PARTIAL** | 18 AI safety-suite tests pass; no live model call. |
| FR-2.2 | Web/social fetch tools + citation cards | **PARTIAL** | 16 tool-coverage tests; source-card rendering exists; no provider-backed turn run. |
| FR-2.3 | Proposal card → add to library, discard, variants | **PARTIAL** | Proposal/accept/decline code and SSE parser exist; not exercised against a live model. |
| FR-2.4 | Searchable history with plan retention | **PARTIAL** | Chat history screen and `/ai/chats` work; retention windows not verified. |
| FR-2.5 | Personalization from prefs/pantry with consent | **PARTIAL** | Context assembly code exists; no end-to-end ranking assertion. |
| FR-2.6 | Home search, AI tab, find-similar entry points | **PARTIAL** | `/ai` renders with history after the session-gate fix; find-similar flow not driven. |

## F3 — Cooking Partner

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-3.1 | Setup sheet, servings/diet/camera/voice/language, minute metering | **PARTIAL** | `/partner/setup` renders; partner-session POST wrapper now sends a UUID idempotency key; no session was started without LiveKit/Gemini keys. |
| FR-3.2 | Realtime speech-to-speech, barge-in, subtitles, typed fallback | **NOT RUN** | Requires LiveKit/Gemini Live credentials and a microphone-capable device. |
| FR-3.3 | Guided steps with confirmation | **NOT RUN** | Depends on FR-3.2. |
| FR-3.4 | 1 FPS vision path-check | **NOT RUN** | Camera/device + vision provider unavailable; audit also found the vision helper fails open (`onPath:true, confidence:0.3`). |
| FR-3.5 | Substitution replan of pending tasks | **PARTIAL** | Task/timer code and unit tests exist; no live session. |
| FR-3.6 | Own-recipe inference with confirmation | **PARTIAL** | Prompt/model code exists; unverified. |
| FR-3.7 | Task engine auto-completion | **PARTIAL** | Task compiler tests pass (7); no live detection path. |
| FR-3.8 | Named concurrent timers + notifications | **PARTIAL** | Timer API/unit tests pass; device notification delivery not run. |
| FR-3.9 | End Recipe + auto-end | **PARTIAL** | Session control code exists; no live session. |
| FR-3.10 | Reconnect/resume/context compaction | **NOT RUN** | Needs live transport. |
| FR-3.11 | Summary → cook history + memory + inventory prompt | **PARTIAL** | Memory/session summary routes exist; no completed live session. |
| FR-3.12 | Locked-screen background audio, camera pause | **NOT RUN** | Device-only. |
| FR-3.13 | Kitchen safety guardrails/disclaimer | **PARTIAL** | Safety prompt/eval tests exist; live output unverified. |

## F4 — Agent Hub

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-4.1 | Tool-scoped agents, caps, run logs, confirm-before-act | **PARTIAL** | `/agents` renders; run route requires UUID key now. Without `TRIGGER_SECRET_KEY` the 202 leaves the run queued and no worker executes it. |
| FR-4.2 | Shopping Agent cart draft, price comparison, hand-off/autobuy | **PARTIAL** | Cart draft/checkout API tests (18 shopping-budget tests) pass; grocery pricing is a placeholder and no real Blinkit/Zepto/ONDC rail was called. |
| FR-4.3 | Nutrition Coach | **PARTIAL** | Agent definition/route present; no provider-backed run. |
| FR-4.4 | Budget Agent | **PARTIAL** | Budget/usage routes exist; no live run. |
| FR-4.5 | Learning Agent | **PARTIAL** | Agent definition present; unverified. |
| FR-4.6 | Recipe Improvement diff/version | **PARTIAL** | Worker tests (5) pass; no live run. |
| FR-4.7 | Event Planning Agent | **PARTIAL** | Agent definition present; unverified. |
| FR-4.8 | Kitchen Management Agent | **PARTIAL** | Pantry insight surfaces exist; unverified. |
| FR-4.9 | Run logs + hard caps + paywall | **PARTIAL** | Cap/entitlement tests pass; agent-cap concurrency is still racy (audit). |

## F5 — Meal calendar and reminders

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-5.1 | Month/week/day calendar, book/move/recur/notes | **PASS** | API E2E: book 201, notes PATCH 200, move 200, persisted, delete 204, recurring 2xx, skip occurrence 2xx. Browser renders the booked dinner. |
| FR-5.2 | Local push reminders, Free 3-active limit | **PARTIAL** | Scheduling code exists; no device notification observed. Push registration is still not provable (see FR-7.3). |
| FR-5.3 | Inventory/quality/expiry check on booking, add-missing action | **PARTIAL** | Pantry and calendar routes work; the cross-check UI path was not asserted end-to-end. |
| FR-5.4 | Post-cook inventory decrement prompt | **PARTIAL** | Consume route works (Free correctly 402); no completed Partner summary drives it. |
| FR-5.5 | Serving-aware scaling before checks | **PARTIAL** | Scaling utilities/tests exist; calendar integration unverified. |

## F6 — Sharing, Cook Together, vault

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-6.1 | Share links, read-only viewer, active/revoked/expired, Free 3 | **PASS** | `share-viewer-e2e.test.ts` 16/16: create, public view, revoke, expiry, CSP. |
| FR-6.2 | Cook Together shared task/timer/step state + chat | **PARTIAL** | Routes/unit tests (4) exist; no realtime participants were connected. |
| FR-6.3 | E2E vault encryption, DEK wrapping, recipient re-encryption | **PARTIAL** | Vault contract/migration tests pass (5+3); audit flags lossy seal/finalize-409 behaviour, not re-tested on device. |
| FR-6.4 | Per-link permission/expiry/revoke, workspace key | **PASS** | Share-link revocation and expiry verified in the 16/16 suite. |
| FR-6.5 | Recovery phrase/password KEK backup, unrecoverable messaging | **PARTIAL** | Vault setup/recover screens and contract tests exist; no native key-store/recovery drill. |

## F7 — Workspaces and RBAC

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-7.1 | Create workspace with type/avatar; creator Owner | **PARTIAL** | Free plan correctly returns 402; no Pro-plan workspace creation was driven. |
| FR-7.2 | Owner/Admin/Editor/Member roles, custom bundles | **PARTIAL** | Role/permission route tests exist; no full role matrix through UI. |
| FR-7.3 | Email invite + push + Inbox accept/decline | **PARTIAL** | Invite/inbox routes exist. Push is not proven: the client now posts to the correct `/inbox/devices`, but no EAS `projectId` is configured, so `registerForPush()` returns null. |
| FR-7.4 | Join-request search/approve/decline | **PARTIAL** | Join-request route exists; no two-user UI flow. |
| FR-7.5 | Shared recipe library/pantry/calendar, seats | **FAIL** | Workspace scoping reads memberships for pantry/calendar, but the shared recipe library required here is absent; member entitlements never consult the workspace plan. |
| FR-7.6 | Leave/remove/transfer/soft-delete | **PARTIAL** | Routes and tests exist; only workspace-create entitlement was exercised this run. |
| FR-7.7 | Team audit log retention | **PARTIAL** | Audit tables/policies exist; retention windows unverified. |

## F8 — Pantry inventory

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-8.1 | Stock item with qty/quality/mfg/expiry/location/brand/barcode/price | **PASS** | Browser added “E2E Tomatoes” through the real add screen; POST 201, item persisted and rendered. |
| FR-8.2 | In-stock/missing/run-out/expired/expiring views + colour semantics | **PASS** | `/pantry` now loads on focus (was always empty), renders status filters and item rows correctly after the quantity-shape fix. |
| FR-8.3 | Manual, voice, receipt, barcode, quick-add | **PARTIAL** | Manual works. Voice/receipt paths are not proven; receipt upload relies on `(api as any).opts`, which does not exist, so it sends no bearer token. |
| FR-8.4 | Consumption decrements; low-stock thresholds | **PARTIAL** | Consume route returns the expected Free-tier 402 and logs transactions; success decrement path was not run on a paid/capable plan. |
| FR-8.5 | Calendar/shopping/agent/substitution integration | **PARTIAL** | Individual routes work; cross-feature integration unverified. |
| FR-8.6 | Team inventory with role rights and attribution | **PARTIAL** | Workspace scoping exists; no team inventory UI flow. |

## F9 — Multilingual

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-9.1 | Full UI localization, RTL, switcher | **PARTIAL** | 36 locales are declared and the chooser persists English across reload; non-English/RTL screens were not visually audited. |
| FR-9.2 | AI/voice/agents in user language incl. Hinglish | **PARTIAL** | Locale plumbing exists; no live model/voice call. |
| FR-9.3 | Ingredient localization via canonical IDs | **PARTIAL** | Ingredient seed (735) and display plumbing exist; no cross-language rendering assertion. |
| FR-9.4 | Metric/Imperial + Indian units | **PARTIAL** | Unit utilities and 13 tests pass; UI toggle not exercised. |

## F10 — Serving prediction and scaling

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-10.1 | AI serving prediction on cards/calendar/summary | **PARTIAL** | Prediction route/wrapper exists; no live model result. |
| FR-10.2 | Unit-aware rescaling and rounding | **PARTIAL** | Scaling eval tests (2) and unit tests exist; no kitchen-UI assertion. |
| FR-10.3 | AI Pro+ bulk scale/event batching | **PARTIAL** | Code path exists; unverified. |

## F11 — Long-term memory

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-11.1 | Structured + embedded cook/preference memory | **PARTIAL** | `/memory` renders; persistence routes exist; no semantic recall query run. |
| FR-11.2 | Partial-clue recall with name + timestamp | **PARTIAL** | Code exists; no live model/vector search. |
| FR-11.3 | Memory used by discovery/partner/agents + why-chips | **PARTIAL** | Context-assembly code exists; no live inference. |
| FR-11.4 | Browse/edit/delete/forget + plan retention | **PARTIAL** | Control routes/screen exist; retention purge jobs are missing per audit. |

## F12 — Community and channels

| ID | Requirement | Status | Evidence / gap |
| --- | --- | --- | --- |
| FR-12.1 | Public feed, like/comment, follow creators | **PARTIAL** | Community tab renders; channel feed/post/pin API verified. Like/comment/follow UI not driven. |
| FR-12.2 | Public/private channels, owner moderation | **PASS** | API E2E: create channel, create post, feed returns `canModerate`, owner pin 2xx, non-member cannot moderate. |
| FR-12.3 | Recipe post cards, “Add to my recipes”, cook from post | **PARTIAL** | Posting works; add/cook-from-card path not run. |
| FR-12.4 | Report/block, moderation queue, NSFW/spam | **PARTIAL** | Report routes and 6 moderation tests pass; no end-to-end report→queue review. |
| FR-12.5 | Lightweight profiles, badges, owned channels | **PARTIAL** | Profile route/screen exists; badge/owned-channel display unverified. |

## NFR §10 (selected)

| Area | Status | Evidence / gap |
| --- | --- | --- |
| Security / RLS | **PARTIAL** | Local Postgres applies every `rls/*.sql`; 63 DB tests incl. force-RLS pass. **Production deploy gap:** the deploy workflow runs only `drizzle-kit migrate`; the standalone RLS policy files are not journaled, so a fresh deploy can force RLS on tables without creating their policies. |
| Authentication | **PARTIAL** | Test JWKS and real JWT middleware work; deep-link 401 race fixed by mounting routes only after the session token exists. |
| Performance | **NOT RUN** | No load test or p95 measurement. |
| Accessibility | **PARTIAL** | 320 px overflow check passes; no axe/WCAG or screen-reader audit. |
| Privacy / secrets | **FAIL** | Expo dev log dumped backend secret names; `apps/mobile/.env` mirrors backend secrets. To be remediated in the security-audit task. |
| Observability | **PARTIAL** | Request IDs/Sentry/PostHog wiring exist; consent-gated initialization not verified. |

## Bottom line

The **core signed-in loop** (language → home → manual recipe → edit → pantry →
calendar → AI/agents/memory/inbox/imports/workspaces/settings/share/partner
screens → 320 px) works against real RLS Postgres after the defects fixed below.
The **requirements that are not yet demonstrably working** are native share-target
routing (F1.1), voice/receipt upload (F1.6/F8.3), workspace shared recipe library
(F7.5), push registration/delivery (F5.2/F7.3), asynchronous AI/partner flows
without provider secrets (F2/F3/F4), and production RLS deployment.
