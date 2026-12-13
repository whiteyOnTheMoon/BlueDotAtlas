CREATE TABLE "llm_generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"purpose" text NOT NULL,
	"prompt_id" text NOT NULL,
	"prompt_version" text NOT NULL,
	"prompt_hash" text NOT NULL,
	"input_hash" text NOT NULL,
	"input" jsonb NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"model_version" text,
	"temperature" double precision NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"output" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"thinking_tokens" integer DEFAULT 0 NOT NULL,
	"estimated_cost_eur" numeric(12, 6) NOT NULL,
	"cost_eur" numeric(12, 6) NOT NULL,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_generations_status" CHECK ("llm_generations"."status" IN ('succeeded', 'failed')),
	CONSTRAINT "llm_generations_outcome" CHECK (("llm_generations"."status" = 'succeeded' AND "llm_generations"."output" IS NOT NULL AND "llm_generations"."error_code" IS NULL) OR ("llm_generations"."status" = 'failed' AND "llm_generations"."output" IS NULL AND "llm_generations"."error_code" IS NOT NULL)),
	CONSTRAINT "llm_generations_hashes" CHECK ("llm_generations"."prompt_hash" ~ '^[0-9a-f]{64}$' AND "llm_generations"."input_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "llm_generations_bounded" CHECK (length("llm_generations"."purpose") BETWEEN 1 AND 60 AND length("llm_generations"."prompt_id") BETWEEN 1 AND 64 AND length("llm_generations"."prompt_version") BETWEEN 1 AND 20 AND length("llm_generations"."provider") BETWEEN 1 AND 40 AND length("llm_generations"."model") BETWEEN 1 AND 80 AND ("llm_generations"."model_version" IS NULL OR length("llm_generations"."model_version") <= 120) AND ("llm_generations"."error_code" IS NULL OR length("llm_generations"."error_code") <= 40) AND ("llm_generations"."output" IS NULL OR length("llm_generations"."output") <= 400000)),
	CONSTRAINT "llm_generations_non_negative" CHECK ("llm_generations"."input_tokens" >= 0 AND "llm_generations"."output_tokens" >= 0 AND "llm_generations"."thinking_tokens" >= 0 AND "llm_generations"."estimated_cost_eur" >= 0 AND "llm_generations"."cost_eur" >= 0 AND "llm_generations"."duration_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "script_versions" ADD COLUMN "generation_id" uuid;--> statement-breakpoint
ALTER TABLE "llm_generations" ADD CONSTRAINT "llm_generations_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_generations_created_idx" ON "llm_generations" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "llm_generations_project_idx" ON "llm_generations" USING btree ("project_id","created_at");--> statement-breakpoint
ALTER TABLE "script_versions" ADD CONSTRAINT "script_versions_generation_id_llm_generations_id_fk" FOREIGN KEY ("generation_id") REFERENCES "public"."llm_generations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "script_versions" ADD CONSTRAINT "script_versions_generated_traceable" CHECK ("script_versions"."origin" NOT IN ('generated', 'regenerated') OR "script_versions"."generation_id" IS NOT NULL);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_llm_generations_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'llm generations are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "llm_generations_append_only" BEFORE UPDATE OR DELETE ON "llm_generations"
  FOR EACH ROW EXECUTE FUNCTION "bda_llm_generations_immutable"();
