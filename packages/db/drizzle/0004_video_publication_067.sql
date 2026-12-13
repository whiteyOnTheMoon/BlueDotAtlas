ALTER TABLE "videos" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "language" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "thumbnail_artifact_id" uuid;--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_thumbnail_artifact_id_artifacts_id_fk" FOREIGN KEY ("thumbnail_artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_published_require_slug" CHECK ("videos"."status" <> 'published' OR "videos"."slug" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_published_at_only_when_published" CHECK ("videos"."status" = 'published' OR "videos"."published_at" IS NULL);--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_slug_format" CHECK ("videos"."slug" IS NULL OR (length("videos"."slug") <= 120 AND "videos"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'));--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_language_format" CHECK ("videos"."language" ~ '^[a-z]{2,3}(-[A-Z]{2})?$');--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_description_length" CHECK ("videos"."description" IS NULL OR length("videos"."description") <= 2000);