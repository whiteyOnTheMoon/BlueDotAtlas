CREATE TABLE "news_source_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"change" text NOT NULL,
	"config" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "news_source_revisions_bounded" CHECK ("news_source_revisions"."revision" > 0 AND "news_source_revisions"."change" IN ('created', 'changed', 'deleted') AND jsonb_typeof("news_source_revisions"."config") = 'object')
);
--> statement-breakpoint
CREATE TABLE "topic_snapshot_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"snapshot_version" integer NOT NULL,
	"register_hash" text NOT NULL,
	"sources" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topic_snapshot_sources_bounded" CHECK ("topic_snapshot_sources"."snapshot_version" > 0 AND "topic_snapshot_sources"."register_hash" ~ '^[0-9a-f]{64}$' AND jsonb_typeof("topic_snapshot_sources"."sources") = 'array')
);
--> statement-breakpoint
ALTER TABLE "news_source_revisions" ADD CONSTRAINT "news_source_revisions_source_id_news_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."news_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_snapshot_sources" ADD CONSTRAINT "topic_snapshot_sources_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "news_source_revisions_unique" ON "news_source_revisions" USING btree ("source_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "topic_snapshot_sources_unique" ON "topic_snapshot_sources" USING btree ("project_id","snapshot_version");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_news_source_revision() RETURNS trigger AS $$
DECLARE
  cfg jsonb;
  prev jsonb;
  rev integer;
BEGIN
  cfg := jsonb_build_object(
    'name', NEW.name,
    'kind', NEW.kind,
    'baseUrl', NEW.base_url,
    'apiKeyRef', NEW.api_key_ref,
    'active', NEW.active,
    'fetchIntervalMinutes', NEW.fetch_interval_minutes,
    'usageTerms', NEW.usage_terms,
    'deleted', NEW.deleted_at IS NOT NULL
  );
  SELECT config, revision INTO prev, rev FROM news_source_revisions
    WHERE source_id = NEW.id ORDER BY revision DESC LIMIT 1;
  IF prev IS NOT NULL AND prev = cfg THEN
    RETURN NEW;
  END IF;
  INSERT INTO news_source_revisions (source_id, revision, change, config)
  VALUES (
    NEW.id,
    COALESCE(rev, 0) + 1,
    CASE
      WHEN prev IS NULL THEN 'created'
      WHEN NEW.deleted_at IS NOT NULL AND NOT (prev->>'deleted')::boolean THEN 'deleted'
      ELSE 'changed'
    END,
    cfg
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_news_sources_revision
  AFTER INSERT OR UPDATE ON news_sources
  FOR EACH ROW EXECUTE FUNCTION bda_news_source_revision();--> statement-breakpoint
INSERT INTO news_source_revisions (source_id, revision, change, config)
SELECT id, 1, 'created', jsonb_build_object(
    'name', name, 'kind', kind, 'baseUrl', base_url, 'apiKeyRef', api_key_ref, 'active', active,
    'fetchIntervalMinutes', fetch_interval_minutes, 'usageTerms', usage_terms,
    'deleted', deleted_at IS NOT NULL)
FROM news_sources
WHERE NOT EXISTS (SELECT 1 FROM news_source_revisions r WHERE r.source_id = news_sources.id);--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_source_register_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; record a new revision instead', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_news_source_revisions_append_only
  BEFORE UPDATE OR DELETE ON news_source_revisions
  FOR EACH ROW EXECUTE FUNCTION bda_source_register_append_only();--> statement-breakpoint
CREATE TRIGGER bda_topic_snapshot_sources_append_only
  BEFORE UPDATE OR DELETE ON topic_snapshot_sources
  FOR EACH ROW EXECUTE FUNCTION bda_source_register_append_only();
