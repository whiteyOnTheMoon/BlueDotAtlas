CREATE TABLE "media_search_results" (
	"run_id" uuid NOT NULL,
	"rank" integer NOT NULL,
	"provider" text NOT NULL,
	"provider_asset_id" text NOT NULL,
	"kind" "bda_media_kind" NOT NULL,
	"title" text NOT NULL,
	"score" integer NOT NULL,
	"reasons" jsonb NOT NULL,
	"query_ids" jsonb NOT NULL,
	"candidate" jsonb NOT NULL,
	CONSTRAINT "media_search_results_run_id_rank_pk" PRIMARY KEY("run_id","rank"),
	CONSTRAINT "media_search_results_bounded" CHECK ("media_search_results"."rank" BETWEEN 1 AND 40 AND "media_search_results"."score" BETWEEN 0 AND 100 AND length("media_search_results"."provider") BETWEEN 2 AND 40 AND length("media_search_results"."provider_asset_id") BETWEEN 1 AND 300 AND length("media_search_results"."title") BETWEEN 1 AND 300 AND jsonb_typeof("media_search_results"."reasons") = 'array' AND jsonb_typeof("media_search_results"."query_ids") = 'array' AND jsonb_typeof("media_search_results"."candidate") = 'object')
);
--> statement-breakpoint
CREATE TABLE "media_search_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"topic_key" text NOT NULL,
	"snapshot_version" integer NOT NULL,
	"plan" jsonb NOT NULL,
	"plan_hash" text NOT NULL,
	"outcomes" jsonb NOT NULL,
	"result_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_search_runs_bounded" CHECK ("media_search_runs"."version" > 0 AND "media_search_runs"."snapshot_version" > 0 AND length("media_search_runs"."topic_key") BETWEEN 1 AND 200 AND "media_search_runs"."plan_hash" ~ '^[0-9a-f]{64}$' AND jsonb_typeof("media_search_runs"."plan") = 'object' AND jsonb_typeof("media_search_runs"."outcomes") = 'array' AND "media_search_runs"."result_count" BETWEEN 0 AND 40)
);
--> statement-breakpoint
ALTER TABLE "media_search_results" ADD CONSTRAINT "media_search_results_run_id_media_search_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."media_search_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_search_runs" ADD CONSTRAINT "media_search_runs_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "media_search_results_item_unique" ON "media_search_results" USING btree ("run_id","provider","provider_asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_search_runs_version_unique" ON "media_search_runs" USING btree ("project_id","version");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_media_search_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'media search runs are append-only; run a new search instead';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_media_search_runs_append_only
  BEFORE UPDATE OR DELETE ON media_search_runs
  FOR EACH ROW EXECUTE FUNCTION bda_media_search_append_only();--> statement-breakpoint
CREATE TRIGGER bda_media_search_results_append_only
  BEFORE UPDATE OR DELETE ON media_search_results
  FOR EACH ROW EXECUTE FUNCTION bda_media_search_append_only();
