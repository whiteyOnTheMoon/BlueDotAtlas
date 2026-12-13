CREATE TABLE "script_outlines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"parent_version" integer,
	"origin" text NOT NULL,
	"snapshot_version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"check_ok" boolean NOT NULL,
	"generation_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "script_outlines_version_positive" CHECK ("script_outlines"."version" > 0),
	CONSTRAINT "script_outlines_parent" CHECK ("script_outlines"."parent_version" IS NULL OR ("script_outlines"."parent_version" > 0 AND "script_outlines"."parent_version" < "script_outlines"."version")),
	CONSTRAINT "script_outlines_origin" CHECK (origin IN ('drafted', 'generated', 'edited')),
	CONSTRAINT "script_outlines_generated_traceable" CHECK ("script_outlines"."origin" <> 'generated' OR "script_outlines"."generation_id" IS NOT NULL),
	CONSTRAINT "script_outlines_hash" CHECK ("script_outlines"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "script_outlines_bounded" CHECK ("script_outlines"."snapshot_version" > 0 AND length(btrim("script_outlines"."created_by")) > 0 AND length("script_outlines"."created_by") <= 100)
);
--> statement-breakpoint
ALTER TABLE "script_outlines" ADD CONSTRAINT "script_outlines_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "script_outlines" ADD CONSTRAINT "script_outlines_generation_id_llm_generations_id_fk" FOREIGN KEY ("generation_id") REFERENCES "public"."llm_generations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "script_outlines_project_version_unique" ON "script_outlines" USING btree ("project_id","version");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_script_outlines_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'script outlines are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "script_outlines_append_only" BEFORE UPDATE OR DELETE ON "script_outlines"
  FOR EACH ROW EXECUTE FUNCTION "bda_script_outlines_immutable"();
