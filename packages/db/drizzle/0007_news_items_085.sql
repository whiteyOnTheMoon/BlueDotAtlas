ALTER TABLE "source_entries" ADD COLUMN "guid" text;--> statement-breakpoint
ALTER TABLE "source_entries" ADD COLUMN "language" text;--> statement-breakpoint
ALTER TABLE "source_entries" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "source_entries" ADD COLUMN "credit" text;--> statement-breakpoint
ALTER TABLE "source_entries" ADD COLUMN "content_access" text DEFAULT 'metadata_only' NOT NULL;--> statement-breakpoint
ALTER TABLE "source_entries" ADD COLUMN "last_run_id" uuid;--> statement-breakpoint
ALTER TABLE "source_entries" ADD COLUMN "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "source_entries" ADD CONSTRAINT "source_entries_last_run_id_source_fetch_runs_id_fk" FOREIGN KEY ("last_run_id") REFERENCES "public"."source_fetch_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_entries" ADD CONSTRAINT "source_entries_language_tag" CHECK ("source_entries"."language" IS NULL OR "source_entries"."language" ~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$');--> statement-breakpoint
ALTER TABLE "source_entries" ADD CONSTRAINT "source_entries_provenance_bounded" CHECK (("source_entries"."guid" IS NULL OR length("source_entries"."guid") <= 1024) AND ("source_entries"."credit" IS NULL OR length("source_entries"."credit") <= 200));--> statement-breakpoint
ALTER TABLE "source_entries" ADD CONSTRAINT "source_entries_content_access_known" CHECK ("source_entries"."content_access" IN ('metadata_only'));