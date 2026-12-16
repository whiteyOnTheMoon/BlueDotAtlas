CREATE TABLE "media_workflow_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"job" text NOT NULL,
	"fingerprint" text NOT NULL,
	"outcome" text NOT NULL,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_workflow_runs_bounded" CHECK ("media_workflow_runs"."seq" > 0 AND "media_workflow_runs"."job" IN ('initial_search', 'scene_search', 'preselection') AND length("media_workflow_runs"."fingerprint") BETWEEN 1 AND 300 AND "media_workflow_runs"."outcome" IN ('created', 'unchanged', 'failed') AND ("media_workflow_runs"."detail" IS NULL OR length("media_workflow_runs"."detail") BETWEEN 1 AND 300))
);
--> statement-breakpoint
ALTER TABLE "media_workflow_runs" ADD CONSTRAINT "media_workflow_runs_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "media_workflow_runs_unique" ON "media_workflow_runs" USING btree ("project_id","seq");--> statement-breakpoint
CREATE INDEX "media_workflow_runs_job_idx" ON "media_workflow_runs" USING btree ("project_id","job","fingerprint");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_media_workflow_runs_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'media_workflow_runs is append-only';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_media_workflow_runs_append_only
  BEFORE UPDATE OR DELETE ON media_workflow_runs
  FOR EACH ROW EXECUTE FUNCTION bda_media_workflow_runs_append_only();
