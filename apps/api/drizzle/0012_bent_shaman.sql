CREATE TYPE "public"."fee_plan_version_status" AS ENUM('draft', 'active', 'retired');--> statement-breakpoint
CREATE TABLE "fee_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"code" varchar(60) NOT NULL,
	"name" varchar(140) NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "fee_plan_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"fee_plan_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"status" "fee_plan_version_status" DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_plan_version_number_positive" CHECK ("fee_plan_versions"."version_number" > 0),
	CONSTRAINT "fee_plan_version_date_range_check" CHECK ("fee_plan_versions"."effective_to" IS NULL OR "fee_plan_versions"."effective_to" >= "fee_plan_versions"."effective_from")
);--> statement-breakpoint
CREATE TABLE "fee_plan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"fee_plan_version_id" uuid NOT NULL,
	"fee_category_id" uuid NOT NULL,
	"code" varchar(60) NOT NULL,
	"title" varchar(160) NOT NULL,
	"installment_number" integer DEFAULT 1 NOT NULL,
	"amount_paise" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"due_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_plan_item_amount_positive" CHECK ("fee_plan_items"."amount_paise" > 0),
	CONSTRAINT "fee_plan_item_installment_positive" CHECK ("fee_plan_items"."installment_number" > 0)
);--> statement-breakpoint
CREATE TABLE "fee_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"student_enrollment_id" uuid,
	"academic_session_id" uuid NOT NULL,
	"fee_plan_version_id" uuid NOT NULL,
	"assigned_by_user_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "fee_records" ADD COLUMN "fee_assignment_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_records" ADD COLUMN "fee_plan_item_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_records" ADD COLUMN "fee_plan_version_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_plan_code_unique" ON "fee_plans" USING btree ("institution_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_plan_tenant_id_unique" ON "fee_plans" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_plan_version_number_unique" ON "fee_plan_versions" USING btree ("institution_id","fee_plan_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_plan_version_tenant_id_unique" ON "fee_plan_versions" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_plan_version_tenant_id_plan_unique" ON "fee_plan_versions" USING btree ("institution_id","id","fee_plan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_plan_item_code_unique" ON "fee_plan_items" USING btree ("institution_id","fee_plan_version_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_plan_item_tenant_id_version_category_unique" ON "fee_plan_items" USING btree ("institution_id","id","fee_plan_version_id","fee_category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_plan_item_installment_unique" ON "fee_plan_items" USING btree ("institution_id","fee_plan_version_id","fee_category_id","installment_number");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_assignment_student_session_version_unique" ON "fee_assignments" USING btree ("institution_id","student_id","academic_session_id","fee_plan_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_assignment_tenant_id_student_session_version_unique" ON "fee_assignments" USING btree ("institution_id","id","student_id","academic_session_id","fee_plan_version_id");--> statement-breakpoint
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plan_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_plan_versions" ADD CONSTRAINT "fee_plan_version_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_plan_versions" ADD CONSTRAINT "fee_plan_version_plan_tenant_fk" FOREIGN KEY ("institution_id","fee_plan_id") REFERENCES "public"."fee_plans"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_plan_items" ADD CONSTRAINT "fee_plan_item_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_plan_items" ADD CONSTRAINT "fee_plan_item_version_tenant_fk" FOREIGN KEY ("institution_id","fee_plan_version_id") REFERENCES "public"."fee_plan_versions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_plan_items" ADD CONSTRAINT "fee_plan_item_category_tenant_fk" FOREIGN KEY ("institution_id","fee_category_id") REFERENCES "public"."fee_categories"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_assignments" ADD CONSTRAINT "fee_assignments_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_assignments" ADD CONSTRAINT "fee_assignment_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_assignments" ADD CONSTRAINT "fee_assignment_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_assignments" ADD CONSTRAINT "fee_assignment_enrollment_student_tenant_fk" FOREIGN KEY ("institution_id","student_enrollment_id","student_id") REFERENCES "public"."student_enrollments"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_assignments" ADD CONSTRAINT "fee_assignment_session_tenant_fk" FOREIGN KEY ("institution_id","academic_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_assignments" ADD CONSTRAINT "fee_assignment_plan_version_tenant_fk" FOREIGN KEY ("institution_id","fee_plan_version_id") REFERENCES "public"."fee_plan_versions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_records" ADD CONSTRAINT "fee_record_assignment_tenant_fk" FOREIGN KEY ("institution_id","fee_assignment_id","student_id","academic_session_id","fee_plan_version_id") REFERENCES "public"."fee_assignments"("institution_id","id","student_id","academic_session_id","fee_plan_version_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_records" ADD CONSTRAINT "fee_record_plan_item_tenant_fk" FOREIGN KEY ("institution_id","fee_plan_item_id","fee_plan_version_id","fee_category_id") REFERENCES "public"."fee_plan_items"("institution_id","id","fee_plan_version_id","fee_category_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_records" ADD CONSTRAINT "fee_record_plan_assignment_pair_check" CHECK (("fee_records"."fee_assignment_id" IS NULL AND "fee_records"."fee_plan_item_id" IS NULL AND "fee_records"."fee_plan_version_id" IS NULL) OR ("fee_records"."fee_assignment_id" IS NOT NULL AND "fee_records"."fee_plan_item_id" IS NOT NULL AND "fee_records"."fee_plan_version_id" IS NOT NULL));;