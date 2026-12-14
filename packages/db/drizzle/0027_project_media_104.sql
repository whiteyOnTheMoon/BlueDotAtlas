CREATE TABLE "project_media" (
	"project_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"note" text,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_media_project_id_asset_id_pk" PRIMARY KEY("project_id","asset_id"),
	CONSTRAINT "project_media_bounded" CHECK ("project_media"."decision" IN ('approved', 'rejected') AND ("project_media"."note" IS NULL OR (length(btrim("project_media"."note")) > 0 AND length("project_media"."note") <= 500)))
);
--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "preview_url" text;--> statement-breakpoint
ALTER TABLE "project_media" ADD CONSTRAINT "project_media_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_media" ADD CONSTRAINT "project_media_asset_id_media_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_media_asset_idx" ON "project_media" USING btree ("asset_id");--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_preview" CHECK ("media_assets"."preview_url" IS NULL OR (length("media_assets"."preview_url") <= 2048 AND "media_assets"."preview_url" ~ '^https://'));