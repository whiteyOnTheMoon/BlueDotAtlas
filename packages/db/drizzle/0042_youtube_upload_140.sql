CREATE TABLE "youtube_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" text NOT NULL,
	"channel_title" text NOT NULL,
	"token_cipher" "bytea" NOT NULL,
	"token_iv" "bytea" NOT NULL,
	"token_tag" "bytea" NOT NULL,
	"scope" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "youtube_connections_bounded" CHECK (length("youtube_connections"."channel_id") BETWEEN 1 AND 64 AND length("youtube_connections"."channel_title") BETWEEN 1 AND 200 AND octet_length("youtube_connections"."token_iv") = 12 AND octet_length("youtube_connections"."token_tag") = 16 AND octet_length("youtube_connections"."token_cipher") BETWEEN 1 AND 4096)
);
--> statement-breakpoint
CREATE TABLE "youtube_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"package_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"status" text NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"session_url" text,
	"bytes_sent" bigint DEFAULT 0 NOT NULL,
	"bytes_total" bigint,
	"youtube_video_id" text,
	"thumbnail_set" boolean,
	"note" text,
	"error_code" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "youtube_uploads_bounded" CHECK ("youtube_uploads"."status" IN ('queued', 'uploading', 'uploaded', 'failed', 'cancelled') AND "youtube_uploads"."attempt" BETWEEN 0 AND 10 AND "youtube_uploads"."bytes_sent" >= 0 AND ("youtube_uploads"."status" <> 'uploaded' OR "youtube_uploads"."youtube_video_id" ~ '^[A-Za-z0-9_-]{6,20}$') AND ("youtube_uploads"."session_url" IS NULL OR "youtube_uploads"."session_url" LIKE 'https://www.googleapis.com/upload/youtube/v3/videos?%') AND ("youtube_uploads"."error_message" IS NULL OR length("youtube_uploads"."error_message") <= 500))
);
--> statement-breakpoint
ALTER TABLE "youtube_uploads" ADD CONSTRAINT "youtube_uploads_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "youtube_uploads" ADD CONSTRAINT "youtube_uploads_package_id_publish_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."publish_packages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "youtube_uploads" ADD CONSTRAINT "youtube_uploads_connection_id_youtube_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."youtube_connections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "youtube_connections_one_active" ON "youtube_connections" USING btree ((true)) WHERE "youtube_connections"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "youtube_uploads_one_open" ON "youtube_uploads" USING btree ("package_id") WHERE "youtube_uploads"."status" IN ('queued', 'uploading', 'uploaded');--> statement-breakpoint
CREATE INDEX "youtube_uploads_dispatch_idx" ON "youtube_uploads" USING btree ("status","available_at");