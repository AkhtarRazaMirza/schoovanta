CREATE TYPE "public"."academic_session_status" AS ENUM('planned', 'active', 'completed', 'archived');--> statement-breakpoint
CREATE TYPE "public"."attendance_session_status" AS ENUM('draft', 'submitted', 'reopened', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."attendance_status" AS ENUM('present', 'absent', 'leave', 'excused', 'half_day');--> statement-breakpoint
CREATE TYPE "public"."enrolment_status" AS ENUM('active', 'transferred', 'withdrawn', 'completed');--> statement-breakpoint
CREATE TYPE "public"."fee_record_status" AS ENUM('due', 'partially_paid', 'paid');--> statement-breakpoint
CREATE TYPE "public"."import_batch_status" AS ENUM('created', 'uploaded', 'validated', 'review_required', 'approved', 'committing', 'committed', 'rejected', 'cancelled', 'commit_failed');--> statement-breakpoint
CREATE TYPE "public"."institution_status" AS ENUM('active', 'suspended', 'archived');--> statement-breakpoint
CREATE TYPE "public"."membership_status" AS ENUM('invited', 'active', 'suspended', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."platform_role" AS ENUM('platform_owner', 'platform_administrator');--> statement-breakpoint
CREATE TYPE "public"."school_role" AS ENUM('school_owner', 'principal', 'school_administrator', 'accountant', 'teacher');--> statement-breakpoint
CREATE TYPE "public"."student_status" AS ENUM('active', 'inactive', 'withdrawn', 'graduated');--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(254) NOT NULL,
	"email_verified_at" timestamp with time zone,
	"password_hash" text,
	"full_name" varchar(160) NOT NULL,
	"phone" varchar(32),
	"is_active" boolean DEFAULT true NOT NULL,
	"mfa_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(128) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "institutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(180) NOT NULL,
	"slug" varchar(100) NOT NULL,
	"status" "institution_status" DEFAULT 'active' NOT NULL,
	"timezone" varchar(64) DEFAULT 'Asia/Kolkata' NOT NULL,
	"locale" varchar(20) DEFAULT 'en-IN' NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "institution_settings" (
	"institution_id" uuid PRIMARY KEY NOT NULL,
	"attendance_policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"calendar_policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "institution_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "membership_status" DEFAULT 'invited' NOT NULL,
	"joined_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "membership_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"role" "school_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "school_permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(120) NOT NULL,
	"description" text,
	"default_scope" varchar(32) DEFAULT 'institution' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_permission_scope_check" CHECK ("school_permissions"."default_scope" IN ('institution','assigned_class','financial','own_record','explicit_resource'))
);--> statement-breakpoint
CREATE TABLE "school_role_permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role" "school_role" NOT NULL,
	"permission_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "platform_role_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "platform_role" NOT NULL,
	"assigned_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "platform_permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(120) NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "platform_role_permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role" "platform_role" NOT NULL,
	"permission_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "platform_audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid,
	"institution_id" uuid,
	"support_access_grant_id" uuid,
	"action" varchar(120) NOT NULL,
	"target_type" varchar(100),
	"target_id" varchar(128),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_audit_support_grant_requires_institution_check" CHECK ("platform_audit_events"."support_access_grant_id" IS NULL OR "platform_audit_events"."institution_id" IS NOT NULL)
);--> statement-breakpoint
CREATE TABLE "support_access_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"approved_by_owner_user_id" uuid,
	"support_case_id" varchar(120) NOT NULL,
	"purpose" text NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"grant_version" integer DEFAULT 1 NOT NULL,
	"approved_at" timestamp with time zone,
	"starts_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"activated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_grant_status_check" CHECK ("support_access_grants"."status" IN ('pending','approved','rejected','active','expired','revoked','closed')),
	CONSTRAINT "support_grant_expiry_pair_check" CHECK (("support_access_grants"."starts_at" IS NULL AND "support_access_grants"."expires_at" IS NULL) OR ("support_access_grants"."starts_at" IS NOT NULL AND "support_access_grants"."expires_at" IS NOT NULL AND "support_access_grants"."expires_at" > "support_access_grants"."starts_at" AND "support_access_grants"."expires_at" <= "support_access_grants"."starts_at" + interval '120 minutes')),
	CONSTRAINT "support_grant_approval_fields_check" CHECK ("support_access_grants"."status" NOT IN ('approved','active','expired','closed') OR ("support_access_grants"."approved_by_owner_user_id" IS NOT NULL AND "support_access_grants"."approved_at" IS NOT NULL AND "support_access_grants"."starts_at" IS NOT NULL AND "support_access_grants"."expires_at" IS NOT NULL)),
	CONSTRAINT "support_grant_active_fields_check" CHECK ("support_access_grants"."status" <> 'active' OR "support_access_grants"."activated_at" IS NOT NULL),
	CONSTRAINT "support_grant_version_positive" CHECK ("support_access_grants"."grant_version" > 0)
);--> statement-breakpoint
CREATE TABLE "support_access_grant_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"support_access_grant_id" uuid NOT NULL,
	"resource_type" varchar(100) NOT NULL,
	"resource_id" varchar(128) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_grant_resource_no_wildcard_check" CHECK ("support_access_grant_resources"."resource_type" <> '*' AND "support_access_grant_resources"."resource_id" <> '*')
);--> statement-breakpoint
CREATE TABLE "support_access_action_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"support_access_grant_id" uuid NOT NULL,
	"resource_type" varchar(100) NOT NULL,
	"resource_id" varchar(128) NOT NULL,
	"action_code" varchar(120) NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"approved_by_owner_user_id" uuid,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"request_reason" text NOT NULL,
	"decision_reason" text,
	"approved_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"consumed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_action_approval_status_check" CHECK ("support_access_action_approvals"."status" IN ('pending','approved','rejected','consumed','expired','revoked')),
	CONSTRAINT "support_action_approval_decision_fields_check" CHECK ("support_access_action_approvals"."status" NOT IN ('approved','consumed') OR ("support_access_action_approvals"."approved_by_owner_user_id" IS NOT NULL AND "support_access_action_approvals"."approved_at" IS NOT NULL)),
	CONSTRAINT "support_action_approval_consumption_fields_check" CHECK ("support_access_action_approvals"."status" <> 'consumed' OR ("support_access_action_approvals"."consumed_at" IS NOT NULL AND "support_access_action_approvals"."consumed_by_user_id" IS NOT NULL))
);--> statement-breakpoint
CREATE TABLE "academic_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"status" "academic_session_status" DEFAULT 'planned' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academic_session_april_march_check" CHECK (extract(month from "academic_sessions"."starts_on") = 4 AND extract(day from "academic_sessions"."starts_on") = 1 AND "academic_sessions"."ends_on" = ("academic_sessions"."starts_on" + interval '1 year' - interval '1 day')::date)
);--> statement-breakpoint
CREATE TABLE "school_classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"sort_order" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_class_sort_order_nonnegative" CHECK ("school_classes"."sort_order" >= 0)
);--> statement-breakpoint
CREATE TABLE "class_offerings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"school_class_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"sections_enabled" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"school_class_id" uuid NOT NULL,
	"code" varchar(40) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "section_offerings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"class_offering_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"school_class_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"sections_enabled" boolean DEFAULT true NOT NULL,
	"label" varchar(40) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "section_offering_requires_sections_enabled" CHECK ("section_offerings"."sections_enabled" = true)
);--> statement-breakpoint
CREATE TABLE "students" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"admission_number" varchar(64),
	"full_name" varchar(180) NOT NULL,
	"date_of_birth" date,
	"admission_date" date NOT NULL,
	"status" "student_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "student_enrollments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"class_offering_id" uuid NOT NULL,
	"school_class_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"status" "enrolment_status" DEFAULT 'active' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_enrolment_date_range_check" CHECK ("student_enrollments"."ends_on" IS NULL OR "student_enrollments"."ends_on" >= "student_enrollments"."starts_on")
);--> statement-breakpoint
CREATE TABLE "student_placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"class_offering_id" uuid NOT NULL,
	"school_class_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"section_offering_id" uuid,
	"sections_enabled" boolean NOT NULL,
	"section_scope_key" uuid GENERATED ALWAYS AS (COALESCE(section_offering_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"approved_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_placement_section_mode_check" CHECK ("student_placements"."sections_enabled" = ("student_placements"."section_offering_id" IS NOT NULL)),
	CONSTRAINT "student_placement_date_range_check" CHECK ("student_placements"."ends_on" IS NULL OR "student_placements"."ends_on" >= "student_placements"."starts_on")
);--> statement-breakpoint
CREATE TABLE "section_transfer_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"school_class_id" uuid NOT NULL,
	"class_offering_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"current_placement_id" uuid NOT NULL,
	"current_section_offering_id" uuid NOT NULL,
	"requested_section_offering_id" uuid NOT NULL,
	"resulting_placement_id" uuid,
	"requested_by_user_id" uuid NOT NULL,
	"decision_by_user_id" uuid,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"request_reason" text,
	"decision_reason" text,
	"approved_effective_date" date,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "section_transfer_status_check" CHECK ("section_transfer_requests"."status" IN ('pending','approved','rejected','cancelled')),
	CONSTRAINT "section_transfer_different_destination_check" CHECK ("section_transfer_requests"."current_section_offering_id" <> "section_transfer_requests"."requested_section_offering_id"),
	CONSTRAINT "section_transfer_approval_fields_check" CHECK (("section_transfer_requests"."status" NOT IN ('approved','rejected')) OR ("section_transfer_requests"."decision_by_user_id" IS NOT NULL AND "section_transfer_requests"."decided_at" IS NOT NULL)),
	CONSTRAINT "section_transfer_approved_result_required" CHECK ("section_transfer_requests"."status" <> 'approved' OR ("section_transfer_requests"."approved_effective_date" IS NOT NULL AND "section_transfer_requests"."resulting_placement_id" IS NOT NULL))
);--> statement-breakpoint
CREATE TABLE "guardian_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"full_name" varchar(180) NOT NULL,
	"phone" varchar(32),
	"email" varchar(254),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "guardian_relationships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"guardian_contact_id" uuid NOT NULL,
	"relationship" varchar(60) NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"verified_at" timestamp with time zone,
	"verified_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"user_id" uuid,
	"full_name" varchar(180) NOT NULL,
	"designation" varchar(100),
	"department" varchar(100),
	"employment_status" varchar(24) DEFAULT 'active' NOT NULL,
	"phone" varchar(32),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "teacher_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"class_offering_id" uuid NOT NULL,
	"section_offering_id" uuid,
	"sections_enabled" boolean NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teacher_assignment_section_mode_check" CHECK ("teacher_assignments"."sections_enabled" = ("teacher_assignments"."section_offering_id" IS NOT NULL)),
	CONSTRAINT "teacher_assignment_date_range_check" CHECK ("teacher_assignments"."ends_on" IS NULL OR "teacher_assignments"."ends_on" >= "teacher_assignments"."starts_on")
);--> statement-breakpoint
CREATE TABLE "attendance_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"class_offering_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"school_class_id" uuid NOT NULL,
	"section_offering_id" uuid,
	"sections_enabled" boolean NOT NULL,
	"section_scope_key" uuid GENERATED ALWAYS AS (COALESCE(section_offering_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED NOT NULL,
	"attendance_date" date NOT NULL,
	"status" "attendance_session_status" DEFAULT 'draft' NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by_user_id" uuid,
	"reopened_at" timestamp with time zone,
	"reopened_by_user_id" uuid,
	"reopen_reason" varchar(1000),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_session_section_mode_check" CHECK ("attendance_sessions"."sections_enabled" = ("attendance_sessions"."section_offering_id" IS NOT NULL)),
	CONSTRAINT "attendance_submitted_fields_required" CHECK ("attendance_sessions"."status" <> 'submitted' OR ("attendance_sessions"."submitted_at" IS NOT NULL AND "attendance_sessions"."submitted_by_user_id" IS NOT NULL)),
	CONSTRAINT "attendance_reopen_reason_required" CHECK ("attendance_sessions"."status" <> 'reopened' OR ("attendance_sessions"."reopened_at" IS NOT NULL AND "attendance_sessions"."reopened_by_user_id" IS NOT NULL AND coalesce(length(trim("attendance_sessions"."reopen_reason")), 0) > 0))
);--> statement-breakpoint
CREATE TABLE "attendance_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"attendance_session_id" uuid NOT NULL,
	"student_placement_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"class_offering_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"section_offering_id" uuid,
	"section_scope_key" uuid GENERATED ALWAYS AS (COALESCE(section_offering_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED NOT NULL,
	"status" "attendance_status" NOT NULL,
	"is_late" boolean DEFAULT false NOT NULL,
	"marked_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_late_requires_present" CHECK (NOT "attendance_records"."is_late" OR "attendance_records"."status" = 'present')
);--> statement-breakpoint
CREATE TABLE "attendance_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"attendance_record_id" uuid NOT NULL,
	"previous_status" "attendance_status" NOT NULL,
	"new_status" "attendance_status" NOT NULL,
	"reason" text NOT NULL,
	"corrected_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "fee_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"code" varchar(60) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "institution_payment_methods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"code" varchar(60) NOT NULL,
	"name" varchar(100) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "fee_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"student_enrollment_id" uuid,
	"fee_category_id" uuid NOT NULL,
	"title" varchar(160) NOT NULL,
	"amount_paise" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"due_date" date,
	"status" "fee_record_status" DEFAULT 'due' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_record_amount_positive" CHECK ("fee_records"."amount_paise" > 0)
);--> statement-breakpoint
CREATE TABLE "fee_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"fee_record_id" uuid,
	"payment_method_id" uuid NOT NULL,
	"amount_paise" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"paid_on" date NOT NULL,
	"external_reference" varchar(120),
	"idempotency_key" varchar(128) NOT NULL,
	"request_fingerprint" varchar(128) NOT NULL,
	"notes" varchar(1000),
	"recorded_by_user_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_payment_amount_positive" CHECK ("fee_payments"."amount_paise" > 0)
);--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"uploaded_by_user_id" uuid NOT NULL,
	"approved_by_user_id" uuid,
	"status" "import_batch_status" DEFAULT 'created' NOT NULL,
	"template_version" varchar(40),
	"source_checksum" varchar(128),
	"total_rows" integer DEFAULT 0 NOT NULL,
	"validation_summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"uploaded_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"committed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "import_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"import_batch_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"raw_data" jsonb NOT NULL,
	"normalized_data" jsonb,
	"validation_errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"outcome" varchar(24),
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"action" varchar(120) NOT NULL,
	"resource_type" varchar(100) NOT NULL,
	"resource_id" varchar(128),
	"request_id" varchar(128),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS "btree_gist";--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_unique" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "session_token_hash_unique" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expiry_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "institutions_slug_lower_unique" ON "institutions" USING btree (lower("slug"));--> statement-breakpoint
