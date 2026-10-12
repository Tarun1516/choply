# Documentation reconciliation and open implementation gaps

This is an evidence ledger, not a declaration of completion. Earlier versions claimed that all deviations were approved and no gaps remained; those claims were unsupported.

## Observed structure

- Auth middleware uses Clerk RS256/JWKS verification; `CLERK_TEST_HS_SECRET` provides a separate test path. Mobile uses `@clerk/expo` through `apps/mobile/lib/session.tsx`.
- The schema contains 70 table definitions. Table/policy counts do not prove authorization or functional completeness.
- There are 36 locale JSON files and 1,074 leaf keys in the English master. English fallback backfill establishes key parity, not complete translations or language-quality verification.
- The documented `VAULT_PREVIEW_REQUIRED` HTTP status is 400; shared constants and the handbook-sync check must agree.

## Verified local setup

`pnpm exec tsx scripts/local-stack.ts` applied its listed migrations and hardening/RLS files, seeded 735 ingredients and 11,760 ingredient-name rows, and served `/v1/health` with HTTP 200. The local fixture uses PostgreSQL 18.4 with vector columns substituted for compatibility; it does not verify production PostgreSQL 16/pgvector behavior or vendor services.

The seed originally failed to parse because `Huile d'olive` was single-quoted without escaping. That syntax error is fixed. The Node HTTP adapter also passed the entire pooled Buffer backing allocation rather than the body bytes; it now copies only the payload bytes.

## Open authorization gap

Against the migrated local database, `app_user` has neither superuser nor BYPASSRLS privileges. The profile INSERT used by JIT provisioning fails with PostgreSQL SQLSTATE **42501**, `new row violates row-level security policy for table "profiles"`. Inspection showed SELECT and UPDATE policies but no INSERT policy.

A rolled-back experiment confirmed that `WITH CHECK (id = app_current_user_id())` allows a bound self ID while rejecting an unrelated ID. This is not yet a complete provisioning fix: verified external-identity lookup occurs before internal-ID binding, and pooled session-variable scoping also needs review. Do not use a superuser API connection or a broad INSERT policy merely to make the test green.

## Open vault gap

The bulk migration endpoint sends an unwrapped DEK to task infrastructure. This conflicts with client-only encryption in `docs/10-Security-RBAC-E2E.md` §2.8. `adr/0014-vault-migration-bulk-reseal.md` records the unresolved gap, not an approved exception.

## Verification limits

The authenticated local-stack journey has not passed. A healthy process and empty cross-user list do not establish successful authorized access or isolation of populated records. Browser/device end-to-end completion, native SDK/provider behavior, deployment workflows, real certificate pins, and the final feature percentages remain subject to verification. No 100% completion claim is made.
