CREATE TYPE "public"."bda_source_kind" AS ENUM('rss', 'api');--> statement-breakpoint
CREATE TABLE "news_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" "bda_source_kind" NOT NULL,
	"base_url" text NOT NULL,
	"api_key_ref" text,
	"active" boolean DEFAULT false NOT NULL,
	"fetch_interval_minutes" integer DEFAULT 360 NOT NULL,
	"usage_terms" text NOT NULL,
	"last_success_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "news_sources_name_valid" CHECK (length(btrim("news_sources"."name")) > 0 AND length("news_sources"."name") <= 120),
	CONSTRAINT "news_sources_base_url_http" CHECK (length("news_sources"."base_url") <= 2048 AND "news_sources"."base_url" ~ '^https?://[^/@[:space:]]+(/[^[:space:]]*)?$'),
	CONSTRAINT "news_sources_api_key_ref_name_only" CHECK ("news_sources"."api_key_ref" IS NULL OR (length("news_sources"."api_key_ref") <= 64 AND "news_sources"."api_key_ref" ~ '^BDA_SOURCE_[A-Z0-9]+(_[A-Z0-9]+)*$')),
	CONSTRAINT "news_sources_active_api_has_key_ref" CHECK (NOT ("news_sources"."active" AND "news_sources"."kind" = 'api' AND "news_sources"."api_key_ref" IS NULL)),
	CONSTRAINT "news_sources_interval_range" CHECK ("news_sources"."fetch_interval_minutes" BETWEEN 15 AND 10080),
	CONSTRAINT "news_sources_usage_terms_valid" CHECK (length(btrim("news_sources"."usage_terms")) > 0 AND length("news_sources"."usage_terms") <= 2000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "news_sources_name_live_unique" ON "news_sources" USING btree (lower("name")) WHERE "news_sources"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "news_sources_active_idx" ON "news_sources" USING btree ("active");