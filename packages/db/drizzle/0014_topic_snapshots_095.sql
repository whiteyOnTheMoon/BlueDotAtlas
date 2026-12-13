CREATE TABLE "topic_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"topic_key" text NOT NULL,
	"reason" text NOT NULL,
	"content" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topic_snapshots_version_positive" CHECK ("topic_snapshots"."version" > 0),
	CONSTRAINT "topic_snapshots_reason" CHECK ("topic_snapshots"."reason" IN ('selected', 'accepted_updates')),
	CONSTRAINT "topic_snapshots_hash" CHECK ("topic_snapshots"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "topic_snapshots_key" CHECK ("topic_snapshots"."topic_key" ~ '^c-[0-9a-f-]{36}$')
);
--> statement-breakpoint
ALTER TABLE "topic_snapshots" ADD CONSTRAINT "topic_snapshots_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "topic_snapshots_project_version_unique" ON "topic_snapshots" USING btree ("project_id","version");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_topic_snapshots_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'topic snapshots are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "topic_snapshots_append_only" BEFORE UPDATE OR DELETE ON "topic_snapshots"
  FOR EACH ROW EXECUTE FUNCTION "bda_topic_snapshots_immutable"();
