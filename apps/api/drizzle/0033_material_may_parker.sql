CREATE TABLE "school_registration_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_name" varchar(180) NOT NULL,
	"owner_name" varchar(160) NOT NULL,
	"owner_email" varchar(254) NOT NULL,
	"second_owner_email" varchar(254),
	"phone" varchar(32) NOT NULL,
	"location" varchar(240) NOT NULL,
	"message" varchar(1200),
	"status" varchar(24) DEFAULT 'pending' NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"rejection_reason" varchar(500),
	"institution_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_registration_request_status_check" CHECK ("school_registration_requests"."status" IN ('pending', 'under_review', 'approved', 'rejected')),
	CONSTRAINT "school_registration_request_distinct_owners_check" CHECK ("school_registration_requests"."second_owner_email" IS NULL OR lower("school_registration_requests"."second_owner_email") <> lower("school_registration_requests"."owner_email"))
);
--> statement-breakpoint
ALTER TABLE "school_registration_requests" ADD CONSTRAINT "school_registration_requests_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_registration_requests" ADD CONSTRAINT "school_registration_requests_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "school_registration_request_status_created_idx" ON "school_registration_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "school_registration_request_owner_email_idx" ON "school_registration_requests" USING btree (lower("owner_email"));