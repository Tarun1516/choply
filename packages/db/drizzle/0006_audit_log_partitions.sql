-- M6: monthly partitions for workspace_audit_log_partitioned (Enterprise 1–7y retention).
--
-- The partitioned parent + default partition are declared in
-- 0002_enterprise_m6.sql. This migration rolls the initial window of monthly
-- partitions (previous month .. +13 months) and adds the query index; the
-- rolling window afterwards is maintained by the
-- `audit-partition-sweep` Trigger.dev job (apps/workers/trigger/
-- auditPartitionSweep.job.ts), which creates the next two months and drops
-- partitions past the per-plan retention policy.
--
-- PROD PITR MANUAL STEP (Supabase, required before Enterprise launch):
--   1. In the Supabase dashboard → Database → Backups, enable Point-in-Time
--      Recovery (paid tier). Confirm the recovery window covers the longest
--      workspace retention promise (up to 7 years on Enterprise — this may
--      require scheduled logical dumps to cold storage in addition to PITR,
--      since PITR windows are days/weeks, not years).
--   2. Partitions are regular schema objects: they are included in both
--      physical backups and PITR. DETACH/DROP by the retention sweep is NOT
--      recoverable past the PITR window — export dropped partitions
--      (COPY TO cold storage) before the sweep drops them.
--   3. After restoring to a new project, re-run this file (idempotent) and
--      then sql/hardening.sql so indexes/RLS match production.
--
-- Drizzle compatibility: the app keeps reading/writing the non-partitioned
-- `workspace_audit_log` (Team/Free) via the drizzle `workspaceAuditLog`
-- table; the partitioned table is ops-managed raw SQL, so no schema change
-- is needed here and `drizzle-kit generate` output is untouched.

DO $$
DECLARE
  m timestamptz;
  part text;
  start_iso text;
  end_iso text;
BEGIN
  FOR i IN -1..13 LOOP
    m := date_trunc('month', now() + (i || ' months')::interval);
    part := 'workspace_audit_log_partitioned_' || to_char(m, 'YYYY_MM');
    start_iso := to_char(m, 'YYYY-MM-DD');
    end_iso := to_char(m + interval '1 month', 'YYYY-MM-DD');
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I PARTITION OF workspace_audit_log_partitioned FOR VALUES FROM (%L) TO (%L)',
      part, start_iso, end_iso
    );
  END LOOP;
END $$;

-- Query path for the audit console (workspace scope + time order).
-- Created on the parent so every (present and future) partition inherits it.
CREATE INDEX IF NOT EXISTS workspace_audit_log_partitioned_ws_created_idx
  ON workspace_audit_log_partitioned (workspace_id, created_at DESC);
