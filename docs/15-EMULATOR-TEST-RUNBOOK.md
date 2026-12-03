# A2 — Native 1-FPS Gemini Live Video-In: Pixel 10 Pro Emulator Runbook

**Status:** Code complete and wired end-to-end (this session). Runtime proof pending — requires a real device/emulator running with the necessary API credentials.

**Why this runbook exists:** The previous audit flagged A2 as "code complete, runtime unproven" because the wiring spans three runtimes (mobile → LiveKit → Gemini Live) that can't all be exercised from this sandbox. The tests below let a human confirm the path on the Pixel 10 Pro emulator in ~30 minutes.

---

## 0. Prerequisites

Before running this runbook, you need:

| What | Where to get it | Required? |
|---|---|---|
| Android Studio with the Pixel 10 Pro AVD | Already installed on this machine | ✅ |
| Expo CLI | `npm i -g expo` | ✅ |
| An Expo account | https://expo.dev | ✅ |
| LiveKit Cloud project | https://cloud.livekit.io | ✅ |
| Gemini API key with **Live API access** | https://aistudio.google.com | ✅ |
| A Choply user account on the **Pro** or **AI Pro+** plan (partner sessions are gated) | Create via the app or Neon console | ✅ |
| Environment file with `EXPO_PUBLIC_*` + server secrets in place | See `.env.example` | ✅ |

> **Note:** Certificate pinning is **not implemented**. The previous header allowlist and placeholder pins were removed (they were security theatre); the app trusts the OS store. See `docs/CERT_PINS.md`.

---

## 1. Boot the API + workers locally

In one terminal:

```bash
# from repo root
cd apps/api
npx wrangler dev --port 8790
# expect: "Your worker has deployed to http://127.0.0.1:8790"
```

In a second terminal, the workers (Trigger.dev + BullMQ):

```bash
cd apps/workers
npm run dev
# expect: bullmq worker connects, trigger dev server listens
```

If your dev environment uses a remote database + dev-mode migrations instead, skip these and point `EXPO_PUBLIC_API_BASE_URL` at that API.

## 2. Build a dev client + install on the emulator

```bash
# from repo root
eas build --profile development --platform android --local
# (or --non-interactive if you've configured `eas.json`)
```

When the .apk is ready:

```bash
# boot the AVD
emulator -avd Pixel_10_Pro
# install + launch
adb install -r build/choply-dev.apk
adb shell am start -n app.choply/.MainActivity
```

Alternatively press **Run → Run 'app'** in Android Studio after `eas build --profile development --platform android` completes the Gradle sync.

**Faster local alternative (verified on this machine):** skip EAS and the dev client entirely —

```bash
# from repo root; builds, installs and launches the debug-signed release APK
ORG_GRADLE_PROJECT_reactNativeArchitectures=x86_64 pnpm --filter @choply/mobile android:release
```

The arch override drops the first build from tens of minutes to ~3–4 minutes; without it Gradle builds every ABI. The release APK bundles JS at build time, so a new `.env` requires a rebuild. See the README's "Run the app" section for details.

## 3. Sign in + enable Cooking Partner

1. Open the app, sign in with your test account.
2. **Settings → Privacy & Vault → Set up secure backup** (the non-skippable vault step). Confirm three groups of the recovery phrase.
3. Upgrade the account to AI Pro+ via **Settings → Plan & usage → Manage subscription** (or via Neon console: set `subscriptions.plan_tier = 'ai_pro_plus'` and `subscriptions.status = 'active'`).
4. Restart the app to pick up the new entitlement.

## 4. Open a recipe → start a partner session

1. Go to **Library**. Tap **+ New** and create a recipe with at least 4 steps and 3 ingredients (use the AI Pro+ entitlement to test vision).
2. On the recipe detail screen, tap **Start Cooking Partner**.
3. Pre-session sheet: keep Camera **on**, language `en`.
4. Tap **Begin session**. Accept the microphone + camera permission prompts.

## 5. Watch for the native video-in path

The runtime proof lives in **two log streams**:

### a. Mobile-side (`adb logcat` in another terminal):

```bash
adb -s emulator-5554 logcat -v time Choply:V ReactNativeJS:V *:S
```

What to look for, in order:

| Log line | What it proves |
|---|---|
| `[partner] LiveKit room joined` | The WebRTC session is up. |
| `[partner] Camera publish loop started @ 1 FPS` | The native publish loop is running. |
| `[frame-bridge] Subscribed to video track` | The LiveKit agent on the worker joined and is subscribing. |
| `[frame-bridge] Sending video frame to Gemini (seq=N)` | The 1 FPS JPEG path is alive — frames are reaching the agent worker. |

### b. Worker-side (the second terminal from §1):

| Log line | What it proves |
|---|---|
| `[geminiLive] session established: model=gemini-2.5-flash-native-audio-dialog` | The Gemini Live WebSocket is connected with the right model. |
| `[supervisor] injecting camera frame #N` | The supervisor is forwarding frames to Gemini. |
| `[visionDiff] vision_flag onPath=true` (or `false`) | The vision path-check is consuming frames and producing verdicts. |

