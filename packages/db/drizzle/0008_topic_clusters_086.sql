CREATE TABLE "topic_cluster_members" (
	"cluster_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"score_milli" integer NOT NULL,
	"linked_to" uuid,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "topic_cluster_members_cluster_id_entry_id_pk" PRIMARY KEY("cluster_id","entry_id"),
	CONSTRAINT "topic_cluster_members_score_range" CHECK ("topic_cluster_members"."score_milli" BETWEEN 0 AND 1000)
);
--> statement-breakpoint
CREATE TABLE "topic_clusters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cluster_key" text NOT NULL,
	"label" text NOT NULL,
	"event_type" text,
	"named_event" text,
	"places" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"institutions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"top_terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"kept_apart_from" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"first_published_at" timestamp with time zone,
	"last_published_at" timestamp with time zone,
	"item_count" integer NOT NULL,
	"algorithm_version" text NOT NULL,
	"built_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topic_clusters_bounded" CHECK (length("topic_clusters"."cluster_key") <= 200 AND length(btrim("topic_clusters"."label")) > 0 AND length("topic_clusters"."label") <= 200 AND "topic_clusters"."item_count" > 0)
);
--> statement-breakpoint
ALTER TABLE "topic_cluster_members" ADD CONSTRAINT "topic_cluster_members_cluster_id_topic_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."topic_clusters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_cluster_members" ADD CONSTRAINT "topic_cluster_members_entry_id_source_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."source_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_cluster_members" ADD CONSTRAINT "topic_cluster_members_linked_to_source_entries_id_fk" FOREIGN KEY ("linked_to") REFERENCES "public"."source_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "topic_cluster_members_entry_unique" ON "topic_cluster_members" USING btree ("entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "topic_clusters_key_unique" ON "topic_clusters" USING btree ("cluster_key");--> statement-breakpoint
CREATE INDEX "topic_clusters_last_published_idx" ON "topic_clusters" USING btree ("last_published_at");