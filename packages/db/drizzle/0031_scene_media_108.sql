CREATE TABLE "scene_media_proposals" (
	"search_id" uuid NOT NULL,
	"segment_id" text NOT NULL,
	"rank" integer NOT NULL,
	"provider" text NOT NULL,
	"provider_asset_id" text NOT NULL,
	"kind" "bda_media_kind" NOT NULL,
	"title" text NOT NULL,
	"score" integer NOT NULL,
	"reasons" jsonb NOT NULL,
	"query_ids" jsonb NOT NULL,
	"candidate" jsonb NOT NULL,
	CONSTRAINT "scene_media_proposals_search_id_segment_id_rank_pk" PRIMARY KEY("search_id","segment_id","rank"),
	CONSTRAINT "scene_media_proposals_bounded" CHECK (length("scene_media_proposals"."segment_id") BETWEEN 1 AND 80 AND "scene_media_proposals"."rank" BETWEEN 1 AND 8 AND "scene_media_proposals"."score" BETWEEN 0 AND 100 AND length("scene_media_proposals"."provider") BETWEEN 2 AND 40 AND length("scene_media_proposals"."provider_asset_id") BETWEEN 1 AND 300 AND length("scene_media_proposals"."title") BETWEEN 1 AND 300 AND jsonb_typeof("scene_media_proposals"."reasons") = 'array' AND jsonb_typeof("scene_media_proposals"."query_ids") = 'array' AND jsonb_typeof("scene_media_proposals"."candidate") = 'object')
);
--> statement-breakpoint
CREATE TABLE "scene_media_searches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"script_version" integer NOT NULL,
	"script_hash" text NOT NULL,
	"plan" jsonb NOT NULL,
	"outcomes" jsonb NOT NULL,
	"gap_scenes" integer NOT NULL,
	"proposal_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scene_media_searches_bounded" CHECK ("scene_media_searches"."version" > 0 AND "scene_media_searches"."script_version" > 0 AND "scene_media_searches"."script_hash" ~ '^[0-9a-f]{64}$' AND jsonb_typeof("scene_media_searches"."plan") = 'object' AND jsonb_typeof("scene_media_searches"."outcomes") = 'array' AND "scene_media_searches"."gap_scenes" >= 0 AND "scene_media_searches"."proposal_count" BETWEEN 0 AND 400)
);
--> statement-breakpoint
ALTER TABLE "scene_media_proposals" ADD CONSTRAINT "scene_media_proposals_search_id_scene_media_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."scene_media_searches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_media_searches" ADD CONSTRAINT "scene_media_searches_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scene_media_searches_version_unique" ON "scene_media_searches" USING btree ("project_id","version");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_scene_media_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'scene media searches are append-only; run a new search instead';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_scene_media_searches_append_only
  BEFORE UPDATE OR DELETE ON scene_media_searches
  FOR EACH ROW EXECUTE FUNCTION bda_scene_media_append_only();--> statement-breakpoint
CREATE TRIGGER bda_scene_media_proposals_append_only
  BEFORE UPDATE OR DELETE ON scene_media_proposals
  FOR EACH ROW EXECUTE FUNCTION bda_scene_media_append_only();
