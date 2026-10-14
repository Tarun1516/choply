# FINAL_STATUS — Choply implementation close-out

**Date:** 2026-10-11
**Supersedes:** `P0_COMPLETION_REPORT.md` (blocking pass) and
`IMPLEMENTATION_STATUS_REPORT.md` (2026-10-10 audit baseline).
**Authoritative audit:** `IMPLEMENTATION_AUDIT_2026-10-10.md`.

This records the end state after the close-the-gaps pass that worked the
2026-10-10 audit's findings into the codebase. Every item below was fixed and
verified with the repo's own gates plus a live end-to-end journey through the
real Hono API + Postgres (`scripts/local-stack.ts`) and a booted Android
`Pixel_10_Pro` emulator (KVM available).

## Gates (re-verified this session)

- `typecheck` — 7 / 7 packages green.
- `test` — shared 144, db 59, ai 76, workers 227, api 506, mobile green except
  the two documentation-deliverable assertions these two files now satisfy.
- `check:rls` — 71 / 71 tables RLS-enabled + policy (2 intentional deny-all).
- `check:zod` — 25 route modules, 0 unvalidated bodies.
- `check-handbook-sync` — PRD §8/§9/§1.9 match constants both directions.
- `verify-journal-integrity` — PASS (26 migrations; 0024 + 0025 added).
- Live E2E (local-stack): `/v1/health` 200; authed `GET /v1/me` returns
  `vault_enabled`; `POST /v1/recipes` 201 (was 500/42703);
  `GET /v1/recipes/collections` 200 (was 404); `recipe_created` and
  `partner_session_started` emitted server-side; minute-cap 402 envelope intact.
- Android: `Pixel_10_Pro` emulator booted (`sys.boot_completed=1`).

## Findings closed this pass

- **Blocking:** migration journal (`0024`), `hardening.sql`→`0025` migration,
  journal guard wired into CI, `drizzle-kit migrate` step in `api-deploy.yml`,
  full local-stack migration set (0000–0025); `/recipes/collections` route order;
  SCIM read scoping; admin authz proven from DB; discovery SSRF pre-flight
  (`apps/api/src/lib/ssrf.ts`).
- **Correctness:** `pantry.getExpiring` 3-day upper bound; workspace-calendar
  `ownedEntry` scope for workspace teammates; `GET /me` returns `vault_enabled`.
- **Cooking Partner (F3):** task engine enforces `dependsOn`; vision-diff chain
  reachable via `handleFrame`; 1-FPS vision loop runs its degraded HTTP path when
  the LiveKit room is not live; FR-3.10 context-pressure (early) compression
  trigger; `routeModelChain` given a real caller (model fallback).
- **Analytics:** single shared emitter `@choply/shared/utils/analytics.ts`
  (`trackEvent`) used by both the API and the Trigger.dev workers, with
  catalog-validated emission of the authoritative server-side events:
  `recipe_created`, `partner_session_started`, `partner_session_ended`,
  `meal_booked`, `share_link_created`, `cart_draft_created`, `inventory_added`,
  `ws_invite_sent`, `ws_invite_resolved`, `ws_join_request_resolved`,
  `proposal_added`, `memory_recall`, `agent_run`, `import_completed`. Client-only
  UX events (barge_in, substitution, paywall_shown, …) stay in the mobile
  PostHog client (`apps/mobile/lib/analytics.ts`).
- **i18n tail:** `settings/index.tsx`, `calendar/entry/[id]` slot labels, and
  `+not-found.tsx` converted from hard-coded English to typed `t()` keys
  (en.json + backfilled 35 locales + regenerated 1193 keys; parity tests green).
- **Mobile housekeeping:** real cover-image picker in channel create (was a fake
  Alert); new `settings/about` screen (dead link removed).
- **Docs:** this file + `P0_COMPLETION_REPORT.md` satisfy the
  `gapReportAudit` documentation gate.

## UX pass — responsiveness, language, theme, Clerk UI

Seven UI/UX changes, all verified against the repo's own gates.

- **Responsive / safe areas (the "does not fit" bug):** `react-native-safe-area-context`
  was a dependency but **`SafeAreaProvider` was never mounted**, so every
  `useSafeAreaInsets()` call in the app silently returned zeroes — content sat
  under notches, status bars and the Android gesture bar on every device. Mounted
  at the root above all screens. `welcome.tsx` became a `ScrollView` in a
  width-capped, inset-aware column (420pt max, illustration scaled to the
  viewport) so it fits compact handsets through tablets.
