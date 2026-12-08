# Choply — Cooking Partner

Choply is an AI-native recipe tracker branded as a **Cooking Partner**: save any recipe from any social media app, discover recipes with a food-only AI, and cook with a live voice + camera AI assistant — backed by agentic shopping, pantry inventory, meal calendar, workspaces for homes/hotels/restaurants, and community channels.

## Repository layout

```
apps/
  api/        Hono API on Cloudflare Workers (auth: Clerk, DB: PostgreSQL/Drizzle)
  mobile/     iOS + Android + web app (React Native + Expo)
  workers/    Background jobs (Trigger.dev + BullMQ)
packages/
  db/         Drizzle schema + client (PostgreSQL)
  ai/         AI plumbing (Gemini, embeddings, agents)
  shared/     DTOs, schemas, constants, utils
  config/     Theme/token config
docs/         Product + engineering handbook
scripts/       Local stack, checks, CI helpers
```

## Running locally

Requires Node ≥ 20 and pnpm. Install once:

```bash
corepack enable pnpm
pnpm install
```

Backend (embedded Postgres + API on `http://localhost:8790`):

```bash
cp .env.example .env        # set CLERK_ISSUER; leave DATABASE_URL empty for embedded PG
pnpm tsx scripts/local-stack.ts
```

Values go after the `=`; comments belong on their own line. `DATABASE_URL=` with
an inline `# explanation` reads as a 275-character string starting with `#` to
any parser that doesn't strip comments, and the API then 500s on every route
including `/v1/health`.

No Cloudflare account, `wrangler` login or R2 bucket is needed for local
development. The stack runs the API as a plain Node process and provides
local stand-ins for everything production gets from Cloudflare:

| Production | Local stand-in |
|---|---|
| Workers runtime | Node `http` server (`scripts/local-stack.ts`) |
| `RATE_LIMIT_KV`, `IDEMPOTENCY_KV` | in-process map (`scripts/local-kv.ts`) |
| `MEDIA_BUCKET` (R2) | `.local-stack/media/` on disk (`scripts/local-media.ts`) |
| R2 public bucket / CDN | `http://localhost:8790/media/<key>` |

Avatars, heirloom photos, voice notes and receipts therefore upload and load
during local development. `pnpm --filter @choply/api dev` runs the same stack;
`wrangler dev` is only for verifying the Worker runtime itself.

Frontend (web, or `npm run android` for an emulator):

```bash
cd apps/mobile
cp .env.example .env        # paste EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY
npx expo start --clear      # press w for web
```

`apps/mobile/.env` is its own small file and holds **only** `EXPO_PUBLIC_*`
values. Do not copy the root `.env` into `apps/mobile/`: Expo ignores every
non-`EXPO_PUBLIC_` variable, so a copied file shows the "publishable key is
missing" notice while leaking every backend secret into the JavaScript bundle.

Workers (optional):

```bash
cd apps/workers && npm run dev
```

See `scripts/local-stack.ts` and `.env.example` for full configuration details.
