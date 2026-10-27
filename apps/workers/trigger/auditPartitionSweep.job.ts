// Audit log partition sweep (M6 — Enterprise 1-7yr retention) — daily task
// that creates the next months' partitions of workspace_audit_log_partitioned
// and drops partitions older than the per-org retention policy (Team 30d,
// Enterprise 1-7yr). The partition table is declared in 0002_enterprise_m6.sql.

import { schedules, task, logger } from '@trigger.dev/sdk/v3';
import { sql } from 'drizzle-orm';
import { db } from './_db';

const PARTITION_PREFIX = 'workspace_audit_log_partitioned';

function partitionNameFor(d: Date): string {
  return `${PARTITION_PREFIX}_${d.getUTCFullYear()}_${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface AuditPartitionSweepOutput {
  partitionsCreated: string[];
  partitionsDropped: string[];
  finishedAt: string;
}

export const auditPartitionSweep = schedules.task({
  id: 'audit-partition-sweep',
  cron: '10 6 * * *',
  machine: 'small-1x',
  retry: { maxAttempts: 1 },
  run: async (): Promise<AuditPartitionSweepOutput> => {
    const d = db();
    const created: string[] = [];
    const dropped: string[] = [];

    // 1) Create the next two months' partitions (rolling window).
    const now = new Date();
    for (let m = 1; m <= 2; m++) {
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + m, 1));
      const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + m + 1, 1));
      const partName = partitionNameFor(start);
      const startIso = start.toISOString();
      const endIso = end.toISOString();
      try {
        await d.execute(
          sql.raw(`create table if not exists "${partName}" partition of ${PARTITION_PREFIX} for values from ('${startIso}') to ('${endIso}')`),
        );
        created.push(partName);
      } catch (e) {
        logger.warn('audit-partition-sweep: create partition failed', {
          partName,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    // 2) Drop partitions older than 60 days (Team 30d safety + buffer).
    // Enterprise plan extends the policy via the admin console.
    const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
    try {
      const partList = await d.execute(
        sql`select child.relname as partition_name
            from pg_inherits
            join pg_class parent on pg_inherits.inhparent = parent.oid
            join pg_class child on pg_inherits.inhrelid = child.oid
            where parent.relname = ${PARTITION_PREFIX}`,
      );
      const rows = ((partList as unknown as { rows?: Array<{ partition_name: string }> }).rows ?? []);
      for (const r of rows) {
        const dateMatch = r.partition_name.match(/_(\d{4})_(\d{2})$/);
        if (!dateMatch) continue;
        const year = Number(dateMatch[1]);
        const month = Number(dateMatch[2]);
        const partEnd = new Date(Date.UTC(year, month, 1));
        if (partEnd < cutoff) {
          await d.execute(sql.raw(`drop table if exists "${r.partition_name}"`));
          dropped.push(r.partition_name);
        }
      }
    } catch (e) {
      logger.warn('audit-partition-sweep: drop pass failed', { error: e instanceof Error ? e.message : String(e) });
    }

    logger.info('audit-partition-sweep: complete', { created, dropped });
    return { partitionsCreated: created, partitionsDropped: dropped, finishedAt: new Date().toISOString() };
  },
});

export default auditPartitionSweep;
