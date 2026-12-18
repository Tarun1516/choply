// RLS regression suite (T007, docs/10-Security-RBAC-E2E §3.3) — CI hard gate.
//
// Static analysis of packages/db/rls/*.sql against the Drizzle schema:
//   1. EVERY table ships with `enable row level security` (docs/00: "RLS enabled
//      from table #1"). A new Drizzle table without an RLS statement fails CI.
//   2. Every table has ≥1 policy, or sits in the explicit deny-all allowlist
//      (money/moderation tables the service role owns exclusively).
//   3. Personal data is owner-scoped; workspace data is membership-gated.
//   4. Member-cannot-write: workspace_members mutations require 'members.manage'
//      or self-action; the audit log is append-only via revoke (no client
//      insert/update/delete policy exists at all).
//   5. The public share-link function excludes revoked/expired links and never
//     accepts a raw token (hash-only).
//
// The full pgTAP penetration suite (user A cannot read user B's rows against a
// live Postgres) runs in M5 infra; these invariants guard every PR until then.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

// ── Schema inventory: every pgTable('name') across src/schema/*.ts ──
const schemaDir = join(pkgRoot, 'src', 'schema');
const allTables = new Set<string>();
for (const f of readdirSync(schemaDir).filter((f) => f.endsWith('.ts'))) {
  const src = readFileSync(join(schemaDir, f), 'utf8');
  for (const m of src.matchAll(/pgTable\(\s*'([a-z_]+)'/g)) allTables.add(m[1]!);
}

// ── RLS SQL inventory (hardening.sql also carries RLS for gap-closure tables) ──
const RLS_FILES = ['personal.sql', 'workspaces.sql', 'public.sql', 'service.sql'] as const;
const sql: Record<string, string> = {};
for (const f of RLS_FILES) sql[f] = readFileSync(join(pkgRoot, 'rls', f), 'utf8');
sql['hardening.sql'] = readFileSync(join(pkgRoot, 'sql', 'hardening.sql'), 'utf8');
const allSql = Object.values(sql).join('\n');

const rlsEnabled = new Set<string>();
for (const m of allSql.matchAll(/alter\s+table\s+([a-z_]+)\s+enable\s+row\s+level\s+security/gi)) {
  rlsEnabled.add(m[1]!.toLowerCase());
}

/** Parse `create policy <name> on <table> ...` chunks (body included). */
function policiesIn(source: string): Array<{ name: string; table: string; chunk: string }> {
  return source
    .split(/create\s+policy\s+/i)
    .slice(1)
    .map((chunk) => {
      const m = chunk.match(/^([a-z_0-9]+)\s+on\s+([a-z_]+)/i);
      return m ? { name: m[1]!, table: m[2]!.toLowerCase(), chunk } : null;
    })
    .filter((p): p is { name: string; table: string; chunk: string } => p !== null);
}

const allPolicies = policiesIn(allSql);
const policiesFor = (table: string): typeof allPolicies => allPolicies.filter((p) => p.table === table);

/** Tables that are deny-all by design — service role only, zero policies. */
/**
 * Tables that are deny-all by design — service role only, zero client policies.
 *
 * `subscriptions`, `usage_counters` and `billing_events` are deliberately NOT
 * listed: they were deny-all by mistake, which broke every purchase and made
 * every fresh account look instantly exhausted (see the header comment in
 * rls/service.sql). They now carry narrow own-row / webhook-only policies that
 * service.sql documents and this file asserts separately.
 *
 * `reports` is here because its sole write path is the SECURITY DEFINER
 * function public.submit_report() (migration 0018) rather than a policy.
 */
// addon_purchases moved to owner-scoped policies in 0021; it used to be
// deny-all, which silently broke POST /billing/addons and GET /billing/invoices.
//
// `billing_events` is deny-all by design (rls/service.sql): the webhook ledger
// holds full provider payloads, is written by the SECURITY DEFINER webhook
// function or the service role, and has no client-facing policy. It must stay
// in sync with DENY_ALL in scripts/check-rls-coverage.ts, which already lists
// it; this test previously did not, so it flagged the table as "naked".
const DENY_ALL_TABLES = ['eval_history', 'reports', 'billing_events'];

describe('RLS coverage (every table, no exceptions)', () => {
  it('found schema tables to test (sanity)', () => {
    expect(allTables.size).toBeGreaterThanOrEqual(50);
    expect(rlsEnabled.size).toBeGreaterThanOrEqual(50);
  });

  it('every Drizzle table enables row level security', () => {
    const missing = [...allTables].filter((t) => !rlsEnabled.has(t));
    expect(missing).toEqual([]); // add the alter-table line to rls/*.sql
  });

  it('no RLS statement targets a table that does not exist in the schema', () => {
    const ghosts = [...rlsEnabled].filter((t) => !allTables.has(t));
    expect(ghosts).toEqual([]);
  });

  it('every non-deny-all table carries at least one policy', () => {
    const naked = [...allTables]
      .filter((t) => !DENY_ALL_TABLES.includes(t))
      .filter((t) => policiesFor(t).length === 0);
    expect(naked).toEqual([]);
  });

  it('deny-all tables have zero client policies (service-role only)', () => {
    for (const t of DENY_ALL_TABLES) expect(policiesFor(t)).toEqual([]);
  });

  it('policy names are unique across all files (apply would fail otherwise)', () => {
    const names = allPolicies.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // The policy layer is applied AFTER the migrations, so a definition here
  // wins over the migration's. can_view_channel must keep the paid-channel gate
  // or a lapsed subscriber reads a paid channel's ciphertext and sealed keys.
  it('can_view_channel keeps the paid-channel gate in every definition', () => {
    const defs = [...allSql.matchAll(/create or replace function can_view_channel[\s\S]*?\$\$;/g)].map((m) => m[0]);
    expect(defs.length).toBeGreaterThan(0);
    for (const def of defs) {
      expect(def).toContain('c.paid');
      expect(def).toContain('channel_subscriptions');
      expect(def).toContain("status in ('active', 'trialing')");
    }
  });
});

describe('personal scope is owner-scoped (self = app_current_user_id())', () => {
  // Core personal-context tables per docs/05 §6 — each must gate reads on the
  // owner or on explicit workspace membership, never world-readable.
  const PERSONAL_TABLES = ['recipes', 'pantry_items', 'calendar_entries', 'memories', 'ai_chats'];

  for (const t of PERSONAL_TABLES) {
    it(`${t} select policy checks owner_id = auth.uid() or workspace membership`, () => {
      const selects = policiesFor(t).filter((p) => /\bfor\s+select\b/i.test(p.chunk));
      expect(selects.length).toBeGreaterThan(0);
      const scoped = selects.some(
        (p) => p.chunk.includes('owner_id = app_current_user_id()') || p.chunk.includes('workspace_members'),
      );
      expect(scoped).toBe(true);
    });
  }

  it('recipes writes require ownership or a workspace write permission', () => {
    const writes = policiesFor('recipes').filter((p) => /\bfor\s+(insert|update|delete)\b/i.test(p.chunk));
    expect(writes.length).toBeGreaterThanOrEqual(3);
    for (const w of writes) {
      const ok =
        w.chunk.includes('owner_id = app_current_user_id()') ||
        (w.chunk.includes('workspace_roles') && w.chunk.includes('recipes.write'));
      expect(ok).toBe(true);
    }
  });
});

describe('member-cannot-write (FR-7 acceptance, RLS layer)', () => {
  const WS_TABLES = [
    'workspaces',
    'workspace_members',
    'workspace_roles',
    'workspace_invites',
    'workspace_join_requests',
    'workspace_audit_log',
  ];

  it('all workspace tables have policies in workspaces.sql', () => {
    for (const t of WS_TABLES) {
      const wsPolicies = policiesIn(sql['workspaces.sql'] ?? '');
      expect(wsPolicies.some((p) => p.table === t)).toBe(true);
    }
  });

  it("managing members requires the 'members.manage' permission (or self-action)", () => {
    for (const action of ['update', 'delete']) {
      const pol = policiesFor('workspace_members').filter((p) =>
        new RegExp(`\\bfor\\s+${action}\\b`, 'i').test(p.chunk),
      );
      expect(pol.length).toBeGreaterThan(0);
      for (const p of pol) {
        expect(p.chunk.includes("'members.manage'") || p.chunk.includes('user_id = app_current_user_id()')).toBe(true);
      }
    }
  });

  it('invites require members.invite; join approvals require members.approve', () => {
    expect(policiesFor('workspace_invites').some((p) => p.chunk.includes("'members.invite'"))).toBe(true);
    expect(
      policiesFor('workspace_join_requests').some((p) => p.chunk.includes("'members.approve'")),
    ).toBe(true);
  });

  it('audit log is append-only: readable with audit.read, insertable, never mutated', () => {
    // Asserted as an invariant rather than a fixed policy list: the log gained
    // an INSERT policy (without it FR-7.7's audit trail silently recorded
    // nothing, because the write is wrapped in a try/catch that only logs) and
    // the point of the rule is that UPDATE/DELETE stay impossible.
    const audit = policiesFor('workspace_audit_log');
    const cmds = audit.map((p) => p.chunk.match(/for\s+(select|insert|update|delete)/i)?.[1]?.toLowerCase());
    expect(cmds).toContain('select');
    expect(cmds).toContain('insert');
    expect(cmds).not.toContain('update');
    expect(cmds).not.toContain('delete');
    expect(audit.find((p) => p.chunk.includes('for\tselect') || /for\s+select/i.test(p.chunk))?.chunk)
      .toContain("'audit.read'");
    expect(sql['workspaces.sql']).toMatch(/revoke\s+update,\s*delete\s+on\s+workspace_audit_log\s+from\s+authenticated/i);
  });

  it('recipe children are writable by their owner (save is not a silent no-op)', () => {
    // Under FORCE RLS a write with no matching policy affects zero rows and
    // raises nothing: POST /recipes returned 201 while every ingredient, step
    // and version was dropped. The policies live in rls/personal.sql (not only
    // in the numbered 0011 migration), so they are re-applied on every boot.
    for (const table of ['recipe_ingredients', 'recipe_steps', 'recipe_versions']) {
      const cmds = policiesFor(table)
        .map((p) => p.chunk.match(/for\s+(select|insert|update|delete)/i)?.[1]?.toLowerCase())
        .filter(Boolean);
      expect(cmds, `${table} write policies`).toEqual(expect.arrayContaining(['insert', 'update', 'delete']));
    }
  });

  it('SQL permission strings match the API middleware vocabulary exactly', () => {
    // Read the middleware source as text — packages/db must not import apps/*.
    const mwSrc = readFileSync(
      join(pkgRoot, '..', '..', 'apps', 'api', 'src', 'middleware', 'workspaceRole.ts'),
      'utf8',
    );
    const declared = [...mwSrc.matchAll(/'([a-z]+\.[a-z]+)'/g)].map((m) => m[1]!);
    const matches = sql['workspaces.sql']?.match(/'[a-z]+\.[a-z]+'/g) ?? [];
    const usedInSql = [...new Set(matches.map((s) => s.slice(1, -1)))];
    expect(usedInSql.length).toBeGreaterThan(0);
    for (const perm of usedInSql) {
      expect(declared).toContain(perm); // no SQL-only permission that routes can't grant
    }
  });
});

describe('public share-link path (FR-6.1)', () => {
  const pub = sql['public.sql'];

  it('lookup is hash-only (raw token never reaches the server)', () => {
    expect(pub).toMatch(/token_hash\s+bytea/);
    expect(pub).toMatch(/sl\.token_hash\s*=\s*get_shared_recipe\.token_hash/);
  });

  it('security definer + revoked/expired links answer with link state', () => {
    // 0030/0031 upgrade: the definer exposes link STATE so the route answers
    // revoked/expired with their specific errors instead of a bare 404.
    // Serving content for those states is the API boundary's job, asserted here
    // via the state CASE the route switches on.
    expect(pub).toMatch(/security\s+definer/i);
    expect(pub).toMatch(/when sl\.revoked_at is not null then 'revoked'/);
    expect(pub).toMatch(/when sl\.expires_at is not null and sl\.expires_at <= now\(\) then 'expired'/);
  });

  it('vault bodies are never exposed through the public projection', () => {
    // 0030/0031 upgrade: even non-vault bodies are rebuilt as an aggregated
    // projection (ingredients/steps from child tables) — raw recipes.body is
    // never returned for any link, vault or not.
    expect(pub).toMatch(/case when r\.vault_encrypted then null else\s*jsonb_build_object/);
    expect(pub).not.toMatch(/else r\.body end/);
  });
});

describe('service.sql posture', () => {
  it('plans catalog is world-readable reference data', () => {
    const pol = policiesFor('plans');
    expect(pol.some((p) => /using\s*\(\s*true\s*\)/.test(p.chunk))).toBe(true);
  });

  it('reports queue is deny-all: the only write path is submit_report()', () => {
    // FR-12.4. `reports` carries no client policy at all — a caller cannot
    // select the moderation queue, and cannot insert either. The single write
    // path is the SECURITY DEFINER function from migration 0018, which takes
    // reporter_id from app_current_user_id() and never from caller input.
    expect(policiesFor('reports')).toEqual([]);
    expect(sql['service.sql']).toMatch(/alter\s+table\s+reports\s+enable\s+row\s+level\s+security/i);

    const migration = readFileSync(join(pkgRoot, 'drizzle', '0018_submit_report.sql'), 'utf8');
    expect(migration).toMatch(/create\s+or\s+replace\s+function\s+public\.submit_report/i);
    expect(migration).toMatch(/security\s+definer/i);
    expect(migration).toMatch(/revoke\s+all\s+on\s+function\s+public\.submit_report[\s\S]*from\s+public/i);
    // reporter_id is derived, never a parameter — a client cannot file as
    // another user. This is the guarantee the removed policy used to provide.
    expect(migration).not.toMatch(/p_reporter_id/i);
    expect(migration).toMatch(/reporter_id[\s\S]{0,120}\bactor\b/i);
    // Fail closed for unauthenticated callers (public routes run with a NULL
    // identity, which would otherwise satisfy a NULL comparison).
    expect(migration).toMatch(/app_current_user_id\(\)[\s\S]*?is\s+null/i);
    // The queue stays unreadable: no SELECT policy, and the function returns
    // only the new row id.
    expect(migration).toMatch(/returns\s+uuid/i);
  });
});

describe('Neon cutover (no auth.uid() — Neon is stock Postgres)', () => {
  it('rls/*.sql + hardening.sql contain zero auth.uid() references', () => {
    expect(allSql).not.toMatch(/auth\.uid\(\)/);
  });

  it('policies bind identity via app_current_user_id()', () => {
    expect(allSql).toMatch(/app_current_user_id\(\)/);
  });

  it('0007 migration defines app_current_user_id() fail-closed (NULL when unset)', () => {
    const mig = readFileSync(join(pkgRoot, 'drizzle', '0007_neon_rls_session_var.sql'), 'utf8');
    expect(mig).toMatch(/create or replace function app_current_user_id\(\)/i);
    expect(mig).toMatch(/current_setting\('app\.user_id', true\)/);
    expect(mig).toMatch(/return null/i);
  });

  it('0008 migration maps Clerk sub → internal uuid (idempotent, unique)', () => {
    const mig = readFileSync(join(pkgRoot, 'drizzle', '0008_profiles_clerk_id.sql'), 'utf8');
    expect(mig).toMatch(/add column if not exists clerk_id/i);
    expect(mig).toMatch(/unique index/i);
    const schema = readFileSync(join(schemaDir, 'users.ts'), 'utf8');
    expect(schema).toMatch(/clerkId:\s*text\('clerk_id'\)\.unique\(\)/);
  });
});