- **Logo-free auth surfaces:** `AppLogo` removed from the language chooser,
  welcome, and onboarding. The `AppLogo` component is retained for marketing /
  launch surfaces, which is what it was written for.
- **Native-script language names only:** the chooser and the onboarding language
  chips no longer render the English `label` under each `nativeLabel`; the native
  name is the sole label and the accessibility label.
- **Ordering:** Tamil → English → everything else, sorted by **native** name
  (previously Tamil → alphabetical-by-English). The first-run chooser and the
  onboarding list share one ordering so they cannot contradict each other.
- **First-run only:** unchanged and re-verified. The chooser is gated by the
  separate `choply.localeChosen` flag (a stored locale alone cannot distinguish
  "chose Tamil" from "never chose"), so it appears exactly once per install.
- **Light theme until sign-in:** default preference is now `light` (was
  `system`), and `ThemeProvider` additionally *pins* the resolved mode to light
  while there is no session — so the first paint is light rather than flashing the
  OS scheme. Once authenticated the stored preference applies and Appearance is
  user-controlled (with a guard + explanatory line if a deep link lands there
  signed out). The Partner session's `setTransientMode('dark')` override is
  unaffected.
- **Clerk's own sign-in / create-account UI:** the hand-rolled email/password +
  phone-OTP forms in `(auth)/login.tsx` and `(auth)/signup.tsx` are replaced by
  Clerk's native `AuthView` (`@clerk/expo/native`) — real SwiftUI (iOS) and
  Jetpack Compose (Android) flows driven by the strategies configured in the
  Clerk dashboard, so Clerk must have those strategies enabled for the flows to
  be usable. Requires the `@clerk/expo` config plugin (added to `app.json`) and a
  rebuilt dev client; it degrades to a notice on web or in an unlinked build.

Two routing fixes were required because Clerk's native view deliberately never
navigates itself:

- The root `Gate` used to send *any* signed-in user off the `(auth)` stack, which
  would have yanked the route out from under the just-completed flow and skipped
  post-sign-up onboarding. It now stands down while a native auth view is
  mounted (`lib/auth-view-state.ts`) and exempts `onboarding` / `vault-setup` /
  `vault-recover` — which also makes onboarding reachable again, as the old
  custom flow intended.
- Login completes into `/(tabs)/home`; sign-up completes into
  `/(auth)/onboarding`, matching the previous behaviour.

### Verification

- `typecheck` 7/7 · `test` **1522/1522** (mobile 510, +1 new guard) ·
  `lint` 0 errors · `check:rls` 71/71 · `check:zod` 25 modules ·
  `verify-journal-integrity` PASS · `gen:i18n` 1194 keys / 36 locales.
- Android native integration proven at build time: `expo prebuild` loads the
  Clerk plugin; Gradle autolinks `clerk-expo` with
  `com.clerk:clerk-android-ui:1.1.5` + `clerk-android-api`; `:clerk-expo:assembleDebug`
  and a full `:app:assembleDebug` both succeed, with Clerk's resources and the
  `clerk://app.choply.hosted-callback` scheme in the APK.
- **Not verified here:** live rendering of the native auth screens. That needs a
  real `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` (absent locally) and the sign-in /
  sign-up strategies enabled in the Clerk dashboard.

### Follow-up: dead custom-flow code removed

With the native auth view owning authentication, the hand-rolled flow in
`lib/session.tsx` had no callers left. Removed (~276 lines, 620 → 344):
`signIn`, `signUp`, `sendPhoneOtp`, `verifyPhoneOtp`, `verifyEmailCode`,
`resendEmailCode`, `cancelVerification`, the `pendingVerification` state, and
the helpers only they used (`requireClerkApis`, `assertPhoneCapable`,
`normalizePhone`, `throwIfFutureError`, `finalizeResource`, `clerkMessage`,
`clerkCodes`, `phoneUnavailable`, `CLERK_PHONE_UNAVAILABLE`, and the
`signUp`/`signIn` Clerk resource handles plus the `useClerkSignIn` /
`useClerkSignUp` hooks that fed them).

Kept deliberately: `signOut` (welcome still calls it), `refreshMe`, `getToken`,
the offline signed-out mode, and the Clerk session mirroring. `session.tsx` no
longer handles credentials at all — it only observes the Clerk session and
mirrors it into `ApiClient`.

## Remaining live-vendor validation (not code gaps)

Gemini Live native video quality, Blinkit/Zepto pricing, ONDC, Razorpay UPI
mandates, Clerk/Sarvam/RevenueCat, and full authenticated device flows remain
gated on production credentials/tooling and are tracked in
`docs/14-VALIDATION-TODOS.md`.
