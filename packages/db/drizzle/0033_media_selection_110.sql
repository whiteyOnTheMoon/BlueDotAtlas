CREATE TABLE "media_selection_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"script_version" integer NOT NULL,
	"script_hash" text NOT NULL,
	"origin" text NOT NULL,
	"changed" jsonb NOT NULL,
	"selection" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_selection_versions_bounded" CHECK ("media_selection_versions"."version" > 0 AND "media_selection_versions"."script_version" > 0 AND "media_selection_versions"."script_hash" ~ '^[0-9a-f]{64}$' AND "media_selection_versions"."origin" IN ('auto', 'manual') AND jsonb_typeof("media_selection_versions"."changed") = 'array' AND jsonb_typeof("media_selection_versions"."selection") = 'object')
);
--> statement-breakpoint
ALTER TABLE "media_selection_versions" ADD CONSTRAINT "media_selection_versions_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "media_selection_versions_unique" ON "media_selection_versions" USING btree ("project_id","version");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_media_selection_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'media selection versions are append-only; save a new version instead';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_media_selection_versions_append_only
  BEFORE UPDATE OR DELETE ON media_selection_versions
  FOR EACH ROW EXECUTE FUNCTION bda_media_selection_append_only();
