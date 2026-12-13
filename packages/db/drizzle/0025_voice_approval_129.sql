CREATE TABLE "voice_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"take_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"script_version" integer NOT NULL,
	"timing_version" text NOT NULL,
	"timing_hash" text NOT NULL,
	"duration_seconds" double precision NOT NULL,
	"timeline" jsonb NOT NULL,
	"timeline_update" jsonb,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_approvals_bounded" CHECK ("voice_approvals"."decision" IS NOT NULL AND "voice_approvals"."decision" IN ('approved', 'revoked') AND "voice_approvals"."version" >= 1 AND "voice_approvals"."script_version" >= 1 AND "voice_approvals"."timing_hash" ~ '^[0-9a-f]{64}$' AND length("voice_approvals"."timing_version") BETWEEN 1 AND 40 AND "voice_approvals"."duration_seconds" >= 0 AND jsonb_typeof("voice_approvals"."timeline") = 'object' AND ("voice_approvals"."note" IS NULL OR length("voice_approvals"."note") <= 500))
);
--> statement-breakpoint
ALTER TABLE "voice_approvals" ADD CONSTRAINT "voice_approvals_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_approvals" ADD CONSTRAINT "voice_approvals_take_id_narration_takes_id_fk" FOREIGN KEY ("take_id") REFERENCES "public"."narration_takes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "voice_approvals_project_version_idx" ON "voice_approvals" USING btree ("project_id","version");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_voice_approvals_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'voice approvals are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "voice_approvals_append_only" BEFORE UPDATE OR DELETE ON "voice_approvals"
  FOR EACH ROW EXECUTE FUNCTION "bda_voice_approvals_immutable"();
