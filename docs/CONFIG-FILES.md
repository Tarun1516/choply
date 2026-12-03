# Configuration files — what exists and what to copy

The project is **local-development first**. No custom domain, managed-BaaS project,
or Cloudflare deployment is required to run it. Data lives in **Neon
Postgres** (or the embedded local Postgres); auth is **Clerk**.

## The two files you asked for

| Template | Copy to | Purpose |
|---|---|---|
| `apps/mobile/.env.example` | `apps/mobile/.env` | Expo app config — **only** `EXPO_PUBLIC_*` values |
| `apps/api/wrangler.example.toml` | `apps/api/wrangler.toml` | Cloudflare Worker config — no custom route, `workers_dev = true` |

There is also a backend secrets template:

| Template | Copy to | Purpose |
|---|---|---|
| `apps/api/.dev.vars.example` | `apps/api/.dev.vars` | Secrets for `wrangler dev` (backend only) |
| `.env.example` | `.env` | Secrets and URLs for `scripts/local-stack.ts` / Drizzle (backend only) |

```bash
# Local development, from the repository root:
cp .env.example .env
cp apps/mobile/.env.example apps/mobile/.env
cp apps/api/.dev.vars.example apps/api/.dev.vars

# Only if you want a customised Worker config:
cp apps/api/wrangler.example.toml apps/api/wrangler.toml
```

All four destination files are gitignored. Never commit them.

## Which file holds which values

| Value | File |
|---|---|
| `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` | `apps/mobile/.env` |
| `EXPO_PUBLIC_API_BASE_URL` | `apps/mobile/.env` (local: `http://localhost:8790/v1`) |
| `EXPO_PUBLIC_SENTRY_DSN`, PostHog, RevenueCat public keys | `apps/mobile/.env` |
| `EXPO_PUBLIC_DEV_TOKEN` | `apps/mobile/.env` — **local automated tests only** |
| `DATABASE_URL` (Neon pooled string) | repo `.env`; `apps/api/.dev.vars` for `wrangler dev` |
| `CLERK_SECRET_KEY` | repo `.env` / `.dev.vars`; **never** mobile |
| `CLERK_ISSUER`, `CLERK_JWKS_URL` | repo `.env` / `.dev.vars` / `wrangler.toml [vars]` |
| `GEMINI_API_KEY`, LiveKit, Deepgram, Sarvam, ElevenLabs, OpenAI | repo `.env` / `.dev.vars` |
| Razorpay, RevenueCat server keys, Resend | repo `.env` / `.dev.vars` |
| `MEDIA_SIGNING_SECRET`, `LINKED_ACCOUNT_KEK` | repo `.env` / `.dev.vars` |
| R2 credentials, KV namespace ids | `.dev.vars` for local; `wrangler secret put` for a real deploy |
| `PLATFORM_ADMIN_USER_IDS` / `PLATFORM_ADMIN_EMAILS` | repo `.env` / `.dev.vars` |
| SCIM and SAML settings | repo `.env` / `.dev.vars` |

**Rule:** anything prefixed `EXPO_PUBLIC_` is compiled into the app and is
public. Everything else is a backend secret and belongs in one of the backend
files.

## Database

- **Local default:** embedded Postgres started by `scripts/local-stack.ts` — no
  `DATABASE_URL` needed.
- **Neon:** put the pooled connection string in `.env` and set
  `LOCAL_STACK_USE_EXTERNAL_DB=1` only when you intentionally want the local
  stack to use it.
- There are no legacy provider URL, anon-key, JWT-secret or service-role settings anywhere in the configuration.

## Worker config

`apps/api/wrangler.toml` contains:

- `workers_dev = true` and **no custom route**;
- placeholder KV namespace ids until you create real ones;
- an optional R2 bucket binding for production uploads;
- public `CLERK_ISSUER` / `CLERK_JWKS_URL` values;
- `R2_PUBLIC_BASE = ""` for local development.

The template `apps/api/wrangler.example.toml` uses `<PLACEHOLDERS>` and explains
which values are secrets. A `wrangler deploy` without a domain gives a
`*.workers.dev` URL, which is enough for development.

## Minimum local start

```bash
# 1. Install
pnpm install --frozen-lockfile

# 2. Configure (at minimum, Clerk's publishable key for native sign-in)
cp .env.example .env
cp apps/mobile/.env.example apps/mobile/.env
# edit apps/mobile/.env → EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...

# 3. Start API + database + Expo web
node node_modules/tsx/dist/cli.mjs scripts/local-stack.ts
```

The local stack prints the API and Expo URLs. The API defaults to
`http://localhost:8790/v1`; Expo web to `http://localhost:8081`.
