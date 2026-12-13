CREATE TABLE "script_fact_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"script_version" integer NOT NULL,
	"finding_id" text NOT NULL,
	"severity" text NOT NULL,
	"code" text NOT NULL,
	"decision" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"reviewer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "script_fact_reviews_finding" CHECK ("script_fact_reviews"."finding_id" ~ '^[0-9a-f]{16}$'),
	CONSTRAINT "script_fact_reviews_decision" CHECK (decision IN ('false_positive', 'will_fix', 'accepted')),
	CONSTRAINT "script_fact_reviews_severity" CHECK ("script_fact_reviews"."severity" IN ('issue', 'warning')),
	CONSTRAINT "script_fact_reviews_issue_not_accepted" CHECK (NOT ("script_fact_reviews"."severity" = 'issue' AND "script_fact_reviews"."decision" = 'accepted')),
	CONSTRAINT "script_fact_reviews_false_positive_reason" CHECK ("script_fact_reviews"."decision" <> 'false_positive' OR length(btrim("script_fact_reviews"."note")) >= 5),
	CONSTRAINT "script_fact_reviews_bounded" CHECK ("script_fact_reviews"."script_version" > 0 AND length("script_fact_reviews"."code") BETWEEN 1 AND 40 AND length("script_fact_reviews"."note") <= 1000 AND length(btrim("script_fact_reviews"."reviewer")) > 0 AND length("script_fact_reviews"."reviewer") <= 100)
);
--> statement-breakpoint
ALTER TABLE "script_fact_reviews" ADD CONSTRAINT "script_fact_reviews_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "script_fact_reviews_project_idx" ON "script_fact_reviews" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "bda_script_fact_reviews_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'script fact reviews are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "script_fact_reviews_append_only" BEFORE UPDATE OR DELETE ON "script_fact_reviews"
  FOR EACH ROW EXECUTE FUNCTION "bda_script_fact_reviews_immutable"();
