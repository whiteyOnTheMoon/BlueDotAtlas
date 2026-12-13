CREATE TABLE "audio_qa_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"take_id" uuid NOT NULL,
	"version" text NOT NULL,
	"report" jsonb NOT NULL,
	"issues" integer NOT NULL,
	"warnings" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audio_qa_reports_bounded" CHECK ("audio_qa_reports"."issues" >= 0 AND "audio_qa_reports"."warnings" >= 0 AND length("audio_qa_reports"."version") BETWEEN 1 AND 40 AND jsonb_typeof("audio_qa_reports"."report") = 'object')
);
--> statement-breakpoint
ALTER TABLE "audio_qa_reports" ADD CONSTRAINT "audio_qa_reports_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audio_qa_reports" ADD CONSTRAINT "audio_qa_reports_take_id_narration_takes_id_fk" FOREIGN KEY ("take_id") REFERENCES "public"."narration_takes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audio_qa_reports_take_idx" ON "audio_qa_reports" USING btree ("take_id","created_at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_audio_qa_reports_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audio QA reports are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "audio_qa_reports_append_only" BEFORE UPDATE OR DELETE ON "audio_qa_reports"
  FOR EACH ROW EXECUTE FUNCTION "bda_audio_qa_reports_immutable"();
