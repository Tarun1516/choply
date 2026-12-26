-- 0054 — one day of a repeating meal can be changed on its own.
--
-- calendar_exceptions had read and insert policies only. The second change to
-- the same day (servings, then remove; or two moves) is an UPDATE through the
-- unique (entry_id, occurrence_date) key, which row level security refused.

DROP POLICY IF EXISTS cal_exc_update_member ON calendar_exceptions;
--> statement-breakpoint
CREATE POLICY cal_exc_update_member ON calendar_exceptions FOR UPDATE USING (
  EXISTS (SELECT 1 FROM calendar_entries ce WHERE ce.id = calendar_exceptions.entry_id AND ce.owner_id = app_current_user_id())
) WITH CHECK (
  EXISTS (SELECT 1 FROM calendar_entries ce WHERE ce.id = calendar_exceptions.entry_id AND ce.owner_id = app_current_user_id())
);
--> statement-breakpoint
-- Which day of the series a reminder is for.
ALTER TABLE calendar_reminders ADD COLUMN IF NOT EXISTS occurrence_date date;
