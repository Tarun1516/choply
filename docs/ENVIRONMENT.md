# Environment and third-party keys

## The short answer

**No — backend API keys do not belong in `apps/mobile/.env`.** Expo compiles
every `EXPO_PUBLIC_*` value into the app binary; non-public keys placed there are
unused by the app and readable by anyone who extracts the bundle.

The keys that were in `apps/mobile/.env` have been moved into the repo-root
`.env`. The mobile file now passes `node scripts/check-env-layout.mjs`.

## Correct locations

| Location | Gitignored? | Put here | Never put here |
|---|---|---|---|
| `apps/mobile/.env` | yes (`.env`) | `EXPO_PUBLIC_*` only: Clerk **publishable** key, API URL, public RevenueCat SDK key, Sentry DSN, PostHog project key, env name | database URLs, Clerk secret, provider API keys, webhook secrets, service-role keys, `EXPO_PUBLIC_DEV_TOKEN` outside local testing |
| `.env` (repo root) | yes | Local backend configuration: `DATABASE_URL`, Clerk issuer/JWKS, Gemini/LiveKit/Deepgram/Sarvam/ElevenLabs/Trigger/Razorpay/Resend keys, media/linked-account secrets | anything mobile-only; real production values once deployed |
| `apps/api/.dev.vars` | yes (ignore rules in repo) | Optional separate copy for `wrangler dev`; same backend keys as root `.env` | mobile values |
| Cloudflare Worker secrets | n/a | **Production** values for every backend secret: `wrangler secret put NAME` | values committed to the repo |
| `apps/mobile/app.json` `extra` | committed | public identifiers only (e.g. RevenueCat public SDK key if you keep it there) | any secret |

The local stack reads the repo-root `.env` first and only borrows
`CLERK_ISSUER`, `CLERK_JWKS_URL`, `CLERK_AUDIENCE` and
`MEDIA_SIGNING_SECRET` from `apps/mobile/.env` as a legacy fallback. The mobile
file is **not** a backend config file.

`DATABASE_URL` in the root `.env` is the deployed Neon URL. The local stack
still starts embedded Postgres by default and never writes to Neon unless you
explicitly run `LOCAL_STACK_USE_EXTERNAL_DB=1 node ... scripts/local-stack.ts`.

## What moved

These non-public keys were removed from `apps/mobile/.env` and copied into the
root `.env` when the root value was empty:

`DATABASE_URL`, `CLERK_ISSUER`, `CLERK_JWKS_URL`, `GEMINI_API_KEY`,
`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `DEEPGRAM_API_KEY`,
`SARVAM_API_KEY`, `ELEVENLABS_API_KEY`, `TRIGGER_SECRET_KEY`.

The mobile file keeps only `EXPO_PUBLIC_*` values.

## You still need to do two things

1. **Rotate every third-party key that was in the mobile file.** Moving a key
   does not remove copies from Expo logs, old bundles, CI artifacts or a built
   APK. Rotate in each provider dashboard, then update root `.env` and
   Cloudflare secrets:
   - Google AI Studio → Gemini API key
   - LiveKit Cloud → API key/secret
   - Deepgram → API key
   - Sarvam → API key
   - ElevenLabs → API key
   - Trigger.dev → secret key
   - Neon/Postgres → database password/URL
   - Razorpay/Resend/RevenueCat if those were ever placed there
2. **Set `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`** in `apps/mobile/.env`. The
   publishable key (`pk_test_…` / `pk_live_…`) is public and is the only Clerk
   value the app needs. Never put the Clerk secret key in the mobile file.

`EXPO_PUBLIC_API_BASE_URL` in the mobile file is **local only**. There is no
custom domain in this repository; `client.ts` defaults to
`http://localhost:8790/v1`. Set a real HTTPS URL in the EAS environment only
when you own and route a domain.

## Verify

```bash
# Fails if a non-public key is present in the mobile env file. Prints names only.
node scripts/check-env-layout.mjs

# Local stack (embedded Postgres by default; opt into an external DB explicitly)
node node_modules/tsx/dist/cli.mjs scripts/local-stack.ts

# Expo public config sanity check
(cd apps/mobile && npx expo config --type public)
```

## Production

`wrangler secret put` every backend secret before deploying. CI pushes the
platform-admin allowlist automatically; provider keys, `DATABASE_URL`,
`MEDIA_SIGNING_SECRET`, `LINKED_ACCOUNT_KEK`, Clerk values, and SCIM/SAML
secrets are manual by design. The deploy checklist in
`docs/qa/DEPLOY-CHECKLIST.md` tracks them.

`.easignore` and `.gitignore` both exclude the real env files. The guard script
runs in CI so a future copy/paste of the root env into the mobile env fails the
build.
