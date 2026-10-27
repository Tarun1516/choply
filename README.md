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

Backend (embedded Postgres + API on `http://localhost:8787`):

```bash
cp .env.example .env        # set CLERK_ISSUER; leave DATABASE_URL empty for embedded PG
pnpm tsx scripts/local-stack.ts
```

Frontend (web, or `npm run android` for an emulator):

```bash
cd apps/mobile
npx expo start              # press w for web
```

Workers (optional):

```bash
cd apps/workers && npm run dev
```

See `scripts/local-stack.ts` and `.env.example` for full configuration details.
