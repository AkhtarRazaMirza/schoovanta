ALTER TABLE "import_batches" ALTER COLUMN "academic_session_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "student_tenant_name_idx" ON "students" USING btree ("institution_id","full_name");--> statement-breakpoint
CREATE INDEX "student_enrolment_session_roster_idx" ON "student_enrollments" USING btree ("institution_id","academic_session_id","status","student_id");--> statement-breakpoint
CREATE INDEX "student_placement_attendance_lookup_idx" ON "student_placements" USING btree ("institution_id","class_offering_id","academic_session_id","section_offering_id","starts_on","ends_on");--> statement-breakpoint
CREATE INDEX "fee_record_student_due_date_idx" ON "fee_records" USING btree ("institution_id","student_id","due_date","created_at");--> statement-breakpoint
CREATE INDEX "fee_payment_reconciliation_daily_idx" ON "fee_payments" USING btree ("institution_id","paid_on","payment_method_id","status");--> statement-breakpoint
CREATE INDEX "financial_period_open_date_lookup_idx" ON "financial_periods" USING btree ("institution_id","status","starts_on","ends_on");