**Success criterion:** A full guided cook of the recipe completes; at least one `vision_flag` event fires from the **native** path (not the HTTP `/frame-check` fallback). The session auto-completes when the last task ticks, and the summary card is saved to memory.

### c. Negative checks (must NOT happen):

| Log line | What it would mean |
|---|---|
| `Gemini Live WebSocket disconnected` repeatedly | Auth or network issue; the supervisor's 3-retry ladder kicks in. |
| `frame-bridge: data channel not available` | LiveKit room token missing the `canPublishData` grant. |
| No `[supervisor] injecting` lines despite `[frame-bridge] Sending` | The supervisor → geminiLive pipe is broken (this is the exact regression that the wiring in `apps/workers/agents/sessionSupervisor.ts:injectCameraFrame` fixes). |

## 6. Tear-down + report

When the session ends:

1. Tap **End Recipe** → confirm the session summary renders.
2. Verify the **cook history** entry appears at **Memory → Browse**.
3. Capture the adb logcat output to a file (`adb logcat -d > choply-a2.txt`).
4. Capture the worker stdout to a file.

If both the mobile and worker logs match the expected lines above, **A2 is closed**.

---

## 7. If something fails

| Symptom | Likely cause | Fix |
|---|---|---|
| Sign-in shows "Verify you are human" (Cloudflare Turnstile) and never completes | Clerk **bot protection** is enabled on this instance | In Clerk → *Attack protection* / *Bot protection*, turn it off for the dev instance. Re-enable it on the production instance before launch. Cloudflare is not an SSO provider in Clerk — it is a bot-protection layer, so it will not appear under SSO providers. |
| "the Clerk publishable key is missing in this build" | `apps/mobile/.env` has no `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`, or was copied from the root `.env` (Expo ignores non-`EXPO_PUBLIC_*` vars) | `cp apps/mobile/.env.example apps/mobile/.env`, paste the `pk_test_…` key, and `pnpm start --clear`. Confirm with `pnpm exec expo config --type public` (it should list `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`). |
| API returns 500 on **every** route, `/v1/health` included | `.env` value is an inline comment read as data (e.g. `DATABASE_URL=   # postgres://…` → `TypeError: Invalid URL` in the postgres driver) | Values go after the `=`, comments on their own line. Move inline comments up a line, or leave `DATABASE_URL=` empty to use embedded Postgres. |
| `EXPO_PUBLIC_API_BASE_URL` rejected | Wrong env at build time | Rebuild with the correct `.env`. |
| Cert-pin rejection | No pinning is implemented; the fake header check was removed | Nothing to disable. See `docs/CERT_PINS.md`. |
| `frame-bridge` doesn't subscribe | LiveKit token missing `roomJoin: true` + `canPublishData: true` | Update `apps/api/src/lib/livekit.ts` token grant. |
| Gemini Live rejects video | API key lacks Live API access | Request access from Google AI Studio; check `GEMINI_LIVE_MODEL` env. |
| No `vision_flag` events | Vision entitlement missing on the user | Verify the user's plan is AI Pro+ and minutes_balance > 0. |
| App crashes mid-session | Android foreground-service missing | Already configured in `app.json` (FOREGROUND_SERVICE_AUDIO_SESSION); if missing, run `expo prebuild` to regenerate `AndroidManifest.xml`. |

---

## 8. Quick smoke (no emulator needed)

A faster alternative that doesn't require booting Android: run the existing **vitest** suites that exercise the wiring:

```bash
cd /home/tarun/choply
npx vitest run apps/workers/agents/__tests__/geminiLive.test.ts
npx vitest run apps/workers/src/lib/__tests__/videoSegmenter.test.ts
```

These cover the supervisor-injection + reference-video paths at the unit level. They pass locally today (11 + 3 = 14 cases) but cannot prove the LiveKit room or Gemini WebSocket behaviour — only the emulator can.

---

## 9. Honest scope

What this runbook proves:

- The native1-FPS publish loop in `apps/mobile/app/partner/session/[id].tsx` is alive.
- The LiveKit agent on `apps/workers/agents/agentWorker.ts` joins the room and subscribes to the camera track.
- `frameBridge.ts` → `sessionSupervisor.injectCameraFrame()` → `geminiLive.sendVideoFrame()` is end-to-end live.
- The vision-diff worker consumes frames and produces verdicts.
- The session summary + memory write path still fires.

What this runbook does **not** prove:

- That the user-visible UX (camera preview, live subtitles, End Recipe CTA) feels right. That's manual.
- That the connection holds for a 2-hour cook. Stress test with a long recipe (biryani, 12 steps).
- That the session restarts cleanly after kill-app. Test by force-closing mid-session and tapping the "Resume session?" prompt.

If the runbook is followed and the expected log lines appear, the A2 row in `COMPLETION_REPORT.md` can be re-classified from 🚧 to ✅.