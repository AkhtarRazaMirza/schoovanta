CREATE TABLE "daily_payment_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"reconciliation_date" date NOT NULL,
	"payment_method_id" uuid NOT NULL,
	"statement_reference" varchar(120) NOT NULL,
	"statement_total_paise" integer NOT NULL,
	"system_payment_count" integer NOT NULL,
	"system_total_paise" integer NOT NULL,
	"variance_paise" integer NOT NULL,
	"status" varchar(20) DEFAULT 'variance' NOT NULL,
	"review_notes" varchar(1000),
	"created_by_user_id" uuid NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_payment_reconciliation_statement_total_nonnegative" CHECK ("daily_payment_reconciliations"."statement_total_paise" >= 0),
	CONSTRAINT "daily_payment_reconciliation_system_count_nonnegative" CHECK ("daily_payment_reconciliations"."system_payment_count" >= 0),
	CONSTRAINT "daily_payment_reconciliation_system_total_nonnegative" CHECK ("daily_payment_reconciliations"."system_total_paise" >= 0),
	CONSTRAINT "daily_payment_reconciliation_variance_check" CHECK ("daily_payment_reconciliations"."variance_paise" = "daily_payment_reconciliations"."statement_total_paise" - "daily_payment_reconciliations"."system_total_paise"),
	CONSTRAINT "daily_payment_reconciliation_status_check" CHECK ("daily_payment_reconciliations"."status" IN ('matched', 'variance', 'reviewed')),
	CONSTRAINT "daily_payment_reconciliation_review_check" CHECK (("daily_payment_reconciliations"."reviewed_at" IS NULL AND "daily_payment_reconciliations"."reviewed_by_user_id" IS NULL AND "daily_payment_reconciliations"."status" <> 'reviewed') OR ("daily_payment_reconciliations"."reviewed_at" IS NOT NULL AND "daily_payment_reconciliations"."reviewed_by_user_id" IS NOT NULL AND "daily_payment_reconciliations"."status" = 'reviewed'))
);
--> statement-breakpoint
ALTER TABLE "daily_payment_reconciliations" ADD CONSTRAINT "daily_payment_reconciliations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_payment_reconciliations" ADD CONSTRAINT "daily_payment_reconciliations_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_payment_reconciliations" ADD CONSTRAINT "daily_payment_reconciliation_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_payment_reconciliations" ADD CONSTRAINT "daily_payment_reconciliation_method_tenant_fk" FOREIGN KEY ("institution_id","payment_method_id") REFERENCES "public"."institution_payment_methods"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "daily_payment_reconciliation_statement_unique" ON "daily_payment_reconciliations" USING btree ("institution_id","reconciliation_date","payment_method_id","statement_reference");--> statement-breakpoint
CREATE UNIQUE INDEX "daily_payment_reconciliation_tenant_id_unique" ON "daily_payment_reconciliations" USING btree ("institution_id","id");--> statement-breakpoint
CREATE INDEX "daily_payment_reconciliation_date_idx" ON "daily_payment_reconciliations" USING btree ("institution_id","reconciliation_date","payment_method_id");--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_daily_payment_reconciliation_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Daily payment reconciliation snapshots cannot be deleted';
  END IF;

  IF OLD.status = 'reviewed' THEN
    RAISE EXCEPTION 'Reviewed payment reconciliations are immutable';
  END IF;

  IF NEW.institution_id IS DISTINCT FROM OLD.institution_id
    OR NEW.reconciliation_date IS DISTINCT FROM OLD.reconciliation_date
    OR NEW.payment_method_id IS DISTINCT FROM OLD.payment_method_id
    OR NEW.statement_reference IS DISTINCT FROM OLD.statement_reference
    OR NEW.statement_total_paise IS DISTINCT FROM OLD.statement_total_paise
    OR NEW.system_payment_count IS DISTINCT FROM OLD.system_payment_count
    OR NEW.system_total_paise IS DISTINCT FROM OLD.system_total_paise
    OR NEW.variance_paise IS DISTINCT FROM OLD.variance_paise
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Daily payment reconciliation snapshot details are immutable';
  END IF;

  IF OLD.status = 'matched' AND NEW.status <> 'matched' THEN
    RAISE EXCEPTION 'Matched payment reconciliations cannot be changed';
  END IF;
  IF OLD.status = 'variance' AND NEW.status NOT IN ('variance', 'reviewed') THEN
    RAISE EXCEPTION 'A variance can only remain open or be reviewed';
  END IF;
  IF NEW.status = 'reviewed' AND (NEW.reviewed_by_user_id IS NULL OR NEW.reviewed_at IS NULL OR NEW.review_notes IS NULL) THEN
    RAISE EXCEPTION 'A reviewed variance requires reviewer, timestamp and notes';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER daily_payment_reconciliation_mutation_guard
BEFORE UPDATE OR DELETE ON daily_payment_reconciliations
FOR EACH ROW EXECUTE FUNCTION guard_daily_payment_reconciliation_mutation();
