CREATE TABLE "project_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"language" text NOT NULL,
	"target_minutes" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_briefs_bounded" CHECK ("project_briefs"."revision" > 0 AND "project_briefs"."language" IN ('en', 'de', 'fr', 'es', 'it', 'pt', 'nl') AND ("project_briefs"."target_minutes" IS NULL OR "project_briefs"."target_minutes" BETWEEN 1 AND 60) AND ("project_briefs"."note" IS NULL OR char_length("project_briefs"."note") BETWEEN 1 AND 2000))
);
--> statement-breakpoint
ALTER TABLE "project_briefs" ADD CONSTRAINT "project_briefs_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_briefs_unique" ON "project_briefs" USING btree ("project_id","revision");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_project_briefs_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'project briefs are append-only; save a new revision instead';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_project_briefs_append_only
  BEFORE UPDATE OR DELETE ON project_briefs
  FOR EACH ROW EXECUTE FUNCTION bda_project_briefs_append_only();
