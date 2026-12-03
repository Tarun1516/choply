import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = (name: string) => readFileSync(resolve(__dirname, '../drizzle', name), 'utf8');

describe('rerunnable local-stack migrations', () => {
  it('0033 tolerates columns that were already added', () => {
    const sql = migration('0033_stormy_marrow.sql');
    const additions = sql.match(/ALTER TABLE "[^"]+" ADD COLUMN [^;]+;/g) ?? [];
    expect(additions.length).toBeGreaterThan(0);
    for (const statement of additions) expect(statement).toContain('ADD COLUMN IF NOT EXISTS');
  });

  it('0034 replaces each update policy instead of failing on duplicates', () => {
    const sql = migration('0034_rls_update_policies.sql');
    const policies = [...sql.matchAll(/create policy (\w+) on (\w+) for update/gi)];
    expect(policies.length).toBeGreaterThan(0);
    for (const [, name, table] of policies) {
      expect(sql).toContain(`drop policy if exists ${name} on ${table};`);
    }
  });

  it('RLS files replace policies that 0034 already created', () => {
    const migrationSql = migration('0034_rls_update_policies.sql');
    const migrated = new Set([...migrationSql.matchAll(/create policy (\w+) on (\w+) for update/gi)].map(([, name, table]) => `${name}:${table}`));
    const rlsDir = resolve(__dirname, '../rls');
    for (const file of readdirSync(rlsDir).filter((f) => f.endsWith('.sql'))) {
      const sql = readFileSync(resolve(rlsDir, file), 'utf8');
      for (const [, name, table] of sql.matchAll(/create policy (\w+) on (\w+) for update/gi)) {
        if (!migrated.has(`${name}:${table}`)) continue;
        expect(sql, `${file} duplicates ${name} on ${table} without a drop`).toContain(`drop policy if exists ${name} on ${table};`);
      }
    }
  });

  // The local stack used to keep a hand-written list of migrations. 0035 was
  // added to the journal but not the list, so the local DB lacked the
  // `recipes.search_tsv` column the search route queries (42703 at runtime).
  // The runner now reads the directory; this pins that the two stay in sync.
  it('the local-stack runner applies every migration on disk', () => {
    const stack = readFileSync(resolve(__dirname, '../../../scripts/local-stack.ts'), 'utf8');
    const runsDir = /readdirSync\(resolve\(ROOT, 'packages\/db\/drizzle'\)\)/.test(stack);
    if (runsDir) {
      // Directory-driven: every file on disk is applied, so assert 0035 exists.
      const files = readdirSync(resolve(__dirname, '../drizzle')).filter((f) => f.endsWith('.sql'));
      expect(files.some((f) => f.startsWith('0035_'))).toBe(true);
      return;
    }
    // Hand-maintained list: every on-disk migration must appear in it.
    const listed = new Set([...stack.matchAll(/'packages\/db\/drizzle\/([^']+\.sql)'/g)].map((m) => m[1]));
    const onDisk = readdirSync(resolve(__dirname, '../drizzle')).filter((f) => f.endsWith('.sql'));
    const missing = onDisk.filter((f) => f !== '0007_neon_rls_session_var.sql' && !listed.has(f));
    expect(missing).toEqual([]);
  });
});
