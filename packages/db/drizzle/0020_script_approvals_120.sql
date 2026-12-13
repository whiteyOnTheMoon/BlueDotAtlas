CREATE TABLE "script_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"script_version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"decision" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"approver" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "script_approvals_decision" CHECK ("script_approvals"."decision" IN ('approved', 'revoked')),
	CONSTRAINT "script_approvals_bounded" CHECK ("script_approvals"."script_version" > 0 AND "script_approvals"."content_hash" ~ '^[0-9a-f]{64}$' AND length("script_approvals"."note") <= 1000 AND length(btrim("script_approvals"."approver")) > 0 AND length("script_approvals"."approver") <= 100),
	CONSTRAINT "script_approvals_revoke_reason" CHECK ("script_approvals"."decision" <> 'revoked' OR length(btrim("script_approvals"."note")) >= 5)
);
--> statement-breakpoint
CREATE TABLE "script_dependencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ref_id" text NOT NULL,
	"script_version" integer NOT NULL,
	"section_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fingerprint" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "script_dependencies_kind" CHECK ("script_dependencies"."kind" IN ('voice', 'media', 'render')),
	CONSTRAINT "script_dependencies_bounded" CHECK ("script_dependencies"."script_version" > 0 AND length(btrim("script_dependencies"."ref_id")) > 0 AND length("script_dependencies"."ref_id") <= 120 AND jsonb_typeof("script_dependencies"."section_ids") = 'array')
);
--> statement-breakpoint
ALTER TABLE "script_approvals" ADD CONSTRAINT "script_approvals_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "script_dependencies" ADD CONSTRAINT "script_dependencies_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "script_approvals_project_idx" ON "script_approvals" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "script_dependencies_project_idx" ON "script_dependencies" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_script_approvals_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'script approvals and dependencies are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "script_approvals_append_only" BEFORE UPDATE OR DELETE ON "script_approvals"
  FOR EACH ROW EXECUTE FUNCTION "bda_script_approvals_immutable"();--> statement-breakpoint
CREATE TRIGGER "script_dependencies_append_only" BEFORE UPDATE OR DELETE ON "script_dependencies"
  FOR EACH ROW EXECUTE FUNCTION "bda_script_approvals_immutable"();
