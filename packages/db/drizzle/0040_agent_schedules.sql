-- 0040 — scheduled agents (NF16): per-user switchboard for the recurring
-- kitchen agents. One row per user; no row means "defaults", which are the two
-- alerts a cook would not want to miss (digest + expiry) and no price watch.

CREATE TABLE IF NOT EXISTS "agent_schedules" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"weekly_digest" boolean DEFAULT true NOT NULL,
	"expiry_alerts" boolean DEFAULT true NOT NULL,
	"price_watch" boolean DEFAULT false NOT NULL,
	"digest_weekday" integer DEFAULT 0 NOT NULL,
	"last_run_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_schedules" ADD CONSTRAINT "agent_schedules_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "agent_schedules_owner" ON "agent_schedules";--> statement-breakpoint
CREATE POLICY "agent_schedules_owner" ON "agent_schedules"
	USING (user_id = app_current_user_id())
	WITH CHECK (user_id = app_current_user_id());
