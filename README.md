# Choply — AI-native recipe tracker, branded as a Cooking Partner

Monorepo: `apps/*` (api, mobile) + `packages/*` (db, shared, config).
Engineering handbook lives in `docs/` (00-README through 12-Development-Roadmap).

## Stack

- **API** — Hono on Cloudflare Workers (`apps/api`), HS256 JWT auth, KV rate
  limiting/idempotency, RFC 9457 error envelope; middleware chain order is
  contract-critical (docs/06-API-Specification.md §5.1).
- **DB** — PostgreSQL 16 on Supabase with RLS; Drizzle ORM (`packages/db`),
  schema + migrations + `sql/` (RLS policies, seeds).
- **Shared** — `@choply/shared` (error codes, plans, units, cursors) and
  `@choply/config` (design tokens + Tailwind preset).
- **Mobile** — Expo SDK 57 (App Router, New Architecture) in `apps/mobile`,
  PowerSync offline-first, LiveKit + Gemini Live partner sessions.

## Requirements

- Node >= 20, pnpm 9.12 (`corepack enable` if needed)

## Quickstart

```sh
pnpm install
pnpm typecheck   # all 5 packages
pnpm test        # shared (23) + api (15) unit/contract tests
```

Run the API locally:

```sh
cp .env.example .env
pnpm --filter @choply/api dev        # wrangler dev (respects wrangler.toml)
```

Run the app:

```sh
pnpm --filter @choply/mobile start   # Expo dev client
```

## Workspace layout

| Package            | Purpose                                                   |
| ------------------ | --------------------------------------------------------- |
| `apps/api`         | Public HTTP API — 14 route domains, 8 middleware layers   |
| `apps/mobile`      | Expo SDK 57 app — 47 routes, lib layer (api/supabase/...) |
| `packages/db`      | Drizzle schema, RLS SQL, seeds                            |
| `packages/shared`  | Error codes, plans, unit conversion, cursor pagination    |
| `packages/config`  | Design tokens + Tailwind preset                           |

## Guards for agents

- Middleware order in `apps/api/src/index.ts` must not be reordered (§5.1).
- RLS is the authz boundary — the Worker uses the user's JWT (RLS passthrough),
  never `SERVICE_ROLE_KEY` (see `apps/api/src/db.ts`).
- Drizzle 0.36: awaited queries — `.run()` does not exist.
- Mobile screens are placeholders until feature work per docs/08.