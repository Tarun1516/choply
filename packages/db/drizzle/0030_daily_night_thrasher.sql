-- changes.md §5 — one-time partner capture-mode sheet, mirrored to the
-- ACCOUNT (user_settings) so a reinstall on the same account never re-shows
-- the sheet; the on-device flag is only the fast path. last_frame_mode is
-- null when the user has never chosen a mode.
--
-- Trimmed from the raw `db:generate` output: that diff re-emitted columns and
-- tables already created by the hand-written 0025/0027/0029 migrations (their
-- drizzle snapshots predate those changes), which would fail with duplicate
-- column/object errors on any database that already ran them. Only the two
-- genuinely new user_settings columns belong here.
alter table user_settings add column if not exists partner_mode_sheet_seen boolean not null default false;
alter table user_settings add column if not exists last_frame_mode varchar(16);
