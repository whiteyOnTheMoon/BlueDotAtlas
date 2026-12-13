CREATE TABLE "project_pronunciations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"entries" jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_pronunciations_bounded" CHECK ("project_pronunciations"."version" > 0 AND jsonb_typeof("project_pronunciations"."entries") = 'array' AND jsonb_array_length("project_pronunciations"."entries") <= 200 AND length("project_pronunciations"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "voice_previews" DROP CONSTRAINT "voice_previews_bounded";--> statement-breakpoint
ALTER TABLE "voice_previews" ALTER COLUMN "script_version" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "voice_previews" ADD COLUMN "purpose" text DEFAULT 'script' NOT NULL;--> statement-breakpoint
ALTER TABLE "voice_previews" ADD COLUMN "spoken_text" text;--> statement-breakpoint
ALTER TABLE "project_pronunciations" ADD CONSTRAINT "project_pronunciations_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_pronunciations_version_idx" ON "project_pronunciations" USING btree ("project_id","version");--> statement-breakpoint
ALTER TABLE "voice_previews" ADD CONSTRAINT "voice_previews_bounded" CHECK ("voice_previews"."cache_key" ~ '^[0-9a-f]{64}$' AND "voice_previews"."purpose" IN ('script', 'pronunciation') AND ("voice_previews"."purpose" = 'pronunciation' OR ("voice_previews"."script_version" IS NOT NULL AND "voice_previews"."script_version" > 0)) AND ("voice_previews"."spoken_text" IS NULL OR length("voice_previews"."spoken_text") <= 1200) AND length("voice_previews"."preset_id") BETWEEN 1 AND 60 AND length("voice_previews"."voice_id") BETWEEN 1 AND 60 AND length("voice_previews"."text") BETWEEN 1 AND 400 AND octet_length("voice_previews"."audio") BETWEEN 44 AND 4000000 AND "voice_previews"."sample_rate" BETWEEN 8000 AND 48000 AND "voice_previews"."audio_seconds" > 0 AND "voice_previews"."audio_seconds" <= 60);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_project_pronunciations_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'project pronunciations are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "project_pronunciations_append_only" BEFORE UPDATE OR DELETE ON "project_pronunciations"
  FOR EACH ROW EXECUTE FUNCTION "bda_project_pronunciations_immutable"();
