ALTER TABLE "claim_evidence" ADD COLUMN "source_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "claim_evidence" ADD COLUMN "data_as_of" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "claims" ADD COLUMN "observed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_observation_period" CHECK ("claims"."observed_until" IS NULL OR ("claims"."observed_at" IS NOT NULL AND "claims"."observed_until" >= "claims"."observed_at"));