CREATE TABLE "project_lifecycle_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"from_stage" text NOT NULL,
	"to_stage" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	"facts" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_lifecycle_events_bounded" CHECK ("project_lifecycle_events"."seq" > 0 AND "project_lifecycle_events"."from_stage" ~ '^[a-z_]{1,32}$' AND "project_lifecycle_events"."to_stage" ~ '^[a-z_]{1,32}$' AND "project_lifecycle_events"."kind" IN ('forward', 'back', 'retry', 'archive') AND ("project_lifecycle_events"."reason" IS NULL OR char_length("project_lifecycle_events"."reason") BETWEEN 1 AND 500) AND jsonb_typeof("project_lifecycle_events"."facts") = 'object')
);
--> statement-breakpoint
ALTER TABLE "project_lifecycle_events" ADD CONSTRAINT "project_lifecycle_events_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_lifecycle_events_unique" ON "project_lifecycle_events" USING btree ("project_id","seq");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_project_lifecycle_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'project lifecycle events are append-only; record a new move instead';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_project_lifecycle_events_append_only
  BEFORE UPDATE OR DELETE ON project_lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION bda_project_lifecycle_append_only();
