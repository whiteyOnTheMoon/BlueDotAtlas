CREATE TABLE "project_media_rights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"status" text NOT NULL,
	"reason" text NOT NULL,
	"license_id" uuid,
	"file_sha256" text,
	"credit_required" boolean DEFAULT false NOT NULL,
	"credit" text,
	"snapshot" jsonb NOT NULL,
	"reviewer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_media_rights_bounded" CHECK ("project_media_rights"."revision" > 0 AND "project_media_rights"."status" IN ('approved', 'pending', 'blocked') AND length(btrim("project_media_rights"."reason")) >= 3 AND length("project_media_rights"."reason") <= 1000 AND ("project_media_rights"."file_sha256" IS NULL OR "project_media_rights"."file_sha256" ~ '^[0-9a-f]{64}$') AND ("project_media_rights"."credit" IS NULL OR length("project_media_rights"."credit") <= 500) AND jsonb_typeof("project_media_rights"."snapshot") = 'object' AND length("project_media_rights"."reviewer") BETWEEN 1 AND 100),
	CONSTRAINT "project_media_rights_approved" CHECK ("project_media_rights"."status" <> 'approved' OR ("project_media_rights"."license_id" IS NOT NULL AND "project_media_rights"."file_sha256" IS NOT NULL AND (NOT "project_media_rights"."credit_required" OR "project_media_rights"."credit" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "project_media_rights" ADD CONSTRAINT "project_media_rights_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_media_rights" ADD CONSTRAINT "project_media_rights_asset_id_media_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_media_rights" ADD CONSTRAINT "project_media_rights_license_id_asset_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."asset_licenses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_media_rights_revision_unique" ON "project_media_rights" USING btree ("project_id","asset_id","revision");--> statement-breakpoint
CREATE OR REPLACE FUNCTION bda_project_media_rights_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'project rights decisions are append-only; record a new revision instead';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bda_project_media_rights_append_only
  BEFORE UPDATE OR DELETE ON project_media_rights
  FOR EACH ROW EXECUTE FUNCTION bda_project_media_rights_append_only();
