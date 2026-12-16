CREATE TABLE "scene_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"script_version" integer NOT NULL,
	"script_hash" text NOT NULL,
	"take_id" uuid,
	"timing_hash" text,
	"plan" jsonb NOT NULL,
	"plan_hash" text NOT NULL,
	"ready" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scene_plans_bounded" CHECK ("scene_plans"."version" > 0 AND "scene_plans"."script_version" > 0 AND "scene_plans"."script_hash" ~ '^[0-9a-f]{64}$' AND "scene_plans"."plan_hash" ~ '^[0-9a-f]{64}$' AND ("scene_plans"."timing_hash" IS NULL OR "scene_plans"."timing_hash" ~ '^[0-9a-f]{64}$') AND jsonb_typeof("scene_plans"."plan") = 'object')
);
--> statement-breakpoint
ALTER TABLE "scene_plans" ADD CONSTRAINT "scene_plans_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scene_plans_unique" ON "scene_plans" USING btree ("project_id","version");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_scene_plans_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'scene_plans is append-only';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_scene_plans_append_only
  BEFORE UPDATE OR DELETE ON scene_plans
  FOR EACH ROW EXECUTE FUNCTION bda_scene_plans_append_only();
