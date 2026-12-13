CREATE TYPE "public"."bda_fetch_outcome" AS ENUM('ok', 'not_modified', 'failed', 'skipped');--> statement-breakpoint
CREATE TABLE "source_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"dedupe_key" text NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"author" text,
	"published_at" timestamp with time zone,
	"first_run_id" uuid,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_entries_dedupe_key_hex" CHECK ("source_entries"."dedupe_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "source_entries_url_http" CHECK (length("source_entries"."url") <= 2048 AND "source_entries"."url" ~ '^https?://'),
	CONSTRAINT "source_entries_text_bounded" CHECK (length(btrim("source_entries"."title")) > 0 AND length("source_entries"."title") <= 500 AND ("source_entries"."summary" IS NULL OR length("source_entries"."summary") <= 1000) AND ("source_entries"."author" IS NULL OR length("source_entries"."author") <= 200))
);
--> statement-breakpoint
CREATE TABLE "source_fetch_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"worker" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration_ms" integer NOT NULL,
	"outcome" "bda_fetch_outcome" NOT NULL,
	"error_code" text,
	"http_status" integer,
	"feed_format" text,
	"entries_total" integer DEFAULT 0 NOT NULL,
	"entries_new" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "source_fetch_runs_worker_valid" CHECK ("source_fetch_runs"."worker" ~ '^[A-Za-z0-9._:-]{1,64}$'),
	CONSTRAINT "source_fetch_runs_error_code_valid" CHECK ("source_fetch_runs"."error_code" IS NULL OR "source_fetch_runs"."error_code" ~ '^[a-z_]{1,40}$'),
	CONSTRAINT "source_fetch_runs_counts_valid" CHECK ("source_fetch_runs"."duration_ms" >= 0 AND "source_fetch_runs"."entries_total" >= 0 AND "source_fetch_runs"."entries_new" BETWEEN 0 AND "source_fetch_runs"."entries_total"),
	CONSTRAINT "source_fetch_runs_feed_format_valid" CHECK ("source_fetch_runs"."feed_format" IS NULL OR "source_fetch_runs"."feed_format" IN ('rss2', 'rss1', 'atom'))
);
--> statement-breakpoint
ALTER TABLE "news_sources" ADD COLUMN "next_fetch_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "news_sources" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "news_sources" ADD COLUMN "failure_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "news_sources" ADD COLUMN "last_error_code" text;--> statement-breakpoint
ALTER TABLE "news_sources" ADD COLUMN "etag" text;--> statement-breakpoint
ALTER TABLE "news_sources" ADD COLUMN "last_modified" text;--> statement-breakpoint
ALTER TABLE "news_sources" ADD COLUMN "lease_token" uuid;--> statement-breakpoint
ALTER TABLE "news_sources" ADD COLUMN "lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "source_entries" ADD CONSTRAINT "source_entries_source_id_news_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."news_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_entries" ADD CONSTRAINT "source_entries_first_run_id_source_fetch_runs_id_fk" FOREIGN KEY ("first_run_id") REFERENCES "public"."source_fetch_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_fetch_runs" ADD CONSTRAINT "source_fetch_runs_source_id_news_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."news_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "source_entries_source_dedupe_unique" ON "source_entries" USING btree ("source_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "source_entries_source_published_idx" ON "source_entries" USING btree ("source_id","published_at");--> statement-breakpoint
CREATE INDEX "source_fetch_runs_source_started_idx" ON "source_fetch_runs" USING btree ("source_id","started_at");--> statement-breakpoint
CREATE INDEX "news_sources_due_idx" ON "news_sources" USING btree ("next_fetch_at") WHERE "news_sources"."active" AND "news_sources"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "news_sources" ADD CONSTRAINT "news_sources_failure_count_range" CHECK ("news_sources"."failure_count" BETWEEN 0 AND 1000);--> statement-breakpoint
ALTER TABLE "news_sources" ADD CONSTRAINT "news_sources_last_error_code_valid" CHECK ("news_sources"."last_error_code" IS NULL OR "news_sources"."last_error_code" ~ '^[a-z_]{1,40}$');--> statement-breakpoint
ALTER TABLE "news_sources" ADD CONSTRAINT "news_sources_validators_bounded" CHECK (("news_sources"."etag" IS NULL OR length("news_sources"."etag") <= 512) AND ("news_sources"."last_modified" IS NULL OR length("news_sources"."last_modified") <= 128));