# Choply — security audit

**Date:** 3 December 2026 (round 4)
**Scope:** full monorepo — API, mobile, workers, DB/RLS, configuration, CI, and
dependencies. This is a **local-development** review: there is no production
domain, no staging deployment, and no third-party auth/database vendor other
than Clerk + Neon.
**Method:** Cloudflare [`security-audit-skill`](https://github.com/cloudflare/security-audit-skill)
taxonomy and trust-boundary review, source tracing, OSV-Scanner, Semgrep
OWASP/secrets, Nuclei against a local stack, and static inspection of the built
APK. No production exploit was attempted.

## Score: **9.0 / 10** (was 8.6)

There is no known critical or high-severity vulnerability in the repository
code or in the current dependency graph. I will not call this 10/10, because a
security review cannot promise zero future vulnerabilities, and the items in
“Residual risk” are real. What changed since round 3:

- **All 23 high OSV advisories are fixed** (0 high, 13 moderate, 9 low remain;
  the moderate/low remaining are development/build tooling — see below).
- **The legacy provider is gone.** The legacy refresh route, service-role references,
  workers’ realtime client, mobile env entries, and the `auth.uid()` migration
  policy were removed. Database access is Neon; auth is Clerk.
- **Configuration is local-only.** No custom domain is configured; the Worker
  template uses `workers_dev = true`, and `.env` / `.dev.vars` templates contain
  no legacy provider or production host.
- The test suite still passes end to end: **1,279 unit/contract tests** plus
  **19/19 browser steps**.

| Area | Weight | Score | Why |
|---|---:|---:|---|
| Authentication & authorization | 15% | 9.5 | Clerk JWT verification, fail-closed admin allowlist, SCIM/SSO/auth limits, no dev bypass |
| Tenant / data isolation | 20% | 9.5 | FORCE RLS, live cross-tenant tests, SCIM workspace binding |
| Input, SSRF, XML, uploads | 15% | 9.0 | XML parser patched, Zod 4, upload/size caps; DNS-rebinding gap remains |
| Secrets & cryptography | 15% | 8.5 | Backend keys out of the mobile bundle, AES-GCM tag length fixed; rotation still outstanding |
| Supply chain | 15% | 9.5 | 0 critical, **0 high**; 13 moderate and 9 low, all in dev/build tooling |
| Deploy & operations | 10% | 8.0 | Local-only by design; no staging DAST or live monitoring |
| Client / mobile | 10% | 8.5 | APK contains no backend secrets; pinning prepared but disabled; no device run |

Weighted result: **9.0/10**. The remaining one point is not a single code bug;
it is the combination of unrotated provider keys, the rate/SAML concurrency
gaps, the missing device/iOS checks, and the absence of a deployed environment
to test.

## What was fixed in this round

### 1. All high dependency advisories removed

`pnpm.overrides` now pins safe versions for every package that OSV reported as
high. The full list and the reason are in
[`docs/qa/DEPENDENCY-OVERRIDES.md`](DEPENDENCY-OVERRIDES.md). Verified with
OSV-Scanner against the final `pnpm-lock.yaml`:

| Severity | Before | After |
|---|---:|---:|
| Critical | 0 | 0 |
| High | **23** | **0** |
| Moderate | 23 | 13 |
| Low | 9 | 9 |

The fixes are version-scoped where a blanket override would break older
consumers (notably `brace-expansion`). `pnpm install --frozen-lockfile` passes,
and the full unit/contract suite passes with the new graph.

### 2. Legacy provider removed; Neon is the only database

- Deleted the legacy `POST /v1/auth/refresh` route and its test. Clerk owns
  refresh; there is no passthrough to another auth provider.
- Removed the legacy provider URL, anon key, JWT secret and service-role value
  from the API `Env`, root `.env`, `.env.example`, mobile env, and templates; the
  generic service-role setting was removed as well.
- Rewrote the workers’ fan-out and account-purge jobs to remove the legacy
  realtime/admin-user integration. Workspace change state is delivered by the
  authorised polling endpoints.
- Replaced the remaining `auth.uid()` policies in migration `0004` with
  `app_current_user_id()`, and made the helper idempotently available before
  those policies. Neon has no `auth.uid()`; the DB tests now cover that path.
- Rewrote the PITR/verify-restore notes for Neon. No legacy provider appears
  in application source, SQL migrations, or configuration.

### 3. Configuration is explicit and local-only

- `apps/mobile/.env.example` contains only `EXPO_PUBLIC_*` keys.
- `apps/api/.dev.vars.example` is the complete backend secret template.
- `apps/api/wrangler.example.toml` is the Worker template: `workers_dev = true`,
  no custom route, placeholders for KV/R2, and no legacy provider binding.
- `.env.example` uses local defaults (`http://localhost:8790/v1`,
  `http://localhost:8081`) and contains no legacy provider keys.
- `docs/CONFIG-FILES.md` is the file-by-file inventory.
- `scripts/check-env-layout.mjs` fails CI if a backend key reappears in
  `apps/mobile/.env`.

### 4. Previously verified fixes still hold

- XML parser: `@xmldom/xmldom 0.9.12` + patched `xml-crypto 6.4.0`; SAML
  fixture tests pass.
- Zod 4.6.7 with explicit `z.record` key schemas.
- SAML assertion replay rejected through `IDEMPOTENCY_KV` for 900 s.
- API headers: CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`,
  `Permissions-Policy`, COEP, CORP, COOP. Nuclei missing-header scan: **0**.
- AES-256-GCM declares `authTagLength: 16`; Semgrep OWASP: **0**.
- Android config plugin rejects cleartext and can enforce SPKI pins; it is
  disabled because there is no API domain yet.
- APK static scan found no backend secret names and no backend host. The APK is
  debug-signed, so it is a local test artifact, not a publishable build.

## Verification evidence

```text
API              639/639 (54 files)
Mobile            86/86  (19 files)
Shared           187/187
AI                76/76
Workers          227/227
DB/RLS            64/64
Total          1,279/1,279
Browser E2E      19/19
Typechecks       API, mobile, workers, shared, AI, DB clean
pnpm install --frozen-lockfile  pass
OSV              0 critical, 0 high, 13 moderate, 9 low
Semgrep OWASP    0 findings
Semgrep secrets  1 expected fixture key
Nuclei headers   0 missing
```

The counts above are from the final local run after the dependency override and
Legacy-provider removal. The 13 moderate and 9 low advisories are listed in
`DEPENDENCY-OVERRIDES.md`; they are reachable only from development/build
tooling (Expo CLI, Metro, ESLint, Vite/Vitest), not from the API runtime.
The rebuilt release APK is 215,084,991 bytes and contains zero legacy-provider names, `DATABASE_URL`, `CLERK_SECRET_KEY`,
`GEMINI_API_KEY`, `LIVEKIT_API_SECRET`, `DEEPGRAM_API_KEY` or old API-host strings.

## Residual risk

| ID | Severity | Issue | Evidence / next step |
|---|---|---|---|
| O-01 | High | Provider keys were exposed in the old `apps/mobile/.env` and may persist in old Expo logs, bundles, or backups. They were **moved, not rotated**. | `docs/SECRET-ROTATION.md`. Rotate each key in its provider dashboard; delete old Expo logs (the current local `.expo` log directory was removed). |
| O-02 | Medium | The exact per-plan rate-limit counters use KV read-modify-write. The native `RATE_LIMITER` provides an atomic 1200/min ceiling, but a burst can still overshoot a lower plan cap between reads. | Move exact counters to a Durable Object, or accept the atomic ceiling as the enforced limit. |
| O-03 | Medium | SAML replay protection is a KV check, not an atomic compare-and-set; there is no `InResponseTo` correlation to the stored AuthnRequest, and SLO does not revoke the Clerk session. | `routes/saml.ts`, `services/saml.ts`. Use a Durable Object/nonce store, store request IDs, and decide the SLO/session contract. |
| O-04 | Medium | The SSRF guard rejects literal private IPs and revalidates redirects, but does not pin the DNS answer. A public hostname resolving to `169.254.169.254` can pass the pre-flight unless Worker egress blocks it. | `apps/api/src/lib/ssrf.ts`. Use a DNS-pinning fetch or an egress allowlist. |
| O-05 | Medium | Android pinning is disabled (no domain/certificate), iOS pinning is not implemented, and no physical device/emulator run was possible (`/dev/kvm` absent, `adb devices` empty). | `docs/CERT_PINS.md`. Enable after a domain exists; run Maestro on a KVM host. |
| O-06 | Medium | No staging DAST or authenticated external test; the only DAST is a local Nuclei baseline. | Run ZAP/Nuclei against a staging deployment with test accounts before release. |
| O-07 | Low | 13 moderate and 9 low OSV advisories remain in dev/build tooling. They are not in the API bundle, but a compromised developer machine or build cache is still a path. | Keep dev dependencies updated; re-run OSV in CI. See `DEPENDENCY-OVERRIDES.md`. |
| O-08 | Low | The built release APK is signed with the generated Android debug key. | Never publish it. Use EAS/a release keystore; CI builds a debug APK for Maestro. |
| O-09 | Low | `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` is empty in `apps/mobile/.env`, so native sign-in cannot work until the user sets it. | `docs/ENVIRONMENT.md`; add `pk_test_…` or `pk_live_…`. |
| O-10 | Low | Root `.env` may still hold a real Neon URL; local stack ignores it unless `LOCAL_STACK_USE_EXTERNAL_DB=1`. | `scripts/local-stack.ts`; keep development on the embedded DB or a Neon dev branch. |
| O-11 | Low | Offline cache purge after process death is unit-tested only. | `apps/mobile/lib/session.tsx`; device test. |

## Verified controls that held

- Every non-public API route requires a Clerk JWT (RS256, issuer/JWKS, no HS256
  or dev-bypass path). The admin allowlist additionally requires a verified
  email.
- Workspace membership is checked in route code and enforced by FORCE RLS;
  live tests cover cross-workspace reads/writes.
- RLS helpers are `SECURITY DEFINER` on a `BYPASSRLS` role; the recurrence test
  reproduces the failure mode when ownership is wrong.
- Uploads use signed URLs and size caps; user-controlled paths do not reach the
  API.
- Secrets are not shipped in the mobile bundle; the guard fails CI if a backend
  key returns to the mobile env file.
- The local API sends a strict header set and the browser E2E exercises the
  real UI against the real API.

## Honest conclusion

**9.0/10** is the defensible score for local development at this commit. The
requested “10/10 with no flaws” is not something an audit can certify: security
is a moving target, and the remaining items above are concrete, not cosmetic.
The code no longer has a known critical/high vulnerability; the largest
remaining risk is operational (rotate the exposed keys) and the absence of a
deployed environment to test.
