-- Migration 0001: add workspace_dek_envelopes, eval_history, agent_runs
-- additions for A4 (vault migration), B7.1 (workspace key rotation), C4 (evals).
-- The bulk of the schema is in 0000; this migration is additive.

CREATE TABLE IF NOT EXISTS "workspace_dek_envelopes" (
	"workspace_id" uuid NOT NULL,
	"principal_id" uuid NOT NULL,
	"wrapped_dek" text NOT NULL,
	"algorithm" text DEFAULT 'xchacha20poly1305+curve25519box' NOT NULL,
	"key_epoch" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_dek_envelopes_workspace_id_principal_id_pk" PRIMARY KEY("workspace_id","principal_id")
);
--> statement-breakpoint

-- Audit the actor + reason for a key rotation; append-only.
CREATE TABLE IF NOT EXISTS "workspace_key_rotation_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"from_epoch" integer NOT NULL,
	"to_epoch" integer NOT NULL,
	"rewrapped_count" integer NOT NULL,
	"failed_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Eval history (C4 — runs nightly from Trigger)
CREATE TABLE IF NOT EXISTS "eval_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"suite" text NOT NULL,
	"passed" integer NOT NULL,
	"failed" integer NOT NULL,
	"accuracy" numeric,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Add max_txn_minor hard cap columns + plan_min_tier to autobuy_settings
ALTER TABLE "autobuy_settings"
	ADD COLUMN IF NOT EXISTS "max_txn_minor_hard_cap" integer DEFAULT 1500000 NOT NULL,
	ADD COLUMN IF NOT EXISTS "plan_min_tier" text DEFAULT 'ai_pro_plus' NOT NULL;
--> statement-breakpoint

-- Add trigram index for ingredient search (A5)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "ingredient_names_name_trgm_idx" ON "ingredient_names" USING gin (lower("name") gin_trgm_ops);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "ingredients_canonical_key_idx" ON "ingredients" ("canonical_key");
