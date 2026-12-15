CREATE TABLE "media_coverage_fallbacks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"segment_id" text NOT NULL,
	"revision" integer NOT NULL,
	"subject" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"script_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_coverage_fallbacks_bounded" CHECK (length("media_coverage_fallbacks"."segment_id") BETWEEN 1 AND 64 AND "media_coverage_fallbacks"."revision" > 0 AND length("media_coverage_fallbacks"."subject") BETWEEN 1 AND 500 AND "media_coverage_fallbacks"."kind" IN ('variant', 'generated_graphic', 'repeat_clip', 'longer_shots', 'withdrawn') AND length("media_coverage_fallbacks"."reason") BETWEEN 10 AND 500 AND "media_coverage_fallbacks"."script_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "media_coverage_fallbacks" ADD CONSTRAINT "media_coverage_fallbacks_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "media_coverage_fallbacks_revision_unique" ON "media_coverage_fallbacks" USING btree ("project_id","segment_id","revision");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_media_coverage_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'media coverage fallbacks are append-only; record a new revision instead';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_media_coverage_fallbacks_append_only
  BEFORE UPDATE OR DELETE ON media_coverage_fallbacks
  FOR EACH ROW EXECUTE FUNCTION bda_media_coverage_append_only();
