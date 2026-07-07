CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "ingestion_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ingestion_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"cutoff_date" date,
	"page_token" text,
	"params" jsonb,
	"studies_fetched" integer DEFAULT 0,
	"studies_upserted" integer DEFAULT 0,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "studies" (
	"nct_id" text PRIMARY KEY NOT NULL,
	"raw" jsonb NOT NULL,
	"brief_title" text,
	"official_title" text,
	"overall_status" text,
	"phase" text[],
	"conditions" text[],
	"study_type" text,
	"enrollment" integer,
	"start_date" date,
	"completion_date" date,
	"last_update_posted" date NOT NULL,
	"ingested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "studies_last_update_posted_idx" ON "studies" USING btree ("last_update_posted");--> statement-breakpoint
CREATE INDEX "studies_conditions_idx" ON "studies" USING gin ("conditions");