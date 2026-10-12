-- 0024_calendar_exception_slot.sql
--
-- A recurring series is a single `calendar_entries` row plus `calendar_exceptions`
-- keyed by (entry_id, occurrence_date). Those exceptions could only express a new
-- DATE (`moved_to_date`), never a new SLOT, so "drag this one occurrence from
-- dinner to lunch" was inexpressible for any recurring meal: the API spec
-- (docs/06 §2.8) requires PATCH /calendar/entries/:id/move to accept
-- { date, slot } with scope this|following|all, and a slot change is the most
-- common drag.
--
-- This adds the missing column rather than fudging it into moved_to_date, so a
-- slot-only move records nothing misleading.

ALTER TABLE calendar_exceptions
  ADD COLUMN IF NOT EXISTS moved_to_slot varchar(10);

-- The value must be one of the four bookable slots when present. A CHECK with an
-- explicit NULL branch: `IN` alone would reject NULL and silently break the
-- existing skipped/modified rows, which leave the column NULL.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'calendar_exceptions_moved_to_slot_check'
  ) THEN
    ALTER TABLE calendar_exceptions
      ADD CONSTRAINT calendar_exceptions_moved_to_slot_check
      CHECK (moved_to_slot IS NULL OR moved_to_slot IN ('breakfast', 'lunch', 'dinner', 'snack'));
  END IF;
END $$;

COMMENT ON COLUMN calendar_exceptions.moved_to_slot IS
  'Target slot for a single-occurrence move. NULL unless kind = ''moved''.';
