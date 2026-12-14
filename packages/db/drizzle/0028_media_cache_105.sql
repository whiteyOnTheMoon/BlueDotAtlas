CREATE TABLE "media_cache" (
	"asset_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"rendition_id" text,
	"fetch_key" text,
	"cache_key" text,
	"format" text,
	"sha256" text,
	"size_bytes" bigint,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"locked_by" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ready_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"reuse_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_cache_bounded" CHECK ("media_cache"."status" IN ('requested', 'downloaded', 'ready', 'failed', 'expired') AND "media_cache"."attempts" >= 0 AND "media_cache"."reuse_count" >= 0 AND ("media_cache"."format" IS NULL OR "media_cache"."format" IN ('jpeg', 'png', 'webp', 'mp4', 'mov', 'webm', 'wav', 'mp3')) AND ("media_cache"."sha256" IS NULL OR "media_cache"."sha256" ~ '^[0-9a-f]{64}$') AND ("media_cache"."size_bytes" IS NULL OR ("media_cache"."size_bytes" > 0 AND "media_cache"."size_bytes" <= 524288000)) AND ("media_cache"."fetch_key" IS NULL OR "media_cache"."fetch_key" ~ '^temp/fetch/[0-9a-f-]{36}[.]bin$') AND ("media_cache"."cache_key" IS NULL OR "media_cache"."cache_key" ~ '^cache/media/[0-9a-f]{64}[.](jpg|png|webp|mp4|mov|webm|wav|mp3)$') AND ("media_cache"."rendition_id" IS NULL OR length("media_cache"."rendition_id") <= 200) AND ("media_cache"."reason" IS NULL OR "media_cache"."reason" ~ '^[a-z_]{1,40}$')),
	CONSTRAINT "media_cache_state" CHECK (("media_cache"."status" <> 'downloaded' OR ("media_cache"."fetch_key" IS NOT NULL AND "media_cache"."sha256" IS NOT NULL AND "media_cache"."size_bytes" IS NOT NULL AND "media_cache"."format" IS NOT NULL)) AND ("media_cache"."status" <> 'ready' OR ("media_cache"."cache_key" IS NOT NULL AND "media_cache"."sha256" IS NOT NULL AND "media_cache"."size_bytes" IS NOT NULL AND "media_cache"."format" IS NOT NULL AND "media_cache"."ready_at" IS NOT NULL)) AND ("media_cache"."status" <> 'failed' OR "media_cache"."reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "media_cache" ADD CONSTRAINT "media_cache_asset_id_media_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_cache_status_idx" ON "media_cache" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "media_cache_sha_idx" ON "media_cache" USING btree ("sha256");