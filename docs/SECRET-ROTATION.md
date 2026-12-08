# Secret rotation runbook

The backend keys that were sitting in `apps/mobile/.env` have been moved to the
repo-root `.env`, but **moving a secret is not rotation**. The root `.env` also
contains older production credentials (R2/Upstash/ONDC/Expo tokens and Google
credentials); rotate those too, and move CI-only values (`EXPO_TOKEN`,
`EAS_TOKEN`) into GitHub encrypted secrets rather than a developer file. Expo may have written
them into local logs, old bundles, CI artifacts, or a previously built APK.
Rotate each one in the provider dashboard, then update the root `.env` and the
Cloudflare Worker secrets.

| Provider | Dashboard | Replace |
|---|---|---|
| Google AI Studio | API keys | `GEMINI_API_KEY` |
| LiveKit Cloud | Project → Keys | `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |
| Deepgram | Console → API keys | `DEEPGRAM_API_KEY` |
| Sarvam | Dashboard → API keys | `SARVAM_API_KEY` |
| ElevenLabs | Profile → API keys | `ELEVENLABS_API_KEY` |
| Trigger.dev | Project → API keys | `TRIGGER_SECRET_KEY` |
| Neon | Project → Roles / connection string | `DATABASE_URL` |
| Razorpay | Dashboard → API keys / webhook secret | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| RevenueCat | Project → API keys / webhook auth | `REVENUECAT_API_KEY`, `REVENUECAT_WEBHOOK_SECRET` |
| Resend | API keys | `RESEND_API_KEY` |
| Clerk | API keys | `CLERK_SECRET_KEY` (public `pk_…` stays in `apps/mobile/.env`) |
| Upstash Redis | Console → REST tokens | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` |
| Upstash Redis (queues) | Console → Connect → ioredis | `UPSTASH_REDIS_URL` (`rediss://…:6379`) — rotate the password from the same screen; BullMQ cannot use the REST URL |
| Cloudflare R2 | R2 → Manage API tokens | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` |
| Expo/EAS | Access tokens | `EXPO_TOKEN`, `EAS_TOKEN` |
| Google Cloud | Service-account keys | `GOOGLE_APPLICATION_CREDENTIALS` (prefer Workload Identity over a JSON key) |
| ONDC | Registry signing keys | `ONDC_SIGNING_PRIVATE_KEY`, `ONDC_WEBHOOK_SECRET` |
| Other providers | Dashboards | `APIFY_TOKEN`, `BRAVE_API_KEY`, `SERP_API_KEY`, `OPENAI_API_KEY`, `POSTHOG_SERVER_KEY`, `MODERATION_API_KEY`, `GROCERY_DATA_API_KEY`, `YTDLP_COOKIES_B64` |

## After rotation

```bash
# Local: values in repo-root .env
node scripts/check-env-layout.mjs

# Production: push every backend secret (never commit them)
pnpm --filter @choply/api exec wrangler secret put GEMINI_API_KEY
# …repeat for each key above; the deploy checklist tracks the full set
```

The deploy workflow pushes only the platform-admin allowlist automatically.
Provider keys, `DATABASE_URL`, `MEDIA_SIGNING_SECRET`, `LINKED_ACCOUNT_KEK`,
Clerk, SCIM and SAML values are manual on purpose.

## Verify no regression

- `node scripts/check-env-layout.mjs` fails if a non-public key returns to the
  mobile file (CI runs it).
- Semgrep `p/secrets` and OSV are run by the audit; a `*.pem` in test fixtures is
  expected and is a throwaway fixture, not a real key.
- Deleting `apps/mobile/.expo` and `apps/mobile/dist` removed local logs and a
  stale bundle that contained old values. Do not recreate them with secrets in
  the environment.
