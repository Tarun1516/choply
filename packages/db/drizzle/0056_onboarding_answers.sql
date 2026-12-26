-- What a new cook answers during onboarding (goal, obstacle, how they heard of
-- us). One nullable column on the settings row, so it follows that row's
-- existing row-level security and account deletion.
ALTER TABLE "user_settings" ADD COLUMN IF NOT EXISTS "onboarding_answers" jsonb;
