#!/usr/bin/env tsx
// RLS-coverage gate (docs/10-Security-RBAC-E2E.md §8.2, docs/04 §5).
//
// Required by the handbook but was never wired into CI, so a table could ship
// without row-level security and nothing would fail. The enforcement lives in
// packages/db/__tests__/rls.test.ts; this is the standalone, fail-fast version
// CI runs before the (slow) test suite.
//
// Policy:
//   1. Every pgTable in packages/db/src/schema/*.ts must have
//      `enable row level security` somewhere across rls/*.sql + sql/hardening.sql
//   2. Every RLS statement must target a table that actually exists
//   3. Every non-deny-all table must have at least one policy
//   4. Deny-all tables (service-role only) must have zero policies
//   5. `force row level security` must be applied by the RLS migration, so the
//      table-owning role cannot bypass the policies
//
// Exit code 1 on any violation.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'db');
const schemaDir = join(pkgRoot, 'src', 'schema');

// ── Collect declared tables ────────────────────────────────────────────────
const tables = new Set<string>();
for (const f of readdirSync(schemaDir).filter((x) => x.endsWith('.ts'))) {
  const src = readFileSync(join(schemaDir, f), 'utf8');
  for (const m of src.matchAll(/pgTable\(\s*'([a-z0-9_]+)'/g)) tables.add(m[1]!);
}

// ── Collect RLS SQL (rls/ + hardening.sql) ─────────────────────────────────
const rlsDir = join(pkgRoot, 'rls');
const rlsFiles = readdirSync(rlsDir).filter((x) => x.endsWith('.sql'));
const sqlByFile: Record<string, string> = {};
for (const f of rlsFiles) sqlByFile[f] = readFileSync(join(rlsDir, f), 'utf8');
const hardeningPath = join(pkgRoot, 'sql', 'hardening.sql');
if (readdirSync(join(pkgRoot, 'sql')).includes('hardening.sql')) {
  sqlByFile['hardening.sql'] = readFileSync(hardeningPath, 'utf8');
}
const allSql = Object.values(sqlByFile).join('\n');

// ── 1/3/4: which tables enable RLS, and do they have policies ──────────────
const rlsEnabled = new Set<string>();
for (const m of allSql.matchAll(/alter\s+table\s+(?:public\.)?"?([a-z0-9_]+)"?\s+enable\s+row\s+level\s+security/gi)) {
  rlsEnabled.add(m[1]!.toLowerCase());
}
const policies = new Map<string, number>();
for (const m of allSql.matchAll(/create\s+policy\s+"?([a-z0-9_]+)"?\s+on\s+(?:public\.)?"?([a-z0-9_]+)"?/gi)) {
  const t = m[2]!.toLowerCase();
  policies.set(t, (policies.get(t) ?? 0) + 1);
}

// Service-role-only tables: no client may read them, so zero policies is correct.
// addon_purchases gained owner-scoped policies in 0021 (it was deny-all,
// which broke add-on purchases and made every invoice list read as empty).
// billing_events: full provider payloads; no client-facing policy. The webhook
// ledger and the invoice route reach it only through SECURITY DEFINER functions
// in rls/service.sql (ledger_record_billing_event / billing_event_owned_by_caller).
const DENY_ALL = new Set(['eval_history', 'reports', 'billing_events']);

const errors: string[] = [];

for (const t of [...tables].sort()) {
  if (!rlsEnabled.has(t)) errors.push(`RLS NOT ENABLED: ${t}`);
  const hasPolicies = (policies.get(t) ?? 0) > 0;
  if (DENY_ALL.has(t)) {
    if (hasPolicies) errors.push(`deny-all table has policies: ${t} (${policies.get(t)})`);
  } else if (!hasPolicies) {
    errors.push(`NO POLICY: ${t} (RLS enabled but nothing can read/write)`);
  }
}

// ── 2: no policy may target a non-existent table ───────────────────────────
for (const t of rlsEnabled) {
  if (!tables.has(t)) errors.push(`RLS statement targets unknown table: ${t}`);
}

// ── 5: FORCE ROW LEVEL SECURITY must exist ─────────────────────────────────
// `enable` is a no-op for the table OWNER. The API connects as the owning role,
// so without `force` every policy is bypassed and the "RLS is the final
// enforcement layer" guarantee silently fails.
const hasForceMigration = readdirSync(join(pkgRoot, 'drizzle')).some((f) => {
  const src = readFileSync(join(pkgRoot, 'drizzle', f), 'utf8');
  return /force\s+row\s+level\s+security/i.test(src);
});
if (!hasForceMigration) {
  errors.push(
    'FORCE ROW LEVEL SECURITY missing: no migration applies it, so the table-owning role bypasses every policy.',
  );
}

// ── Report ─────────────────────────────────────────────────────────────────
console.log(`tables declared : ${tables.size}`);
console.log(`RLS enabled     : ${rlsEnabled.size}`);
console.log(`with policies   : ${policies.size}`);
console.log(`deny-all        : ${[...DENY_ALL].filter((t) => tables.has(t)).join(', ') || '(none)'}`);
console.log(`force-RLS mig   : ${hasForceMigration ? 'yes' : 'NO'}`);

if (errors.length > 0) {
  console.error(`\nRLS-COVERAGE FAILED (${errors.length}):`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}
console.log('\nRLS-COVERAGE OK — every table has RLS enabled and a policy (or is an explicit deny-all).');