CREATE TABLE "render_job_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"event" text NOT NULL,
	"message" text NOT NULL,
	"progress_pct" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "render_job_events_bounded" CHECK ("render_job_events"."seq" > 0 AND "render_job_events"."event" IN ('queued', 'started', 'progress', 'cancel_requested', 'cancelled', 'failed', 'succeeded', 'retry') AND length("render_job_events"."message") BETWEEN 1 AND 500 AND ("render_job_events"."progress_pct" IS NULL OR "render_job_events"."progress_pct" BETWEEN 0 AND 100))
);
--> statement-breakpoint
ALTER TABLE "render_jobs" ADD COLUMN "cancel_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "render_job_events" ADD CONSTRAINT "render_job_events_job_id_render_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."render_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "render_job_events_unique" ON "render_job_events" USING btree ("job_id","seq");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_render_job_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'render_job_events is append-only';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_render_job_events_append_only
  BEFORE UPDATE OR DELETE ON render_job_events
  FOR EACH ROW EXECUTE FUNCTION bda_render_job_events_append_only();
