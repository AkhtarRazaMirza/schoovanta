CREATE TYPE "public"."fee_payment_status" AS ENUM('pending_verification', 'posted', 'reversed', 'returned');--> statement-breakpoint
CREATE TYPE "public"."financial_event_type" AS ENUM('charge_posted', 'concession_posted', 'payment_posted', 'payment_allocation_posted', 'allocation_reversed', 'charge_adjustment', 'payment_reversed', 'refund_paid', 'cheque_returned');--> statement-breakpoint
CREATE TYPE "public"."financial_ledger_direction" AS ENUM('debit', 'credit');--> statement-breakpoint
CREATE TYPE "public"."financial_period_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TYPE "public"."receipt_status" AS ENUM('issued', 'void');--> statement-breakpoint
CREATE TYPE "public"."refund_status" AS ENUM('requested', 'approved', 'paid', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TABLE "financial_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"code" varchar(32) NOT NULL,
	"name" varchar(100) NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"status" "financial_period_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_period_date_range_check" CHECK ("financial_periods"."ends_on" >= "financial_periods"."starts_on")
);--> statement-breakpoint
CREATE TABLE "financial_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"student_enrollment_id" uuid,
	"academic_session_id" uuid NOT NULL,
	"event_type" "financial_event_type" NOT NULL,
	"amount_paise" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"effective_date" date NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source_resource_type" varchar(80) NOT NULL,
	"source_resource_id" varchar(128) NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"approved_by_user_id" uuid,
	"reason" varchar(1000),
	"reference" varchar(160),
	"idempotency_key" varchar(128) NOT NULL,
	"request_id" varchar(128),
	"reverses_event_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_event_amount_positive" CHECK ("financial_events"."amount_paise" > 0),
	CONSTRAINT "financial_event_reversal_reference_check" CHECK (("financial_events"."event_type" IN ('allocation_reversed', 'payment_reversed') AND "financial_events"."reverses_event_id" IS NOT NULL) OR ("financial_events"."event_type" NOT IN ('allocation_reversed', 'payment_reversed') AND "financial_events"."reverses_event_id" IS NULL))
);--> statement-breakpoint
CREATE TABLE "financial_ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"financial_event_id" uuid NOT NULL,
	"effective_date" date NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" varchar(3) NOT NULL,
	"amount_paise" integer NOT NULL,
	"direction" "financial_ledger_direction" NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_ledger_amount_positive" CHECK ("financial_ledger_entries"."amount_paise" > 0)
);--> statement-breakpoint
CREATE TABLE "payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"fee_record_id" uuid NOT NULL,
	"financial_event_id" uuid NOT NULL,
	"amount_paise" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_allocation_amount_positive" CHECK ("payment_allocations"."amount_paise" > 0)
);--> statement-breakpoint
CREATE TABLE "payment_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"amount_paise" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"status" "refund_status" DEFAULT 'requested' NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"approved_by_user_id" uuid,
	"paid_by_user_id" uuid,
	"financial_event_id" uuid,
	"reason" varchar(1000) NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	"paid_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_refund_amount_positive" CHECK ("payment_refunds"."amount_paise" > 0),
	CONSTRAINT "payment_refund_paid_event_check" CHECK (("payment_refunds"."status" = 'paid' AND "payment_refunds"."financial_event_id" IS NOT NULL AND "payment_refunds"."paid_on" IS NOT NULL AND "payment_refunds"."paid_by_user_id" IS NOT NULL) OR ("payment_refunds"."status" <> 'paid' AND "payment_refunds"."financial_event_id" IS NULL)),
	CONSTRAINT "payment_refund_approval_check" CHECK ("payment_refunds"."status" NOT IN ('approved', 'paid') OR ("payment_refunds"."approved_by_user_id" IS NOT NULL AND "payment_refunds"."approved_at" IS NOT NULL))
);--> statement-breakpoint
CREATE TABLE "receipt_sequences" (
	"institution_id" uuid NOT NULL,
	"period_code" varchar(32) NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_sequence_next_number_positive" CHECK ("receipt_sequences"."next_number" > 0)
);--> statement-breakpoint
CREATE TABLE "payment_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"period_code" varchar(32) NOT NULL,
	"receipt_number" varchar(64) NOT NULL,
	"issued_on" date NOT NULL,
	"status" "receipt_status" DEFAULT 'issued' NOT NULL,
	"voided_at" timestamp with time zone,
	"void_reason" varchar(500),
	"replaces_receipt_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_receipt_void_state_check" CHECK (("payment_receipts"."status" = 'void' AND "payment_receipts"."voided_at" IS NOT NULL AND "payment_receipts"."void_reason" IS NOT NULL) OR ("payment_receipts"."status" = 'issued' AND "payment_receipts"."voided_at" IS NULL AND "payment_receipts"."void_reason" IS NULL))
);--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "academic_session_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "status" "fee_payment_status" DEFAULT 'posted' NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "financial_event_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "verified_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "financial_period_code_unique" ON "financial_periods" USING btree ("institution_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_period_tenant_id_unique" ON "financial_periods" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_event_tenant_id_unique" ON "financial_events" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_event_tenant_id_student_unique" ON "financial_events" USING btree ("institution_id","id","student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_event_idempotency_unique" ON "financial_events" USING btree ("institution_id","actor_user_id","event_type","idempotency_key");--> statement-breakpoint
CREATE INDEX "financial_event_student_date_idx" ON "financial_events" USING btree ("institution_id","student_id","effective_date");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_ledger_tenant_id_unique" ON "financial_ledger_entries" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "financial_ledger_student_session_date_idx" ON "financial_ledger_entries" USING btree ("institution_id","student_id","academic_session_id","effective_date");--> statement-breakpoint
CREATE INDEX "financial_ledger_event_idx" ON "financial_ledger_entries" USING btree ("institution_id","financial_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_allocation_event_unique" ON "payment_allocations" USING btree ("institution_id","financial_event_id");--> statement-breakpoint
CREATE INDEX "payment_allocation_payment_idx" ON "payment_allocations" USING btree ("institution_id","payment_id");--> statement-breakpoint
CREATE INDEX "payment_allocation_charge_idx" ON "payment_allocations" USING btree ("institution_id","fee_record_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_refund_event_unique" ON "payment_refunds" USING btree ("institution_id","financial_event_id");--> statement-breakpoint
CREATE INDEX "payment_refund_payment_status_idx" ON "payment_refunds" USING btree ("institution_id","payment_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_sequence_scope_unique" ON "receipt_sequences" USING btree ("institution_id","period_code");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_receipt_number_unique" ON "payment_receipts" USING btree ("institution_id","period_code","receipt_number");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_receipt_tenant_id_unique" ON "payment_receipts" USING btree ("institution_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_receipt_replacement_unique" ON "payment_receipts" USING btree ("institution_id","replaces_receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_payment_tenant_id_student_unique" ON "fee_payments" USING btree ("institution_id","id","student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_payment_tenant_id_unique" ON "fee_payments" USING btree ("institution_id","id");--> statement-breakpoint
ALTER TABLE "financial_periods" ADD CONSTRAINT "financial_period_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_events_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_event_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_event_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_event_enrollment_student_tenant_fk" FOREIGN KEY ("institution_id","student_enrollment_id","student_id") REFERENCES "public"."student_enrollments"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_event_session_tenant_fk" FOREIGN KEY ("institution_id","academic_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_event_reversal_tenant_fk" FOREIGN KEY ("institution_id","reverses_event_id") REFERENCES "public"."financial_events"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_ledger_entries" ADD CONSTRAINT "financial_ledger_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_ledger_entries" ADD CONSTRAINT "financial_ledger_student_tenant_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_ledger_entries" ADD CONSTRAINT "financial_ledger_session_tenant_fk" FOREIGN KEY ("institution_id","academic_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_ledger_entries" ADD CONSTRAINT "financial_ledger_event_student_tenant_fk" FOREIGN KEY ("institution_id","financial_event_id","student_id") REFERENCES "public"."financial_events"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocation_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocation_payment_student_tenant_fk" FOREIGN KEY ("institution_id","payment_id","student_id") REFERENCES "public"."fee_payments"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocation_charge_student_tenant_fk" FOREIGN KEY ("institution_id","fee_record_id","student_id") REFERENCES "public"."fee_records"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocation_event_student_tenant_fk" FOREIGN KEY ("institution_id","financial_event_id","student_id") REFERENCES "public"."financial_events"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_paid_by_user_id_users_id_fk" FOREIGN KEY ("paid_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refund_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refund_payment_student_tenant_fk" FOREIGN KEY ("institution_id","payment_id","student_id") REFERENCES "public"."fee_payments"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refund_event_student_tenant_fk" FOREIGN KEY ("institution_id","financial_event_id","student_id") REFERENCES "public"."financial_events"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_sequences" ADD CONSTRAINT "receipt_sequence_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipt_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipt_payment_tenant_fk" FOREIGN KEY ("institution_id","payment_id") REFERENCES "public"."fee_payments"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipt_replacement_tenant_fk" FOREIGN KEY ("institution_id","replaces_receipt_id") REFERENCES "public"."payment_receipts"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payment_session_tenant_fk" FOREIGN KEY ("institution_id","academic_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payment_event_student_tenant_fk" FOREIGN KEY ("institution_id","financial_event_id","student_id") REFERENCES "public"."financial_events"("institution_id","id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payment_posted_event_check" CHECK (("fee_payments"."status" = 'pending_verification' AND "fee_payments"."financial_event_id" IS NULL) OR ("fee_payments"."status" <> 'pending_verification' AND "fee_payments"."financial_event_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payment_verification_check" CHECK ("fee_payments"."verified_at" IS NULL OR "fee_payments"."verified_by_user_id" IS NOT NULL);
