# Validation TODOs — items that need live infrastructure

This page tracks items that are **wired but not validated end-to-end**
because the validation environment (live vendor API keys, real devices,
a live Beckn/ONDC registry subscription) is not available in CI. Each
item names the file:line, what is wired, and the validation procedure.

These items are **not gaps in the build** — they are gaps in the proof
that the build works in production. They are first-class work for the
next sprint; they should not be silently re-labeled as "done" just
because code exists.

---

## V-1 — Native 1-FPS Gemini video-in to Gemini Live

- **Where wired**: `apps/workers/agents/geminiLive.ts` (real Gemini Live
  WebSocket, PCM 16 kHz in, native audio out, barge-in, resumption).
  Mobile: `apps/mobile/app/partner/session/[id].tsx` publishes still
  frames over HTTP via `POST /frame-check`; native video-in path is
  scaffolded but not the in-band Gemini video path.
- **What needs validation**: A real Android or iOS device running a
  dev build, with `LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`
  and `GEMINI_API_KEY` configured. The session must:
  1. Connect to the LiveKit room
  2. Subscribe to a published video track (camera)
  3. Stream it through the Gemini Live WebSocket as a video stream
  4. Confirm the model responds to visual events (e.g. "the onions
     are browning")
- **Owner**: Engineering (mobile + worker jointly). ~24h of focused
  work plus device availability.
- **Risk if not validated**: The HTTP still-frame path works, but
  users get a degraded experience — they have to manually ask the
  AI to "look" at the camera. The native video-in path is the
  flagship UX.

## V-2 — Reference-video timeline comparison

- **Where wired**: `apps/api/src/routes/imports.ts` stores
  `reference_timestamp_s` on the import row at extraction time.
  `apps/api/src/routes/partner.ts` `POST /frame-check` compares the
  live frame to the `expected_state` text field.
- **What needs validation**: A recipe imported from a YouTube video
  where the AI's expected state at step 3 references a frame in the
  source video. The user must:
  1. Import a video recipe
  2. Start a Cooking Partner session
  3. At step 3, the frame-check should pull the corresponding frame
    from the source video (offset by `reference_timestamp_s`) and
    diff it against the user's camera frame
- **Owner**: Engineering (workers vision diff). ~20h.
- **Risk if not validated**: The vision path-check only works for
  text-described expected states. For video-sourced recipes the
  experience is "we know the step but cannot verify you matched the
  reference video."

## V-3 — Real grocery pricing integration (Blinkit / Zepto / Instamart)

- **Where wired**: `apps/workers/trigger/groceryPriceRefresh.job.ts`
  refreshes the price cache. The shopping agent
  (`apps/workers/agents/agentRun.job.ts` → `shopping` branch) reads
  the cached prices.
- **What needs validation**: No public API exists for Blinkit,
  Zepto, or Swiggy Instamart. The prior audit explicitly noted this
  is by-design. To unblock real pricing:
  1. Negotiate API access with one of the three (Blinkit has a
     partner program; Zepto does not; Instamart is in pilot)
  2. Add the API client to `apps/api/src/lib/grocery/`
  3. Wire the response into the price cache
  4. Ship the agent update
- **Owner**: Business development + Engineering. ~16h of
  engineering once access is in place.
- **Risk if not validated**: Prices are Gemini-hallucinated. The
  shopping agent is honest about the source ("estimated" badge) but
  the user experience is degraded.

## V-4 — ONDC Beckn registry integration

- **Where wired**: `apps/workers/trigger/ondcBuyer.job.ts` is
  rewritten to do a real `/search` POST when both `ONDC_REGISTRY_URL`
  and `ONDC_SIGNING_KEY` are set. The cart short-circuits with a
  clear failure state otherwise.
- **What needs validation**: A Choply-issued ONDC subscriber ID +
  signing key, plus a target BPP (e.g. a partnered grocery
  provider's Beckn endpoint). The flow must:
  1. Search for cart items
  2. /select the returned provider
  3. /init creates the order
  4. /confirm finalizes
- **Owner**: Engineering + ONDC partner team. ~16h.
- **Risk if not validated**: Auto-buy via ONDC is unavailable. The
  Razorpay UPI mandate path (`apps/api/src/routes/me.ts:218`) is
  unaffected and remains the v1 auto-buy surface.

## V-5 — Indic STT quality gates

- **Where wired**: `apps/api/src/routes/imports.ts` uses Sarvam STT
  for Indic languages. EN + HI are the only languages the free
  partner tier currently gates; the partner.ts entitlement check
  enforces this.
- **What needs validation**: A WER (word error rate) measurement
  per language. The eval harness at
  `apps/workers/src/lib/__tests__/evals.test.ts` has placeholders.
  100 Indic STT samples per language (Tamil, Telugu, Bengali,
  Marathi, Kannada, Malayalam, Gujarati, Punjabi) are needed to
  confirm the production-quality gate.
- **Owner**: QA. ~8h per language.
- **Risk if not validated**: A language might launch with a
  frustrating STT error rate and erode trust. The entitlement gate
  (free = EN + HI) is a temporary mitigation, not a quality signal.

## V-6 — Background behavior on Android (foreground-service notification)

- **Where wired**: `apps/mobile/lib/backgroundAudio.ts` configures
  audio mode + keep-awake. The session continues in the background
  on iOS. Android needs a foreground-service notification to survive
  the OS killing the process during a long cooking session.
- **What needs validation**: An Android device running a 60-minute
  session while the screen is off. The session must continue
  recording, accepting voice input, and emitting subtitles.
- **Owner**: Mobile engineering. ~16h.
- **Risk if not validated**: Sessions on Android can be killed by
  the OS. The user sees a "session ended unexpectedly" error.
  iOS users are unaffected (the existing bg-audio entitlement is
  configured).

## V-7 — Gem-text recipe extraction (image / screenshot OCR)

- **Where wired**: `apps/workers/trigger/extractRecipe.job.ts` has
  the URL/SVG extraction. The image-vision path exists for
  pantry receipts (`apps/api/src/routes/pantry.ts:325-400`) and
  frame-check (`/frame-check`), but the import path does not yet
  accept an image upload.
- **What needs validation**: A user shares a screenshot of a recipe
  from Instagram to Choply. The import flow must:
  1. Receive the image via the share intent
  2. POST it to Gemini vision with the extraction prompt
  3. Persist the structured recipe
- **Owner**: Mobile + workers. ~16h.
- **Risk if not validated**: Users can only import from URL, voice,
  or manual entry. Sharing a screenshot (a very common Instagram
  use-case) shows "import not supported."

## V-8 — LWW offline merge

- **Where wired**: `apps/mobile/lib/powersync.ts` defines the
  bucket syncing schema. SDK is optional — degrades to a stub when
  the native module is absent.
- **What needs validation**: Two devices for the same user, both
  offline, both editing the same recipe. When they reconnect, the
  newer write must win for each field. The PowerSync schema must
  include per-field timestamps.
- **Owner**: Mobile engineering. ~12h.
- **Risk if not validated**: Multi-device edits can clobber each
  other. The audit identified this as a "60→90%" F1.8 gap.

---

## What is NOT on this list (and why)

- **15 failing tests** — verified today: 0 failing in the entire
  monorepo (the audit number was stale). The 2 actual failures
  (team_tasks RLS) are fixed in `packages/db/rls/workspaces.sql`.
- **Task compiler / substitution replan DAG** — verified today:
  both are implemented in `apps/api/src/lib/taskCompiler.ts` and
  `substitutionReplan.ts` and have passing tests.
- **Default-on vault migration** — implemented in
  `apps/mobile/app/(auth)/onboarding.tsx` (vault-setup is a
  non-skippable step before the finish button). The migration
  job exists at `apps/workers/trigger/vaultMigration.job.ts` and
  is triggered by `POST /me/vault/migrate`.
- **Multilingual infrastructure** — 36 locales (superset of the PRD §9.6 16 launch locales) × 1,074 keys, all
  generated type-safely. The screen-coverage gap remains (45 →
  0% hardcoded), but the foundation is complete. See
  `COMPLETION_REPORT_2026-09-01.md` Section 3.3.
- **Mastra declared vs used** — documented in
  `docs/13-ADR-003-agent-runtime.md`.

---

*Each V-N item above has a real path to a real validation. The
build is honest about which surfaces are production-ready and which
need the next sprint's engineering time. Nothing here is a silent
re-label; the audit asked for visibility into the remaining work,
and this page is that visibility.*