CREATE UNIQUE INDEX "institution_membership_unique" ON "institution_memberships" USING btree ("institution_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "institution_membership_tenant_id_unique" ON "institution_memberships" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "membership_user_status_idx" ON "institution_memberships" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_role_unique" ON "membership_roles" USING btree ("institution_id","membership_id","role");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_role_tenant_id_unique" ON "membership_roles" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "school_permission_code_unique" ON "school_permissions" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "school_role_permission_unique" ON "school_role_permissions" USING btree ("role","permission_id");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_role_user_role_unique" ON "platform_role_assignments" USING btree ("user_id","role");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_permission_code_unique" ON "platform_permissions" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_role_permission_unique" ON "platform_role_permissions" USING btree ("role","permission_id");--> statement-breakpoint
CREATE INDEX "platform_audit_created_idx" ON "platform_audit_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "platform_audit_actor_idx" ON "platform_audit_events" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "platform_audit_tenant_created_idx" ON "platform_audit_events" USING btree ("institution_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "support_grant_tenant_id_unique" ON "support_access_grants" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "support_grant_tenant_expiry_idx" ON "support_access_grants" USING btree ("institution_id","expires_at");--> statement-breakpoint
CREATE INDEX "support_grant_recipient_status_idx" ON "support_access_grants" USING btree ("recipient_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "support_grant_resource_exact_scope_unique" ON "support_access_grant_resources" USING btree ("institution_id","support_access_grant_id","resource_type","resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "support_grant_resource_tenant_id_unique" ON "support_access_grant_resources" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "support_grant_resource_lookup_idx" ON "support_access_grant_resources" USING btree ("institution_id","resource_type","resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "support_action_approval_tenant_id_unique" ON "support_access_action_approvals" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "support_action_approval_grant_status_idx" ON "support_access_action_approvals" USING btree ("institution_id","support_access_grant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "academic_session_name_unique" ON "academic_sessions" USING btree ("institution_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "academic_session_tenant_id_unique" ON "academic_sessions" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "school_class_name_unique" ON "school_classes" USING btree ("institution_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "school_class_tenant_id_unique" ON "school_classes" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "class_offering_tenant_id_unique" ON "class_offerings" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "class_offering_tenant_class_session_unique" ON "class_offerings" USING btree ("institution_id","school_class_id","academic_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "class_offering_tenant_id_section_mode_unique" ON "class_offerings" USING btree ("institution_id","id","sections_enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "class_offering_tenant_id_class_session_unique" ON "class_offerings" USING btree ("institution_id","id","school_class_id","academic_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "section_code_unique" ON "sections" USING btree ("institution_id","school_class_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "section_tenant_id_class_unique" ON "sections" USING btree ("institution_id","id","school_class_id");--> statement-breakpoint
CREATE UNIQUE INDEX "section_offering_label_unique" ON "section_offerings" USING btree ("institution_id","school_class_id","academic_session_id","label");--> statement-breakpoint
CREATE UNIQUE INDEX "section_offering_tenant_id_unique" ON "section_offerings" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "section_offering_tenant_id_class_session_unique" ON "section_offerings" USING btree ("institution_id","id","school_class_id","academic_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "section_offering_tenant_id_class_unique" ON "section_offerings" USING btree ("institution_id","id","school_class_id");--> statement-breakpoint
CREATE UNIQUE INDEX "section_offering_tenant_id_class_offering_unique" ON "section_offerings" USING btree ("institution_id","id","class_offering_id");--> statement-breakpoint
CREATE UNIQUE INDEX "section_offering_transfer_scope_unique" ON "section_offerings" USING btree ("institution_id","id","class_offering_id","school_class_id","academic_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_admission_number_unique" ON "students" USING btree ("institution_id","admission_number");--> statement-breakpoint
CREATE UNIQUE INDEX "student_tenant_id_unique" ON "students" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_enrolment_student_session_unique" ON "student_enrollments" USING btree ("institution_id","student_id","academic_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_enrolment_tenant_id_unique" ON "student_enrollments" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_enrolment_tenant_id_student_unique" ON "student_enrollments" USING btree ("institution_id","id","student_id");--> statement-breakpoint
CREATE INDEX "student_enrolment_roster_idx" ON "student_enrollments" USING btree ("institution_id","class_offering_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "student_placement_tenant_id_unique" ON "student_placements" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_placement_tenant_id_class_unique" ON "student_placements" USING btree ("institution_id","id","school_class_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_placement_attendance_scope_unique" ON "student_placements" USING btree ("institution_id","id","class_offering_id","academic_session_id","student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_placement_section_scope_unique" ON "student_placements" USING btree ("institution_id","id","section_scope_key");--> statement-breakpoint
CREATE UNIQUE INDEX "student_placement_transfer_scope_unique" ON "student_placements" USING btree ("institution_id","id","student_id","class_offering_id","school_class_id","academic_session_id","section_offering_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_placement_one_current_per_session_unique" ON "student_placements" USING btree ("institution_id","student_id","academic_session_id") WHERE "student_placements"."ends_on" is null;--> statement-breakpoint
CREATE INDEX "student_placement_history_idx" ON "student_placements" USING btree ("institution_id","student_id","starts_on");--> statement-breakpoint
CREATE UNIQUE INDEX "section_transfer_tenant_id_unique" ON "section_transfer_requests" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "section_transfer_status_idx" ON "section_transfer_requests" USING btree ("institution_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "guardian_contact_tenant_id_unique" ON "guardian_contacts" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "guardian_relationship_unique" ON "guardian_relationships" USING btree ("institution_id","student_id","guardian_contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "guardian_relationship_tenant_id_unique" ON "guardian_relationships" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_tenant_id_unique" ON "staff" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_user_tenant_unique" ON "staff" USING btree ("institution_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "teacher_assignment_tenant_id_unique" ON "teacher_assignments" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "teacher_assignment_scope_idx" ON "teacher_assignments" USING btree ("institution_id","staff_id","class_offering_id","section_offering_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_session_tenant_id_unique" ON "attendance_sessions" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_session_attendance_scope_unique" ON "attendance_sessions" USING btree ("institution_id","id","class_offering_id","academic_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_session_section_scope_unique" ON "attendance_sessions" USING btree ("institution_id","id","section_scope_key");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_session_unsectioned_date_unique" ON "attendance_sessions" USING btree ("institution_id","class_offering_id","attendance_date") WHERE "attendance_sessions"."section_offering_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_session_sectioned_date_unique" ON "attendance_sessions" USING btree ("institution_id","section_offering_id","attendance_date") WHERE "attendance_sessions"."section_offering_id" is not null;--> statement-breakpoint
CREATE INDEX "attendance_date_idx" ON "attendance_sessions" USING btree ("institution_id","attendance_date");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_record_student_session_unique" ON "attendance_records" USING btree ("institution_id","attendance_session_id","student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_record_tenant_id_unique" ON "attendance_records" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_category_code_unique" ON "fee_categories" USING btree ("institution_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_category_tenant_id_unique" ON "fee_categories" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "institution_payment_method_code_unique" ON "institution_payment_methods" USING btree ("institution_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "institution_payment_method_tenant_id_unique" ON "institution_payment_methods" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_record_tenant_id_unique" ON "fee_records" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_record_tenant_id_student_unique" ON "fee_records" USING btree ("institution_id","id","student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_payment_tenant_idempotency_unique" ON "fee_payments" USING btree ("institution_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "fee_payment_student_date_idx" ON "fee_payments" USING btree ("institution_id","student_id","paid_on");--> statement-breakpoint
CREATE UNIQUE INDEX "import_batch_tenant_id_unique" ON "import_batches" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "import_batch_tenant_status_idx" ON "import_batches" USING btree ("institution_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "import_row_number_unique" ON "import_rows" USING btree ("institution_id","import_batch_id","row_number");--> statement-breakpoint
CREATE UNIQUE INDEX "import_row_tenant_id_unique" ON "import_rows" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "audit_tenant_created_idx" ON "audit_events" USING btree ("institution_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_tenant_actor_idx" ON "audit_events" USING btree ("institution_id","actor_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_tenant_id_unique" ON "audit_events" USING btree ("institution_id","id");--> statement-breakpoint
ALTER TABLE "student_placements"
ADD CONSTRAINT "student_placement_no_overlapping_dates"
EXCLUDE USING gist (
  "institution_id" WITH =,
  "student_id" WITH =,
  daterange("starts_on", "ends_on", '[]') WITH &&
);--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_settings" ADD CONSTRAINT "institution_settings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_memberships" ADD CONSTRAINT "institution_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_memberships" ADD CONSTRAINT "membership_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD CONSTRAINT "membership_role_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD CONSTRAINT "membership_role_membership_tenant_fk" FOREIGN KEY ("institution_id","membership_id") REFERENCES "public"."institution_memberships"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_role_permissions" ADD CONSTRAINT "school_role_permissions_permission_id_school_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."school_permissions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_role_assignments" ADD CONSTRAINT "platform_role_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_role_assignments" ADD CONSTRAINT "platform_role_assignments_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_role_permissions" ADD CONSTRAINT "platform_role_permissions_permission_id_platform_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."platform_permissions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_audit_events" ADD CONSTRAINT "platform_audit_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_audit_events" ADD CONSTRAINT "platform_audit_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_audit_events" ADD CONSTRAINT "platform_audit_support_grant_tenant_fk" FOREIGN KEY ("institution_id","support_access_grant_id") REFERENCES "public"."support_access_grants"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_grants" ADD CONSTRAINT "support_access_grants_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_grants" ADD CONSTRAINT "support_access_grants_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_grants" ADD CONSTRAINT "support_access_grants_approved_by_owner_user_id_users_id_fk" FOREIGN KEY ("approved_by_owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_grants" ADD CONSTRAINT "support_grant_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_grant_resources" ADD CONSTRAINT "support_grant_resource_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_grant_resources" ADD CONSTRAINT "support_grant_resource_grant_tenant_fk" FOREIGN KEY ("institution_id","support_access_grant_id") REFERENCES "public"."support_access_grants"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_action_approvals" ADD CONSTRAINT "support_access_action_approvals_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_action_approvals" ADD CONSTRAINT "support_access_action_approvals_approved_by_owner_user_id_users_id_fk" FOREIGN KEY ("approved_by_owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_action_approvals" ADD CONSTRAINT "support_access_action_approvals_consumed_by_user_id_users_id_fk" FOREIGN KEY ("consumed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_action_approvals" ADD CONSTRAINT "support_action_approval_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_action_approvals" ADD CONSTRAINT "support_action_approval_exact_resource_fk" FOREIGN KEY ("institution_id","support_access_grant_id","resource_type","resource_id") REFERENCES "public"."support_access_grant_resources"("institution_id","support_access_grant_id","resource_type","resource_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_session_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_classes" ADD CONSTRAINT "school_class_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_offerings" ADD CONSTRAINT "class_offering_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_offerings" ADD CONSTRAINT "class_offering_class_tenant_fk" FOREIGN KEY ("institution_id","school_class_id") REFERENCES "public"."school_classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_offerings" ADD CONSTRAINT "class_offering_session_tenant_fk" FOREIGN KEY ("institution_id","academic_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "section_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "section_class_tenant_fk" FOREIGN KEY ("institution_id","school_class_id") REFERENCES "public"."school_classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_offerings" ADD CONSTRAINT "section_offering_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_offerings" ADD CONSTRAINT "section_offering_section_mode_fk" FOREIGN KEY ("institution_id","class_offering_id","sections_enabled") REFERENCES "public"."class_offerings"("institution_id","id","sections_enabled") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_offerings" ADD CONSTRAINT "section_offering_class_offering_fk" FOREIGN KEY ("institution_id","class_offering_id","school_class_id","academic_session_id") REFERENCES "public"."class_offerings"("institution_id","id","school_class_id","academic_session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_offerings" ADD CONSTRAINT "section_offering_section_class_tenant_fk" FOREIGN KEY ("institution_id","section_id","school_class_id") REFERENCES "public"."sections"("institution_id","id","school_class_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_offerings" ADD CONSTRAINT "section_offering_class_tenant_fk" FOREIGN KEY ("institution_id","school_class_id") REFERENCES "public"."school_classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_offerings" ADD CONSTRAINT "section_offering_session_tenant_fk" FOREIGN KEY ("institution_id","academic_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "student_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrolment_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrolment_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrolment_class_offering_fk" FOREIGN KEY ("institution_id","class_offering_id","school_class_id","academic_session_id") REFERENCES "public"."class_offerings"("institution_id","id","school_class_id","academic_session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_placements" ADD CONSTRAINT "student_placements_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_placements" ADD CONSTRAINT "student_placement_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_placements" ADD CONSTRAINT "student_placement_enrolment_student_fk" FOREIGN KEY ("institution_id","student_enrollment_id","student_id") REFERENCES "public"."student_enrollments"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_placements" ADD CONSTRAINT "student_placement_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_placements" ADD CONSTRAINT "student_placement_section_mode_fk" FOREIGN KEY ("institution_id","class_offering_id","sections_enabled") REFERENCES "public"."class_offerings"("institution_id","id","sections_enabled") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_placements" ADD CONSTRAINT "student_placement_class_offering_fk" FOREIGN KEY ("institution_id","class_offering_id","school_class_id","academic_session_id") REFERENCES "public"."class_offerings"("institution_id","id","school_class_id","academic_session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_placements" ADD CONSTRAINT "student_placement_section_offering_fk" FOREIGN KEY ("institution_id","section_offering_id","school_class_id","academic_session_id") REFERENCES "public"."section_offerings"("institution_id","id","school_class_id","academic_session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_transfer_requests" ADD CONSTRAINT "section_transfer_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_transfer_requests" ADD CONSTRAINT "section_transfer_requests_decision_by_user_id_users_id_fk" FOREIGN KEY ("decision_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_transfer_requests" ADD CONSTRAINT "section_transfer_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_transfer_requests" ADD CONSTRAINT "section_transfer_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_transfer_requests" ADD CONSTRAINT "section_transfer_current_placement_scope_fk" FOREIGN KEY ("institution_id","current_placement_id","student_id","class_offering_id","school_class_id","academic_session_id","current_section_offering_id") REFERENCES "public"."student_placements"("institution_id","id","student_id","class_offering_id","school_class_id","academic_session_id","section_offering_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_transfer_requests" ADD CONSTRAINT "section_transfer_destination_scope_fk" FOREIGN KEY ("institution_id","requested_section_offering_id","class_offering_id","school_class_id","academic_session_id") REFERENCES "public"."section_offerings"("institution_id","id","class_offering_id","school_class_id","academic_session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_transfer_requests" ADD CONSTRAINT "section_transfer_result_placement_scope_fk" FOREIGN KEY ("institution_id","resulting_placement_id","student_id","class_offering_id","school_class_id","academic_session_id","requested_section_offering_id") REFERENCES "public"."student_placements"("institution_id","id","student_id","class_offering_id","school_class_id","academic_session_id","section_offering_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardian_contacts" ADD CONSTRAINT "guardian_contact_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardian_relationships" ADD CONSTRAINT "guardian_relationships_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardian_relationships" ADD CONSTRAINT "guardian_relationship_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardian_relationships" ADD CONSTRAINT "guardian_relationship_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardian_relationships" ADD CONSTRAINT "guardian_relationship_contact_tenant_fk" FOREIGN KEY ("institution_id","guardian_contact_id") REFERENCES "public"."guardian_contacts"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignment_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignment_staff_tenant_fk" FOREIGN KEY ("institution_id","staff_id") REFERENCES "public"."staff"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignment_section_mode_fk" FOREIGN KEY ("institution_id","class_offering_id","sections_enabled") REFERENCES "public"."class_offerings"("institution_id","id","sections_enabled") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignment_class_offering_fk" FOREIGN KEY ("institution_id","class_offering_id") REFERENCES "public"."class_offerings"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignment_section_class_offering_fk" FOREIGN KEY ("institution_id","section_offering_id","class_offering_id") REFERENCES "public"."section_offerings"("institution_id","id","class_offering_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_reopened_by_user_id_users_id_fk" FOREIGN KEY ("reopened_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_session_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_session_section_mode_fk" FOREIGN KEY ("institution_id","class_offering_id","sections_enabled") REFERENCES "public"."class_offerings"("institution_id","id","sections_enabled") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_session_class_offering_fk" FOREIGN KEY ("institution_id","class_offering_id","school_class_id","academic_session_id") REFERENCES "public"."class_offerings"("institution_id","id","school_class_id","academic_session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_session_section_scope_fk" FOREIGN KEY ("institution_id","section_offering_id","school_class_id","academic_session_id") REFERENCES "public"."section_offerings"("institution_id","id","school_class_id","academic_session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_session_academic_tenant_fk" FOREIGN KEY ("institution_id","academic_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_session_class_tenant_fk" FOREIGN KEY ("institution_id","school_class_id") REFERENCES "public"."school_classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_marked_by_user_id_users_id_fk" FOREIGN KEY ("marked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_session_scope_fk" FOREIGN KEY ("institution_id","attendance_session_id","class_offering_id","academic_session_id") REFERENCES "public"."attendance_sessions"("institution_id","id","class_offering_id","academic_session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_placement_scope_fk" FOREIGN KEY ("institution_id","student_placement_id","class_offering_id","academic_session_id","student_id") REFERENCES "public"."student_placements"("institution_id","id","class_offering_id","academic_session_id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_session_section_scope_fk" FOREIGN KEY ("institution_id","attendance_session_id","section_scope_key") REFERENCES "public"."attendance_sessions"("institution_id","id","section_scope_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_placement_section_scope_fk" FOREIGN KEY ("institution_id","student_placement_id","section_scope_key") REFERENCES "public"."student_placements"("institution_id","id","section_scope_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_corrected_by_user_id_users_id_fk" FOREIGN KEY ("corrected_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_correction_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_correction_record_tenant_fk" FOREIGN KEY ("institution_id","attendance_record_id") REFERENCES "public"."attendance_records"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_categories" ADD CONSTRAINT "fee_category_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_payment_methods" ADD CONSTRAINT "institution_payment_method_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_records" ADD CONSTRAINT "fee_record_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_records" ADD CONSTRAINT "fee_record_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_records" ADD CONSTRAINT "fee_record_enrolment_student_tenant_fk" FOREIGN KEY ("institution_id","student_enrollment_id","student_id") REFERENCES "public"."student_enrollments"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_records" ADD CONSTRAINT "fee_record_category_tenant_fk" FOREIGN KEY ("institution_id","fee_category_id") REFERENCES "public"."fee_categories"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payment_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payment_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payment_fee_record_student_tenant_fk" FOREIGN KEY ("institution_id","fee_record_id","student_id") REFERENCES "public"."fee_records"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payment_method_tenant_fk" FOREIGN KEY ("institution_id","payment_method_id") REFERENCES "public"."institution_payment_methods"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batch_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_row_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_row_batch_tenant_fk" FOREIGN KEY ("institution_id","import_batch_id") REFERENCES "public"."import_batches"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_event_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;
