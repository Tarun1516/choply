// Audit partitioning regression (M6, Enterprise 1–7y retention).
// Static guarantees over the migration SQL + drizzle schema:
//   1. The `workspace_audit_log_partitioned` RANGE parent exists.
//   2. A default partition exists (routes out-of-window rows, never fails).
//   3. Monthly partitions (FOR VALUES FROM/TO) are provisioned by migration
//      0006 and rolled forward by the auditPartitionSweep job.
//   4. The (workspace_id, created_at) index exists for the console query path.
//   5. The prod PITR manual step is documented in the migration file.
//   6. The drizzle `workspaceAuditLog` table still maps to the
//      non-partitioned `workspace_audit_log` (schema compatible).
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const drizzleDir = join(pkgRoot, 'drizzle');
const drizzleSql = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql'))
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'))
  .join('\n');

const m6 = readFileSync(join(drizzleDir, '0006_audit_log_partitions.sql'), 'utf8');

describe('audit partitioning (M6)', () => {
  it('declares the RANGE-partitioned parent on created_at', () => {
    expect(drizzleSql).toMatch(/create table if not exists workspace_audit_log_partitioned[\s\S]*?partition by range\s*\(\s*created_at\s*\)/i);
  });

  it('keeps a default partition so out-of-window rows never fail', () => {
    expect(drizzleSql).toMatch(/workspace_audit_log_default\s+partition of\s+workspace_audit_log_partitioned\s+default/i);
  });

  it('provisions monthly partitions with explicit range bounds', () => {
    expect(m6).toMatch(/partition of\s+workspace_audit_log_partitioned\s+for values from/i);
    expect(m6).toMatch(/date_trunc\('month'/i);
  });

  it('indexes the console query path (workspace_id, created_at)', () => {
    expect(m6).toMatch(/workspace_audit_log_partitioned_ws_created_idx/i);
    expect(m6).toMatch(/\(\s*workspace_id\s*,\s*created_at/i);
  });

  it('documents the prod PITR manual step', () => {
    expect(m6).toMatch(/PITR/i);
    expect(m6).toMatch(/supabase/i);
  });

  it('drizzle schema stays compatible (workspace_audit_log table intact)', () => {
    const src = readFileSync(join(pkgRoot, 'src', 'schema', 'workspaces.ts'), 'utf8');
    expect(src).toMatch(/pgTable\(\s*'workspace_audit_log'/);
    // No drizzle model claims the partitioned table (ops-managed raw SQL).
    expect(src).not.toMatch(/workspace_audit_log_partitioned/);
  });

  it('the rolling sweep job maintains the forward window', () => {
    const job = readFileSync(
      join(pkgRoot, '..', '..', 'apps', 'workers', 'trigger', 'auditPartitionSweep.job.ts'),
      'utf8',
    );
    expect(job).toMatch(/workspace_audit_log_partitioned/);
    expect(job).toMatch(/for values from/i);
  });
});
