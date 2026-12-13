CREATE TABLE "script_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"parent_version" integer,
	"origin" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"snapshot_version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "script_versions_version_positive" CHECK ("script_versions"."version" > 0),
	CONSTRAINT "script_versions_parent" CHECK ("script_versions"."parent_version" IS NULL OR ("script_versions"."parent_version" > 0 AND "script_versions"."parent_version" < "script_versions"."version")),
	CONSTRAINT "script_versions_origin" CHECK (origin IN ('manual', 'generated', 'edited', 'regenerated')),
	CONSTRAINT "script_versions_hash" CHECK ("script_versions"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "script_versions_bounded" CHECK (length("script_versions"."note") <= 500 AND length(btrim("script_versions"."created_by")) > 0 AND length("script_versions"."created_by") <= 100 AND "script_versions"."snapshot_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "script_versions" ADD CONSTRAINT "script_versions_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "script_versions_project_version_unique" ON "script_versions" USING btree ("project_id","version");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_script_versions_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'script versions are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "script_versions_append_only" BEFORE UPDATE OR DELETE ON "script_versions"
  FOR EACH ROW EXECUTE FUNCTION "bda_script_versions_immutable"();
