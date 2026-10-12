-- FR-7.7: Enterprise audit retention policy.
--
-- POST /audit/retention validated the requested window and then returned
-- {ok:true} without persisting it — the comment referenced "workspace
-- settings" storage that did not exist. This column is that storage: the
-- nightly `audit-retention-sweep` job reads it, so a customer's chosen 1–7
-- year window actually governs purging.
--
-- NULL keeps plan defaults (Team = 30 days), so existing rows are unaffected.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS audit_retention_days integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'workspaces_audit_retention_days_check'
  ) THEN
    ALTER TABLE workspaces
      ADD CONSTRAINT workspaces_audit_retention_days_check
      CHECK (audit_retention_days IS NULL OR audit_retention_days IN (365, 730, 1825, 2555));
  END IF;
END$$;

CREATE INDEX IF NOT EXISTS workspaces_audit_retention_idx
  ON workspaces (audit_retention_days)
  WHERE audit_retention_days IS NOT NULL;