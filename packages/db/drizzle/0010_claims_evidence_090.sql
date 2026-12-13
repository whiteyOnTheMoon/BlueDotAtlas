CREATE TYPE "public"."bda_claim_confidence" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."bda_claim_kind" AS ENUM('measurement', 'event', 'attribution', 'context', 'forecast');--> statement-breakpoint
CREATE TYPE "public"."bda_claim_status" AS ENUM('unverified', 'supported', 'disputed', 'refuted', 'uncertain');--> statement-breakpoint
CREATE TYPE "public"."bda_evidence_kind" AS ENUM('primary', 'secondary');--> statement-breakpoint
CREATE TYPE "public"."bda_evidence_stance" AS ENUM('supports', 'qualifies', 'contradicts');--> statement-breakpoint
CREATE TABLE "claim_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"claim_id" uuid NOT NULL,
	"kind" "bda_evidence_kind" NOT NULL,
	"stance" "bda_evidence_stance" DEFAULT 'supports' NOT NULL,
	"news_item_id" uuid,
	"url" text NOT NULL,
	"publisher" text NOT NULL,
	"locator" text NOT NULL,
	"excerpt" text,
	"published_at" timestamp with time zone,
	"note" text,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "claim_evidence_bounded" CHECK (length("claim_evidence"."url") <= 2048 AND "claim_evidence"."url" ~ '^https?://' AND length(btrim("claim_evidence"."publisher")) > 0 AND length("claim_evidence"."publisher") <= 200 AND length(btrim("claim_evidence"."locator")) > 0 AND length("claim_evidence"."locator") <= 300 AND ("claim_evidence"."excerpt" IS NULL OR length("claim_evidence"."excerpt") <= 500) AND ("claim_evidence"."note" IS NULL OR length("claim_evidence"."note") <= 1000))
);
--> statement-breakpoint
CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic_key" text,
	"project_id" uuid,
	"statement" text NOT NULL,
	"kind" "bda_claim_kind" NOT NULL,
	"key_figure" boolean NOT NULL,
	"value" double precision,
	"unit" text,
	"observed_at" timestamp with time zone,
	"status" "bda_claim_status" DEFAULT 'unverified' NOT NULL,
	"confidence" "bda_claim_confidence" DEFAULT 'low' NOT NULL,
	"uncertainty_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claims_scope" CHECK ("claims"."topic_key" IS NOT NULL OR "claims"."project_id" IS NOT NULL),
	CONSTRAINT "claims_bounded" CHECK (length(btrim("claims"."statement")) > 0 AND length("claims"."statement") <= 1000 AND ("claims"."unit" IS NULL OR length("claims"."unit") <= 40) AND ("claims"."uncertainty_note" IS NULL OR length("claims"."uncertainty_note") <= 1000) AND ("claims"."topic_key" IS NULL OR "claims"."topic_key" ~ '^c-[0-9a-f-]{36}$')),
	CONSTRAINT "claims_measurement_value" CHECK ("claims"."kind" <> 'measurement' OR "claims"."value" IS NOT NULL),
	CONSTRAINT "claims_uncertainty_note" CHECK ("claims"."status" NOT IN ('uncertain', 'disputed') OR "claims"."uncertainty_note" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "claim_evidence" ADD CONSTRAINT "claim_evidence_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_evidence" ADD CONSTRAINT "claim_evidence_news_item_id_source_entries_id_fk" FOREIGN KEY ("news_item_id") REFERENCES "public"."source_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claim_evidence_claim_idx" ON "claim_evidence" USING btree ("claim_id");--> statement-breakpoint
CREATE INDEX "claims_topic_idx" ON "claims" USING btree ("topic_key");--> statement-breakpoint
CREATE INDEX "claims_project_idx" ON "claims" USING btree ("project_id");