ALTER TABLE "topic_clusters" ADD COLUMN "categories" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD COLUMN "primary_category" text;--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD COLUMN "category_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD COLUMN "place_chain" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD COLUMN "point_source" text;--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD COLUMN "bbox" jsonb;--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD COLUMN "taxonomy_version" text;--> statement-breakpoint
CREATE INDEX "topic_clusters_categories_idx" ON "topic_clusters" USING gin ("categories");--> statement-breakpoint
CREATE INDEX "topic_clusters_place_chain_idx" ON "topic_clusters" USING gin ("place_chain");--> statement-breakpoint
ALTER TABLE "topic_clusters" ADD CONSTRAINT "topic_clusters_point_valid" CHECK (("topic_clusters"."latitude" IS NULL AND "topic_clusters"."longitude" IS NULL) OR ("topic_clusters"."latitude" BETWEEN -90 AND 90 AND "topic_clusters"."longitude" BETWEEN -180 AND 180 AND "topic_clusters"."point_source" IN ('text', 'place')));