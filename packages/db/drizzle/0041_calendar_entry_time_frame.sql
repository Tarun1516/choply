-- 0041 — the time frame a planned meal occupies.
--
-- The calendar used to know only a date and a slot (breakfast/lunch/…), so a
-- cook could say "dinner" but not "dinner at 7:30, out by 8:15". Both columns
-- are minutes from midnight on the entry's date, so the frame is timezone-free
-- (the date decides the day, the client localises the clock). NULL means the
-- slot's default mealtime, which is what every existing row means.

ALTER TABLE "calendar_entries" ADD COLUMN IF NOT EXISTS "start_minute" integer;--> statement-breakpoint
ALTER TABLE "calendar_entries" ADD COLUMN IF NOT EXISTS "end_minute" integer;--> statement-breakpoint
ALTER TABLE "calendar_entries" ADD CONSTRAINT "calendar_entries_time_frame_check"
	CHECK (
		("start_minute" IS NULL OR ("start_minute" >= 0 AND "start_minute" < 1440)) AND
		("end_minute" IS NULL OR ("end_minute" >= 0 AND "end_minute" <= 1440)) AND
		("start_minute" IS NULL OR "end_minute" IS NULL OR "end_minute" > "start_minute")
	);
