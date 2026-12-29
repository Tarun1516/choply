-- Agent routines and the approve-first cards they produce. Row level security
-- is switched on here (deny all) and the owner policies live in
-- rls/personal.sql with the other personal tables.
CREATE TABLE IF NOT EXISTS "automation_routines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "profiles"("id") ON DELETE CASCADE,
  "workspace_id" uuid,
  "kind" varchar(30) NOT NULL,
  "enabled" boolean DEFAULT false NOT NULL,
  "weekday" integer,
  "hour" integer NOT NULL,
  "utc_offset_minutes" integer DEFAULT 0 NOT NULL,
  -- NULL follows the routine's own default.
  "auto_apply" boolean,
  "last_run_date" date,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "automation_routines_user_kind" UNIQUE ("user_id", "kind")
);
CREATE TABLE IF NOT EXISTS "automation_cards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "profiles"("id") ON DELETE CASCADE,
  "workspace_id" uuid,
  "kind" varchar(30) NOT NULL,
  "status" varchar(12) DEFAULT 'pending' NOT NULL,
  "title" text NOT NULL,
  "summary" text NOT NULL,
  "lines" jsonb NOT NULL,
  "actions" jsonb NOT NULL,
  "message" text,
  "undo" jsonb,
  "options" jsonb,
  -- 'user' or 'auto': who applied or dismissed it.
  "decided_by" varchar(8),
  -- What was written and whether it was read back.
  "outcome" jsonb,
  "dedupe_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "decided_at" timestamp with time zone,
  CONSTRAINT "automation_cards_user_dedupe" UNIQUE ("user_id", "dedupe_key")
);
CREATE INDEX IF NOT EXISTS "automation_cards_user_status" ON "automation_cards" ("user_id", "status", "created_at" DESC);
ALTER TABLE "automation_routines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "automation_cards" ENABLE ROW LEVEL SECURITY;
