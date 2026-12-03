> **Local development only.** This repository has no custom domain and
> no separate auth/database vendor. Deploying with the current `wrangler.toml` produces a
> `*.workers.dev` URL; add a route only after you own and route a domain.

# Production deploy checklist — security-critical steps

CI (`.github/workflows/api-deploy.yml`) enforces items 1–2. Items 3–6 are
manual and must be evidenced before the first customer-facing deploy.

1. **Database URL** — `DATABASE_URL` environment secret set. The workflow now
   runs `drizzle-kit migrate` **and** `pnpm --filter @choply/db db:rls`. The RLS
   script is idempotent (drops/recreates each policy) and exits non-zero if an
   expected client table has no policy; intentionally deny-all service tables and
   audit-log partitions are logged, not treated as failures.
2. **Platform admin** — `PLATFORM_ADMIN_USER_IDS` and/or
   `PLATFORM_ADMIN_EMAILS` environment secret set. Prefer user IDs (the internal
   profile UUID returned by `GET /v1/me`, not the Clerk subject); an email only
   grants access when Clerk marks it verified (`email_verified: true`). The workflow pushes them to
   the Worker before deploying and fails if both are empty. `/v1/admin` is
   fail-closed without them.
3. **SCIM** — disabled unless intended. If enabling, set `SCIM_ENABLED=true`,
   `SCIM_WORKSPACE_ID=<uuid>`, and a random `SCIM_TOKEN` (`openssl rand -base64
   48`) via `wrangler secret put`. The token can only manage that one workspace;
   it cannot create or delete workspaces.
4. **Secrets** — rotate any credential that has appeared in a local `.env`,
   Expo log, or CI artifact. Only `EXPO_PUBLIC_*` values may reach the mobile
   bundle. Set `MEDIA_SIGNING_SECRET`, `LINKED_ACCOUNT_KEK`, `SSO_SECRET`,
   `SAML_IDP_CERT`, and provider keys in Cloudflare secrets.
5. **TLS** — certificate pinning is **not implemented**. The app trusts the OS
   trust store. Do not claim pinning in marketing/security docs until a native
   build wires a trust manager and pins are measured from the live certificate.
6. **Post-deploy verification** — run the smoke script, then verify:
   `GET /v1/health` 200; authenticated `GET /v1/recipes` 200; anonymous
   `GET /v1/recipes` 401; `GET /v1/admin/stats` 403 for a non-admin;
   `GET /v1/scim/v2/Users` 502/503 when SCIM is disabled.

- `apps/api/wrangler.toml` still has `placeholder-rate-limit` and
  `placeholder-idempotency` KV namespace ids. Create two KV namespaces
  (`wrangler kv namespace create ...`) and replace both before deploying; the
  rate/idempotency paths are required for real traffic.

## Release artifact signing

- A local `./gradlew assembleRelease` uses Expo's generated **debug** keystore
  (`CN=Android Debug`). The resulting APK is for testing only. Do not upload it
  to Play. Build the store artifact with EAS or a release keystore and verify:
  `apksigner verify --print-certs app-release.apk` shows your release DN.
- CI builds `assembleDebug` for Maestro so it cannot be mistaken for a shippable
  release.
- `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` must be set before a native build can
  sign in; the repo currently leaves it empty.
