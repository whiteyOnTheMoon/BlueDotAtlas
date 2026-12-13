CREATE TABLE "narration_audio" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"cache_key" text NOT NULL,
	"generation_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"voice_id" text NOT NULL,
	"language" text NOT NULL,
	"speed" double precision NOT NULL,
	"style" text,
	"spoken_text" text NOT NULL,
	"audio" "bytea" NOT NULL,
	"sample_rate" integer NOT NULL,
	"audio_seconds" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "narration_audio_bounded" CHECK ("narration_audio"."cache_key" ~ '^[0-9a-f]{64}$' AND length("narration_audio"."spoken_text") BETWEEN 1 AND 2000 AND octet_length("narration_audio"."audio") BETWEEN 44 AND 12000000 AND "narration_audio"."sample_rate" BETWEEN 8000 AND 48000 AND "narration_audio"."audio_seconds" > 0 AND "narration_audio"."audio_seconds" <= 240)
);
--> statement-breakpoint
CREATE TABLE "narration_take_segments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"take_id" uuid NOT NULL,
	"section_id" text NOT NULL,
	"segment_id" text NOT NULL,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	"spoken_text" text NOT NULL,
	"cache_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"audio_id" uuid,
	"error_code" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "narration_take_segments_status" CHECK ("narration_take_segments"."status" IN ('pending', 'reused', 'generated', 'failed')),
	CONSTRAINT "narration_take_segments_audio" CHECK (("narration_take_segments"."status" IN ('reused', 'generated')) = ("narration_take_segments"."audio_id" IS NOT NULL)),
	CONSTRAINT "narration_take_segments_bounded" CHECK ("narration_take_segments"."position" >= 0 AND "narration_take_segments"."cache_key" ~ '^[0-9a-f]{64}$' AND length("narration_take_segments"."text") BETWEEN 1 AND 600 AND length("narration_take_segments"."spoken_text") BETWEEN 1 AND 2000 AND ("narration_take_segments"."error_code" IS NULL OR length("narration_take_segments"."error_code") <= 40))
);
--> statement-breakpoint
CREATE TABLE "narration_takes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"script_version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"preset_id" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"voice_id" text NOT NULL,
	"language" text NOT NULL,
	"speed" double precision NOT NULL,
	"style" text,
	"pronunciation_version" integer,
	"status" text DEFAULT 'running' NOT NULL,
	"total_segments" integer NOT NULL,
	"reused_segments" integer DEFAULT 0 NOT NULL,
	"generated_segments" integer DEFAULT 0 NOT NULL,
	"failed_segments" integer DEFAULT 0 NOT NULL,
	"estimated_cost_eur" numeric(12, 6) NOT NULL,
	"cost_eur" numeric(12, 6) DEFAULT '0' NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "narration_takes_status" CHECK ("narration_takes"."status" IN ('running', 'succeeded', 'failed')),
	CONSTRAINT "narration_takes_bounded" CHECK ("narration_takes"."script_version" > 0 AND "narration_takes"."content_hash" ~ '^[0-9a-f]{64}$' AND "narration_takes"."total_segments" BETWEEN 1 AND 500 AND "narration_takes"."reused_segments" >= 0 AND "narration_takes"."generated_segments" >= 0 AND "narration_takes"."failed_segments" >= 0 AND "narration_takes"."reused_segments" + "narration_takes"."generated_segments" <= "narration_takes"."total_segments" AND "narration_takes"."estimated_cost_eur" >= 0 AND "narration_takes"."cost_eur" >= 0 AND ("narration_takes"."error_code" IS NULL OR length("narration_takes"."error_code") <= 40))
);
--> statement-breakpoint
ALTER TABLE "narration_audio" ADD CONSTRAINT "narration_audio_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "narration_audio" ADD CONSTRAINT "narration_audio_generation_id_tts_generations_id_fk" FOREIGN KEY ("generation_id") REFERENCES "public"."tts_generations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "narration_take_segments" ADD CONSTRAINT "narration_take_segments_take_id_narration_takes_id_fk" FOREIGN KEY ("take_id") REFERENCES "public"."narration_takes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "narration_take_segments" ADD CONSTRAINT "narration_take_segments_audio_id_narration_audio_id_fk" FOREIGN KEY ("audio_id") REFERENCES "public"."narration_audio"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "narration_takes" ADD CONSTRAINT "narration_takes_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "narration_audio_key_idx" ON "narration_audio" USING btree ("project_id","cache_key");--> statement-breakpoint
CREATE UNIQUE INDEX "narration_take_segments_position_idx" ON "narration_take_segments" USING btree ("take_id","position");--> statement-breakpoint
CREATE INDEX "narration_takes_project_idx" ON "narration_takes" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "narration_takes_one_running_idx" ON "narration_takes" USING btree ("project_id") WHERE "narration_takes"."status" = 'running';--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_narration_audio_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'narration audio is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "narration_audio_append_only" BEFORE UPDATE OR DELETE ON "narration_audio"
  FOR EACH ROW EXECUTE FUNCTION "bda_narration_audio_immutable"();
