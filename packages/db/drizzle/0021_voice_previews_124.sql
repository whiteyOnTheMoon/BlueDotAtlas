CREATE TABLE "tts_generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"purpose" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"model_version" text,
	"voice_id" text NOT NULL,
	"language" text NOT NULL,
	"speed" double precision NOT NULL,
	"style" text,
	"text" text NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"audio_seconds" double precision DEFAULT 0 NOT NULL,
	"estimated_cost_eur" numeric(12, 6) NOT NULL,
	"cost_eur" numeric(12, 6) NOT NULL,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tts_generations_status" CHECK ("tts_generations"."status" IN ('succeeded', 'failed')),
	CONSTRAINT "tts_generations_outcome" CHECK (("tts_generations"."status" = 'succeeded' AND "tts_generations"."error_code" IS NULL) OR ("tts_generations"."status" = 'failed' AND "tts_generations"."error_code" IS NOT NULL)),
	CONSTRAINT "tts_generations_bounded" CHECK (length("tts_generations"."purpose") BETWEEN 1 AND 60 AND length("tts_generations"."provider") BETWEEN 1 AND 40 AND length("tts_generations"."model") BETWEEN 1 AND 80 AND length("tts_generations"."voice_id") BETWEEN 1 AND 60 AND length("tts_generations"."language") BETWEEN 2 AND 10 AND "tts_generations"."speed" BETWEEN 0.5 AND 2 AND ("tts_generations"."style" IS NULL OR length("tts_generations"."style") <= 400) AND length("tts_generations"."text") BETWEEN 1 AND 5000 AND ("tts_generations"."error_code" IS NULL OR length("tts_generations"."error_code") <= 40) AND ("tts_generations"."model_version" IS NULL OR length("tts_generations"."model_version") <= 120)),
	CONSTRAINT "tts_generations_non_negative" CHECK ("tts_generations"."audio_seconds" >= 0 AND "tts_generations"."estimated_cost_eur" >= 0 AND "tts_generations"."cost_eur" >= 0 AND "tts_generations"."duration_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "voice_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"cache_key" text NOT NULL,
	"generation_id" uuid NOT NULL,
	"script_version" integer NOT NULL,
	"preset_id" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"voice_id" text NOT NULL,
	"language" text NOT NULL,
	"speed" double precision NOT NULL,
	"style" text,
	"text" text NOT NULL,
	"audio" "bytea" NOT NULL,
	"sample_rate" integer NOT NULL,
	"audio_seconds" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_previews_bounded" CHECK ("voice_previews"."cache_key" ~ '^[0-9a-f]{64}$' AND "voice_previews"."script_version" > 0 AND length("voice_previews"."preset_id") BETWEEN 1 AND 60 AND length("voice_previews"."voice_id") BETWEEN 1 AND 60 AND length("voice_previews"."text") BETWEEN 1 AND 400 AND octet_length("voice_previews"."audio") BETWEEN 44 AND 4000000 AND "voice_previews"."sample_rate" BETWEEN 8000 AND 48000 AND "voice_previews"."audio_seconds" > 0 AND "voice_previews"."audio_seconds" <= 60)
);
--> statement-breakpoint
ALTER TABLE "tts_generations" ADD CONSTRAINT "tts_generations_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_previews" ADD CONSTRAINT "voice_previews_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_previews" ADD CONSTRAINT "voice_previews_generation_id_tts_generations_id_fk" FOREIGN KEY ("generation_id") REFERENCES "public"."tts_generations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tts_generations_created_idx" ON "tts_generations" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "tts_generations_project_idx" ON "tts_generations" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "voice_previews_key_idx" ON "voice_previews" USING btree ("project_id","cache_key");--> statement-breakpoint
CREATE INDEX "voice_previews_project_idx" ON "voice_previews" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_tts_generations_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'tts generations are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "tts_generations_append_only" BEFORE UPDATE OR DELETE ON "tts_generations"
  FOR EACH ROW EXECUTE FUNCTION "bda_tts_generations_immutable"();
