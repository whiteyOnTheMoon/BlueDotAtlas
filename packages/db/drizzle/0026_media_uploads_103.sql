CREATE TABLE "media_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'quarantined' NOT NULL,
	"display_name" text NOT NULL,
	"declared_mime" text NOT NULL,
	"format" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"quarantine_key" text NOT NULL,
	"library_key" text,
	"asset_id" uuid,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"probe" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"locked_by" text,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "media_uploads_bounded" CHECK ("media_uploads"."status" IN ('quarantined', 'accepted', 'rejected') AND "media_uploads"."format" IN ('jpeg', 'png', 'webp', 'mp4', 'mov', 'webm', 'wav', 'mp3') AND length(btrim("media_uploads"."display_name")) > 0 AND length("media_uploads"."display_name") <= 120 AND length("media_uploads"."declared_mime") <= 100 AND "media_uploads"."size_bytes" > 0 AND "media_uploads"."sha256" ~ '^[0-9a-f]{64}$' AND "media_uploads"."quarantine_key" ~ '^temp/quarantine/[0-9a-f-]{36}[.]bin$' AND jsonb_typeof("media_uploads"."problems") = 'array' AND "media_uploads"."attempts" >= 0),
	CONSTRAINT "media_uploads_outcome" CHECK (("media_uploads"."status" = 'quarantined' AND "media_uploads"."processed_at" IS NULL AND "media_uploads"."asset_id" IS NULL AND "media_uploads"."library_key" IS NULL) OR ("media_uploads"."status" = 'accepted' AND "media_uploads"."processed_at" IS NOT NULL AND "media_uploads"."asset_id" IS NOT NULL AND "media_uploads"."library_key" ~ '^uploads/library/[0-9a-f]{64}[.][a-z0-9]{3,4}$' AND jsonb_array_length("media_uploads"."problems") = 0) OR ("media_uploads"."status" = 'rejected' AND "media_uploads"."processed_at" IS NOT NULL AND "media_uploads"."asset_id" IS NULL AND jsonb_array_length("media_uploads"."problems") > 0))
);
--> statement-breakpoint
ALTER TABLE "media_uploads" ADD CONSTRAINT "media_uploads_asset_id_media_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "media_uploads_quarantine_key_idx" ON "media_uploads" USING btree ("quarantine_key");--> statement-breakpoint
CREATE INDEX "media_uploads_status_idx" ON "media_uploads" USING btree ("status","uploaded_at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_media_uploads_final"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'media uploads are kept as an audit record' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'quarantined' THEN
    RAISE EXCEPTION 'a processed upload is final' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id <> OLD.id OR NEW.display_name <> OLD.display_name OR NEW.declared_mime <> OLD.declared_mime
     OR NEW.format <> OLD.format OR NEW.size_bytes <> OLD.size_bytes OR NEW.sha256 <> OLD.sha256
     OR NEW.quarantine_key <> OLD.quarantine_key OR NEW.uploaded_at <> OLD.uploaded_at THEN
    RAISE EXCEPTION 'the uploaded file record is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "media_uploads_final" BEFORE UPDATE OR DELETE ON "media_uploads"
  FOR EACH ROW EXECUTE FUNCTION "bda_media_uploads_final"();
