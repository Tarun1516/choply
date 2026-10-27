-- changes.md §8 — record where a recipe title came from so re-imports never
-- overwrite a user edit. 'video' = source video's title, 'generated' = model
-- guess, 'user' = manual edit.
alter table recipes add column if not exists title_source varchar(12) not null default 'generated';

-- changes.md §3 — capture cadence for cooking-partner sessions:
-- 'continuous' | 'ondemand' | 'phase_auto'. Frame pixels are never persisted.
alter table partner_sessions add column if not exists frame_mode varchar(16) not null default 'phase_auto';

-- changes.md §6 — quota-burn accounting: minutes_consumed stores quota units
-- (real minutes × this mode's burn rate) while cost_usd stores actual spend.
alter table partner_sessions add column if not exists quota_burn_rate numeric;
