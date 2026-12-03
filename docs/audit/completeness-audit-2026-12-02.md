# Choply — Completeness Audit (2026-12-02)

**Scope:** `requirements/plain_requirements.md` (12 features) + `docs/01-PRD.md` (75 FRs) vs the entire codebase.
**Method:** each FR scored 1.0 / 0.5 / 0.25 / 0.0 (implemented / partial / impaired / absent) from a line-by-line read; F1, F2, F3, F5, F8 and the delivery gates re-checked by an independent adversarial pass that refuted several auditor claims in both directions. **Every figure is re-derived from source — the repo's own `IMPLEMENTATION_STATUS_REPORT.md`, `VERIFICATION_REPORT.md`, `VALIDATION-TODOS` and `specs/choply-gaps/*` were deliberately ignored.** Runtime correctness is not claimed (no credentials, device, or production DB).

## Headline

| Metric | Value |
|---|---|
| **Code written** | **50.5 %** — 37.85 of 75 FR-points |
| **Deployable today** | **≈ 35 %** — written × 69 % delivery-gate mean |
| Fully met FRs (1.0) | 3 — FR-6.1, FR-6.5, FR-10 (none of F3/F4's core) |
| P0 blockers | 5 verified, feature-stopping |

## Feature scores

| Feature | FRs | Score | % | Headline shortfall |
|---|---|---|---|---|
| F1 Social import / voice notes | 8 | 3.75 | 47 % | Share target dead (Android action double-prefixed); voice screen loses transcript |
| F2 AI discovery | 6 | 3.25 | 54 % | "Tools" are pre-fetch heuristics; accepted proposal saves an empty recipe; refusal renders as a parse error |
| F3 Cooking Partner | 13 | 6.45 | 50 % | Session opens at `/undefined`; live voice worker never launched |
| F4 Agent hub | 9 | 4.00 | 44 % | Voice transcript dropped; auto-buy never charges; over-cap paywall absent |
| F5 Calendar | 5 | 2.25 | 45 % | Recurring meals dropped; reminders fire at wrong time |
| F6 Sharing / vault | 5 | 3.00 | 60 % | Cook-together blocked by RLS; per-collection DEK doesn't exist |
| F7 Workspaces / RBAC | 7 | 3.25 | 46 % | Join-request 403s for non-members; workspace create fails under RLS |
| F8 Pantry | 6 | 3.40 | 57 % | Workspace write-role unenforced; voice/receipt contract-broken |
| F9 Multilingual | 4 | 2.75 | 69 % | UI + ingredients localize; AI ignores chosen language |
| F10 Serving / scaling | 3 | 1.00 | 33 % | Prediction written but never shown; UI ignores unit-aware scaling |
| F11 Memory | 4 | 2.50 | 63 % | pgvector branch reads wrong result shape → zero recall; delete 204 breaks client |
| F12 Community | 5 | 2.25 | 45 % | Creators 404 (wrong path); adds file empty recipe |
| **Total** | **75** | **37.85** | **50.5 %** | |

## Delivery gates

| Area | % | Finding |
|---|---|---|
| DB migrations / fresh deploy | 58 % | 4 historical blockers fixed, but `rls/*.sql` (293 policies) is applied by no migration or deploy step; 16 tables lose RLS on a pure migrate |
| Analytics & telemetry | 78 % | All KPI events emitted — but PostHog keys are empty, so zero data transmits |
| Security & crypto | 72 % | Real RS256 auth + 293 RLS policies; SCIM bypasses RLS; cert pinning inert |
| CI / CD / E2E | 48 % | API tests mostly mocked; zero mobile render tests; E2E not runnable; journal-integrity gate would fail |
| Offline / sync | 45 % | PowerSync is a stub; only pantry edits queue offline |
| i18n & localization | 88 % | 36 locales at 1,452-key parity; ingredient names wired; AI ignores locale |
| Pricing & entitlements | 94 % | Plans, add-ons, caps match PRD; a few caps unenforced |
| **Gate mean** | **69 %** | |

## P0 blockers (verified)

1. **Cooking Partner opens at `/partner/session/undefined`** — `setup.tsx:62` reads `session.id`; API returns `{ sessionId }` (`partner.ts:231`). Every in-session call 404s.
2. **The live voice worker is never started** — `agentWorker.ts` (mic/camera → Gemini Live bridge) has no launcher in any script, CI job or deploy config (`workers/package.json:9`). Speech-to-speech, barge-in, live subtitles never run.
3. **Android share target can never fire** — generated manifest contains `android.intent.action.android.intent.action.SEND` (double-prefixed). `AndroidManifest.xml:45`.
4. **Workspace creation fails under enforced RLS** — creator's member row insert needs `members.invite`, which is false until the row exists. `workspaces.ts:65` vs `rls/workspaces.sql:38`.
5. **Join-request 403s for non-members** — `POST /workspaces/:id/join-requests` gated on membership. `workspaces.ts:438`.

## P1 defects (verified)

- Recipe edits erase every step photo (`recipes.ts:487-495`).
- Import quota charged before duplicate check (`imports.ts:113` before `:134`).
- CI migration-integrity gate stale (35 hardcoded vs 36 journaled).
- Auto-buy never verifies a linked account; `defaultPaymentMethodId` hardcoded null.
- Consume-after-cook bypasses the Pro gate on calendar/partner paths.
- Vault seals but `vaultRead.ts` is imported by no screen → sealed recipes render `[encrypted]`.
- Timers fire but nothing resumes AI guidance.
- SCIM mounts outside RLS binding with one global secret — cross-tenant reads (`index.ts:88`).
- Community creators call `/channels/creators`, server serves `/creators` → 404.
- pgvector recall discards its result (`memory.ts:127` reads `.rows` on a postgres-js array).

## Genuinely finished

- Gemini Live video-in is real native in-band video.
- Substitution replanning is the strongest subsystem (ratio, technique, DAG, timers, server-enforced).
- Memory store is real pgvector + HNSW with the spec's 0.55/0.25/0.15/0.05 blend.
- RLS on 86 tables + penetration suite; pricing matches to the rupee; 36 locales at parity.
- Mobile has zero mock arrays and zero TODO/"coming soon" strings — every screen calls the real API.

## Prior-report reconciliation

- `IMPLEMENTATION_STATUS_REPORT.md` (claimed 92.3 % written / ~60 % deployable) is stale by 25+ commits and overstates both. Corrected: **50.5 % written / ~35 % deployable**.
- Several defects it listed are **genuinely fixed**: collections route order, admin JWT-claim bypass, discovery SSRF, `/me` vault flag.
- Several claims in F1/F2/F8 audits were **refuted** on verification (idempotency UUID helper exists; pantry quantity shape is consistent) — the independent pass corrected them.
