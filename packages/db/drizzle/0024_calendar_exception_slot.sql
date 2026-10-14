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
--
-- It also OWNS the table's definition. `calendar_exceptions` used to be created
-- in the next migration (0025, which carries the former sql/hardening.sql
-- body), but this one runs first and needs to ALTER it — so on a fresh database
-- the ALTER failed with "relation calendar_exceptions does not exist", 0025 then
-- created the table without `moved_to_slot`, and the column silently did not
-- exist at all. Creating it here makes 0024 self-contained and 0025's later
-- `create table if not exists` a no-op.
--
-- The index, RLS grants and policies for this table stay in 0025, where they
-- already are; they only need the table to exist by the time they run.

CREATE TABLE IF NOT EXISTS calendar_exceptions (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null,
  occurrence_date date not null,
  kind varchar(10) not null,
  moved_to_date date,
  moved_to_slot varchar(10),
  servings_override numeric,
  unique (entry_id, occurrence_date)
);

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
