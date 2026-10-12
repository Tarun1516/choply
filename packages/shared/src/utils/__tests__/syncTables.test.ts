// Offline-first sync guard (T008) — regression suite for docs/05 §19.
//
// Invariants:
//   1. The critical key/money/commerce tables are classified server-only.
//   2. Server-only and device-synced sets are disjoint.
//   3. The PowerSync layer (apps/mobile/lib/powersync.ts) never references a
//      server-only table — neither in bucket_definitions queries nor in the
//      device schema — so a future edit cannot leak keys/billing to SQLite.
//   4. Every device-schema table is a declared OFFLINE_SYNCED_TABLES member,
//      and every FROM clause in the buckets resolves to one too.
//
// The powersync module is read as text on purpose: packages/shared must not
// import apps/* (docs/07 import boundaries).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SERVER_ONLY_TABLES, OFFLINE_SYNCED_TABLES } from '../../constants/syncTables';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');
const powersyncSrc = readFileSync(join(repoRoot, 'apps', 'mobile', 'lib', 'powersync.ts'), 'utf8');

describe('sync table classification', () => {
  it('keys, money, commerce credentials, and pipeline internals are server-only', () => {
    for (const critical of [
      'user_public_keys',
      'user_key_backups',
      'recipe_key_envelopes',
      'usage_counters',
      'billing_events',
      'subscriptions',
      'linked_accounts',
      'import_jobs',
      'workspace_audit_log',
    ]) {
      expect(SERVER_ONLY_TABLES).toContain(critical);
    }
  });

  it('server-only and offline-synced sets are disjoint', () => {
    const overlap = SERVER_ONLY_TABLES.filter((t) => (OFFLINE_SYNCED_TABLES as readonly string[]).includes(t));
    expect(overlap).toEqual([]);
  });
});

describe('PowerSync layer never touches server-only tables', () => {
  const src = powersyncSrc.replace(/--.*$/gm, ''); // strip SQL comments first

  it('no bucket query references a server-only table', () => {
    for (const t of SERVER_ONLY_TABLES) {
      expect(src.includes(`'${t}'`)).toBe(false);
      expect(new RegExp(`\\b${t}\\b`, 'i').test(src)).toBe(false);
    }
  });

  it('device-schema tables are all declared offline-synced', () => {
    const schemaTables = [...powersyncSrc.matchAll(/\{ name: '([a-z_]+)', columns:/g)].map((m) => m[1]!);
    expect(schemaTables.length).toBeGreaterThanOrEqual(OFFLINE_SYNCED_TABLES.length - 1);
    const unknown = schemaTables.filter((t) => !(OFFLINE_SYNCED_TABLES as readonly string[]).includes(t));
    expect(unknown).toEqual([]);
  });

  it('every FROM target in the bucket definitions is offline-synced', () => {
    // Match FROM only inside quoted SELECT literals — not prose comments.
    const selects = [...src.matchAll(/'(SELECT[^']*)'/gi)].map((m) => m[1]!);
    expect(selects.length).toBeGreaterThan(0);
    const froms = selects.flatMap((q) => [...q.matchAll(/FROM\s+([a-z_]+)/gi)].map((f) => f[1]!.toLowerCase()));
    expect(froms.length).toBeGreaterThan(0);
    const notSynced = [...new Set(froms)].filter((t) => !(OFFLINE_SYNCED_TABLES as readonly string[]).includes(t));
    expect(notSynced).toEqual([]);
  });

  it('buckets cover both personal and workspace contexts (user_data + workspace_data)', () => {
    expect(powersyncSrc).toContain("name: 'user_data'");
    expect(powersyncSrc).toContain("name: 'workspace_data'");
  });
});
