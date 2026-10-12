# RLS identity is the `app.user_id` session variable, not `auth.uid()` (ADR-0013)

docs/05 §0 and docs/10 §4 show policies written against `auth.uid()` — the Supabase-GoTrue idiom. The database runs on **Neon** (stock Postgres 16 + pgvector), where no `auth` schema and no PostgREST JWT-claim GUC exist, so those policies would fail at first execution (see `packages/db/drizzle/0007_neon_rls_session_var.sql` header). The implemented mechanism is a dedicated session variable:

1. **Helper:** `app_current_user_id() returns uuid` reads `current_setting('app.user_id', true)`, cast to uuid, and returns **NULL on any anomaly** (unset, empty, non-UUID, exception). Every owner/member policy in `packages/db/rls/*.sql` compares against this helper, e.g. `using (id = app_current_user_id())`.
2. **Binding:** the API opens a transaction-scoped `SELECT set_config('app.user_id', <profiles.id uuid>, false)` per request after Clerk JWT verification (`apps/api/src/db.ts bindRlsUser`). Because Clerk `sub`s (`user_…`) are not UUIDs, the bound value is the internal `profiles.id` resolved through `profiles.clerk_id` (ADR-0012) — a raw provider id can never reach RLS.
3. **Fail-closed default:** unset → NULL → `col = NULL` is never true → zero rows for every policy. The service role (workers, webhooks, migrations) connects via `DATABASE_URL` and never sets the variable; its access is granted by explicit `service.sql` policies, not by RLS bypass.
4. **Penetration tests** (`packages/db/__tests__/rls.penetration.test.ts`) assert this: queries without the bound GUC must see zero protected rows.

## Consequences

- The `auth.uid()` snippets in docs/10 §4 are kept as **illustrative intent** but every executable policy file uses the helper; a grep for `auth.uid()` in `packages/db/rls/` returns zero hits by design.
- Any future Postgres-hosting change (Supabase back, RDS, etc.) only needs to keep supplying `app.user_id` — policies don't move.
- Tooling that connects as the app role MUST bind the variable or it sees nothing (this is the intended "no accidental anonymous read" behavior).

## Rejected alternatives

- **PostgREST-style JWT claims + `auth.uid()` shim** — would require running Supabase's `auth` schema on Neon or shipping a custom `auth` shim for one function; extra surface, no gain.
- **Binding the raw Clerk `sub`** — not a UUID, and it would let an identity-format change leak into RLS; rejected by ADR-0012's internal-id boundary.
