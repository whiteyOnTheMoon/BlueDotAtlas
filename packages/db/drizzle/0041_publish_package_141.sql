CREATE TABLE "publish_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"render_job_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"tags" jsonb NOT NULL,
	"parts" jsonb NOT NULL,
	"thumbnail_id" uuid,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publish_packages_bounded" CHECK ("publish_packages"."version" > 0 AND length(btrim("publish_packages"."title")) BETWEEN 1 AND 100 AND octet_length("publish_packages"."description") <= 5000 AND jsonb_typeof("publish_packages"."tags") = 'array' AND jsonb_typeof("publish_packages"."parts") = 'object' AND "publish_packages"."status" IN ('draft', 'approved') AND ("publish_packages"."status" = 'draft' OR "publish_packages"."thumbnail_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "publish_thumbnails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"render_job_id" uuid NOT NULL,
	"jpeg" "bytea" NOT NULL,
	"sha256" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publish_thumbnails_bounded" CHECK ("publish_thumbnails"."sha256" ~ '^[0-9a-f]{64}$' AND octet_length("publish_thumbnails"."jpeg") BETWEEN 1000 AND 2097152 AND "publish_thumbnails"."width" = 1280 AND "publish_thumbnails"."height" = 720)
);
--> statement-breakpoint
ALTER TABLE "publish_packages" ADD CONSTRAINT "publish_packages_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publish_packages" ADD CONSTRAINT "publish_packages_render_job_id_render_jobs_id_fk" FOREIGN KEY ("render_job_id") REFERENCES "public"."render_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publish_packages" ADD CONSTRAINT "publish_packages_thumbnail_id_publish_thumbnails_id_fk" FOREIGN KEY ("thumbnail_id") REFERENCES "public"."publish_thumbnails"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publish_thumbnails" ADD CONSTRAINT "publish_thumbnails_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publish_thumbnails" ADD CONSTRAINT "publish_thumbnails_render_job_id_render_jobs_id_fk" FOREIGN KEY ("render_job_id") REFERENCES "public"."render_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "publish_packages_unique" ON "publish_packages" USING btree ("project_id","version");--> statement-breakpoint
CREATE INDEX "publish_thumbnails_project_idx" ON "publish_thumbnails" USING btree ("project_id","created_at");