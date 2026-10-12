# Auth provider is Clerk, not Supabase Auth (ADR-0012)

The handbook (`06-API-Specification.md` §1.2, `04-Architecture.md` §3 diagram, `07-File-Structure.md`, `08-User-Flows.md`, `12-Development-Roadmap.md` M0) names **Supabase Auth** as the identity provider. The implemented system uses **Clerk** (`@clerk/clerk-js` on web, `@clerk/expo` on mobile; RS256 JWTs verified against Clerk JWKS in `apps/api/src/middleware/auth.ts`). This ADR records that change; the handbook lines were annotated to point here rather than silently rewritten, so the original rationale stays auditable.

## Why Clerk

1. **Phone-first India wedge.** PRD §3.6 needs passwordless phone OTP + email code + Google/Apple in one flow with a polished RN SDK; Clerk ships all four with session management (multi-device, revoke lists) that would otherwise be hand-built on Supabase's GoTrue.
2. **Enterprise SAML/SCIM surface.** Team/Enterprise plans (PRD §9) need admin-visible SSO. Clerk's SAML + SCIM APIs and Bapi-backed user admin are closer to the docs/12 M6 requirements than GoTrue's SAML-only path.
3. **JIT provisioning without touching Supabase auth schemas.** `profiles.clerk_id` is a 1:1 mapping column; RLS still keys off `app_current_user_id()` (ADR-0013), so swapping IdP never changes Postgres roles or `auth.uid()` coupling.
4. **Impersonation + test rails.** Clerk test instances give CI deterministic JWTs (HS256 test secrets, dev-only middleware flag) — used by `apps/api` contract tests — without seeding a real Supabase `auth.users` row per test user.

## Consequences

- API Bearer tokens are Clerk access tokens (`sub` = Clerk user id); middleware resolves/creates `profiles` by `clerk_id`, then binds the internal UUID as `app.user_id` per request (docs/06 §1.2 invariant unchanged: **users never send raw provider ids downstream**).
- `POST /auth/refresh` (docs/06 §2.1) is a Clerk client-SDK operation; the API does not proxy refresh — the docs note in §1.2 was corrected accordingly.
- SAML for Enterprise routes through Clerk SAML apps; the SCIM directory endpoint (`apps/api/src/routes/scim.ts`) already provisions `user_id` from the directory's externalId.
- The **Postgres is Neon** (pooled `DATABASE_URL`, `.env.example` line 2), not Supabase-hosted. Media lives on Cloudflare **R2** (`MEDIA_BUCKET`, `R2_*`) + transient `SUPABASE_URL`/`SUPABASE_ANON_KEY` for client-side uploads; the docs/04 "Supabase Pro" box now reads "Neon Postgres + Supabase (storage/realtime where used)". Only **GoTrue** is replaced by Clerk.

## Rejected alternatives

- **Supabase Auth as-is** — no admin/impersonation rails, weaker RN phone-OTP SDK; would push M0 work into custom session code.
- **Auth0** — per-MAU cost at India-first scale; phone OTP priced worse than Clerk; no Expo-native parity for the dev-client flow.
- **Hand-rolled OTP + JWT** — direct hit to docs/10 §4 (session security) review surface; rejected for non-crypto reasons (ops burden).
