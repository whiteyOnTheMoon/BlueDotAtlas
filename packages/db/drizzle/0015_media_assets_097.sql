CREATE TYPE "public"."bda_media_kind" AS ENUM('image', 'video', 'audio', 'graphic');--> statement-breakpoint
CREATE TABLE "asset_licenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"status" "bda_artifact_rights" NOT NULL,
	"license_kind" text NOT NULL,
	"license_name" text,
	"license_version" text,
	"license_url" text,
	"license_text" text,
	"attribution_required" boolean DEFAULT false NOT NULL,
	"attribution" text,
	"conditions" text,
	"usage_contexts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"file_sha256" text,
	"checked_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"reviewer" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_licenses_revision_positive" CHECK ("asset_licenses"."revision" > 0),
	CONSTRAINT "asset_licenses_kind" CHECK (license_kind IN ('unknown', 'public_domain', 'government_work', 'cc0', 'cc_by', 'cc_by_sa', 'cc_by_nc', 'cc_by_nd', 'cc_by_nc_sa', 'cc_by_nc_nd', 'provider_license', 'own_work', 'written_permission')),
	CONSTRAINT "asset_licenses_contexts" CHECK (jsonb_typeof(usage_contexts) = 'array' AND usage_contexts <@ '["internal_preview","film","thumbnail","website","video_platform","monetized"]'::jsonb),
	CONSTRAINT "asset_licenses_bounded" CHECK (length(btrim("asset_licenses"."reason")) > 0 AND length("asset_licenses"."reason") <= 1000 AND length(btrim("asset_licenses"."reviewer")) > 0 AND length("asset_licenses"."reviewer") <= 100 AND ("asset_licenses"."license_name" IS NULL OR length("asset_licenses"."license_name") <= 200) AND ("asset_licenses"."license_version" IS NULL OR length("asset_licenses"."license_version") <= 40) AND ("asset_licenses"."license_url" IS NULL OR (length("asset_licenses"."license_url") <= 2048 AND "asset_licenses"."license_url" ~ '^https?://')) AND ("asset_licenses"."license_text" IS NULL OR length("asset_licenses"."license_text") <= 4000) AND ("asset_licenses"."attribution" IS NULL OR length("asset_licenses"."attribution") <= 500) AND ("asset_licenses"."conditions" IS NULL OR length("asset_licenses"."conditions") <= 1000) AND ("asset_licenses"."file_sha256" IS NULL OR "asset_licenses"."file_sha256" ~ '^[0-9a-f]{64}$') AND ("asset_licenses"."expires_at" IS NULL OR "asset_licenses"."checked_at" IS NULL OR "asset_licenses"."expires_at" > "asset_licenses"."checked_at")),
	CONSTRAINT "asset_licenses_cleared_documented" CHECK ("asset_licenses"."status" <> 'cleared' OR ("asset_licenses"."license_kind" <> 'unknown' AND "asset_licenses"."license_name" IS NOT NULL AND ("asset_licenses"."license_url" IS NOT NULL OR "asset_licenses"."license_text" IS NOT NULL) AND "asset_licenses"."checked_at" IS NOT NULL AND "asset_licenses"."file_sha256" IS NOT NULL AND jsonb_array_length("asset_licenses"."usage_contexts") > 0 AND (NOT "asset_licenses"."attribution_required" OR "asset_licenses"."attribution" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"provider_asset_id" text NOT NULL,
	"kind" "bda_media_kind" NOT NULL,
	"title" text NOT NULL,
	"origin_url" text NOT NULL,
	"creator" text,
	"mime_type" text,
	"file_sha256" text,
	"size_bytes" bigint,
	"duration_ms" integer,
	"width" integer,
	"height" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_assets_bounded" CHECK ("media_assets"."provider" ~ '^[a-z][a-z0-9_]{1,39}$' AND length(btrim("media_assets"."provider_asset_id")) > 0 AND length("media_assets"."provider_asset_id") <= 300 AND length(btrim("media_assets"."title")) > 0 AND length("media_assets"."title") <= 300 AND length("media_assets"."origin_url") <= 2048 AND "media_assets"."origin_url" ~ '^https?://' AND ("media_assets"."creator" IS NULL OR length("media_assets"."creator") <= 300)),
	CONSTRAINT "media_assets_file" CHECK (("media_assets"."file_sha256" IS NULL OR "media_assets"."file_sha256" ~ '^[0-9a-f]{64}$') AND ("media_assets"."mime_type" IS NULL OR "media_assets"."mime_type" ~ '^(image|video|audio)/[a-z0-9.+-]{1,60}$') AND ("media_assets"."size_bytes" IS NULL OR "media_assets"."size_bytes" > 0)),
	CONSTRAINT "media_assets_shape" CHECK (("media_assets"."duration_ms" IS NULL OR "media_assets"."duration_ms" > 0) AND ("media_assets"."kind" IN ('video', 'audio') OR "media_assets"."duration_ms" IS NULL) AND (("media_assets"."width" IS NULL) = ("media_assets"."height" IS NULL)) AND ("media_assets"."width" IS NULL OR ("media_assets"."width" > 0 AND "media_assets"."height" > 0 AND "media_assets"."kind" <> 'audio')))
);
--> statement-breakpoint
ALTER TABLE "asset_licenses" ADD CONSTRAINT "asset_licenses_asset_id_media_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_licenses_asset_revision_unique" ON "asset_licenses" USING btree ("asset_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "media_assets_provider_unique" ON "media_assets" USING btree ("provider","provider_asset_id");--> statement-breakpoint
CREATE INDEX "media_assets_kind_idx" ON "media_assets" USING btree ("kind");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_asset_licenses_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'asset licenses are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "asset_licenses_append_only" BEFORE UPDATE OR DELETE ON "asset_licenses"
  FOR EACH ROW EXECUTE FUNCTION "bda_asset_licenses_immutable"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_media_assets_keep"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'media assets are never deleted; block or reject their rights instead' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "media_assets_no_delete" BEFORE DELETE ON "media_assets"
  FOR EACH ROW EXECUTE FUNCTION "bda_media_assets_keep"();
