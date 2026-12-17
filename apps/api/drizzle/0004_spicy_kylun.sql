ALTER TABLE "financial_events" ADD COLUMN "financial_period_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_event_period_tenant_fk" FOREIGN KEY ("institution_id","financial_period_id") REFERENCES "public"."financial_periods"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE OR REPLACE FUNCTION reject_financial_record_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Posted financial records are append-only'
    USING ERRCODE = '55000';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER financial_events_append_only
BEFORE UPDATE OR DELETE ON financial_events
FOR EACH ROW EXECUTE FUNCTION reject_financial_record_mutation();
--> statement-breakpoint
CREATE TRIGGER financial_ledger_entries_append_only
BEFORE UPDATE OR DELETE ON financial_ledger_entries
FOR EACH ROW EXECUTE FUNCTION reject_financial_record_mutation();
--> statement-breakpoint
CREATE TRIGGER payment_allocations_append_only
BEFORE UPDATE OR DELETE ON payment_allocations
FOR EACH ROW EXECUTE FUNCTION reject_financial_record_mutation();
--> statement-breakpoint
CREATE TRIGGER payment_allocation_reversals_append_only
BEFORE UPDATE OR DELETE ON payment_allocation_reversals
FOR EACH ROW EXECUTE FUNCTION reject_financial_record_mutation();
--> statement-breakpoint
CREATE TRIGGER payment_receipts_append_only
BEFORE UPDATE OR DELETE ON payment_receipts
FOR EACH ROW EXECUTE FUNCTION reject_financial_record_mutation();
--> statement-breakpoint
CREATE TRIGGER payment_receipt_voids_append_only
BEFORE UPDATE OR DELETE ON payment_receipt_voids
FOR EACH ROW EXECUTE FUNCTION reject_financial_record_mutation();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_financial_event_period_and_reversal()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  period_status financial_period_status;
  period_start date;
  period_end date;
  original_event financial_events%ROWTYPE;
  already_reversed integer;
  active_allocated integer;
  paid_refunds integer;
  v_payment_id uuid;
  v_allocation_id uuid;
  allocation_amount integer;
  already_allocated_reversed integer;
BEGIN
  SELECT status, starts_on, ends_on
    INTO period_status, period_start, period_end
    FROM financial_periods
    WHERE institution_id = NEW.institution_id
      AND id = NEW.financial_period_id
    FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Financial period does not exist for this institution';
  END IF;
  IF period_status <> 'open' THEN
    RAISE EXCEPTION 'Financial period is closed';
  END IF;
  IF NEW.effective_date < period_start OR NEW.effective_date > period_end THEN
    RAISE EXCEPTION 'Financial event date is outside the selected financial period';
  END IF;

  IF NEW.event_type IN ('payment_reversed', 'cheque_returned') THEN
    SELECT * INTO original_event
      FROM financial_events
      WHERE institution_id = NEW.institution_id
        AND id = NEW.reverses_event_id
      FOR UPDATE;
    IF NOT FOUND OR original_event.event_type <> 'payment_posted' THEN
      RAISE EXCEPTION 'Payment reversal must reference a posted payment event';
    END IF;
    IF NEW.student_id <> original_event.student_id
      OR NEW.currency <> original_event.currency
      OR NEW.academic_session_id <> original_event.academic_session_id THEN
      RAISE EXCEPTION 'Payment reversal must retain the original student, currency and academic session';
    END IF;
    SELECT id INTO v_payment_id
      FROM fee_payments
      WHERE institution_id = NEW.institution_id
        AND financial_event_id = original_event.id
      FOR UPDATE;
    IF v_payment_id IS NULL THEN
      RAISE EXCEPTION 'Original payment event is not linked to a payment';
    END IF;
    IF NEW.source_resource_type <> 'fee_payment' OR NEW.source_resource_id <> v_payment_id::text THEN
      RAISE EXCEPTION 'Payment reversal source must reference the original payment row';
    END IF;
    SELECT COALESCE(sum(a.amount_paise - COALESCE(r.amount_paise, 0)), 0)::integer
      INTO active_allocated
      FROM payment_allocations a
      LEFT JOIN (
        SELECT allocation_id, sum(amount_paise)::integer AS amount_paise
        FROM payment_allocation_reversals
        GROUP BY allocation_id
      ) r ON r.allocation_id = a.id
      WHERE a.institution_id = NEW.institution_id
        AND a.payment_id = v_payment_id;
    IF active_allocated <> 0 THEN
      RAISE EXCEPTION 'Reverse active payment allocations before reversing a payment';
    END IF;
    SELECT COALESCE(sum(amount_paise), 0)::integer INTO already_reversed
      FROM financial_events
      WHERE institution_id = NEW.institution_id
        AND reverses_event_id = original_event.id;
    SELECT COALESCE(sum(amount_paise), 0)::integer INTO paid_refunds
      FROM payment_refunds
      WHERE institution_id = NEW.institution_id
        AND payment_id = v_payment_id
        AND status = 'paid';
    IF NEW.amount_paise > original_event.amount_paise - already_reversed - paid_refunds THEN
      RAISE EXCEPTION 'Payment reversal exceeds the remaining refundable payment value';
    END IF;
  ELSIF NEW.event_type = 'allocation_reversed' THEN
    SELECT * INTO original_event
      FROM financial_events
      WHERE institution_id = NEW.institution_id
        AND id = NEW.reverses_event_id
      FOR UPDATE;
    IF NOT FOUND OR original_event.event_type <> 'payment_allocation_posted' THEN
      RAISE EXCEPTION 'Allocation reversal must reference a posted allocation event';
    END IF;
    IF NEW.student_id <> original_event.student_id
      OR NEW.currency <> original_event.currency
      OR NEW.academic_session_id <> original_event.academic_session_id THEN
      RAISE EXCEPTION 'Allocation reversal must retain the original student, currency and academic session';
    END IF;
    SELECT id, amount_paise INTO v_allocation_id, allocation_amount
      FROM payment_allocations
      WHERE institution_id = NEW.institution_id
        AND financial_event_id = original_event.id
      FOR UPDATE;
    IF v_allocation_id IS NULL THEN
      RAISE EXCEPTION 'Original allocation event is not linked to an allocation';
    END IF;
    SELECT COALESCE(sum(amount_paise), 0)::integer INTO already_allocated_reversed
      FROM payment_allocation_reversals
      WHERE institution_id = NEW.institution_id
        AND allocation_id = v_allocation_id;
    IF NEW.amount_paise > allocation_amount - already_allocated_reversed THEN
      RAISE EXCEPTION 'Allocation reversal exceeds the active allocation amount';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER financial_event_period_and_reversal_guard
BEFORE INSERT ON financial_events
FOR EACH ROW EXECUTE FUNCTION guard_financial_event_period_and_reversal();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_payment_allocation_amounts()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  payment_row fee_payments%ROWTYPE;
  charge_row fee_records%ROWTYPE;
  allocation_event financial_events%ROWTYPE;
  payment_net integer;
  allocated_total integer;
  payment_reversed_total integer;
  allocation_reversed_total integer;
  paid_refund_total integer;
  charge_allocated integer;
  charge_reversed integer;
  charge_net integer;
BEGIN
  SELECT * INTO payment_row
    FROM fee_payments
    WHERE institution_id = NEW.institution_id AND id = NEW.payment_id
    FOR UPDATE;
  IF NOT FOUND OR payment_row.status <> 'posted' THEN
    RAISE EXCEPTION 'Only posted payments can be allocated';
  END IF;
  SELECT * INTO charge_row
    FROM fee_records
    WHERE institution_id = NEW.institution_id AND id = NEW.fee_record_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fee charge does not exist in this institution';
  END IF;
  IF payment_row.student_id <> NEW.student_id OR charge_row.student_id <> NEW.student_id THEN
    RAISE EXCEPTION 'Payment and fee charge must belong to the same student';
  END IF;
  IF payment_row.currency <> NEW.currency OR charge_row.currency <> NEW.currency THEN
    RAISE EXCEPTION 'Payment, charge and allocation currencies must match';
  END IF;

  SELECT * INTO allocation_event
    FROM financial_events
    WHERE institution_id = NEW.institution_id AND id = NEW.financial_event_id;
  IF NOT FOUND
    OR allocation_event.event_type <> 'payment_allocation_posted'
    OR allocation_event.source_resource_type <> 'payment_allocation'
    OR allocation_event.source_resource_id <> NEW.id::text
    OR allocation_event.student_id <> NEW.student_id
    OR allocation_event.amount_paise <> NEW.amount_paise
    OR allocation_event.currency <> NEW.currency THEN
    RAISE EXCEPTION 'Allocation must link to a matching payment-allocation event';
  END IF;

  SELECT amount_paise INTO payment_net
    FROM financial_events
    WHERE institution_id = NEW.institution_id
      AND id = payment_row.financial_event_id
      AND event_type = 'payment_posted'
    FOR UPDATE;
  IF payment_net IS NULL THEN
    RAISE EXCEPTION 'Payment must link to its posted payment event';
  END IF;
  SELECT COALESCE(sum(amount_paise), 0)::integer INTO payment_reversed_total
    FROM financial_events
    WHERE institution_id = NEW.institution_id
      AND reverses_event_id = payment_row.financial_event_id;
  SELECT COALESCE(sum(amount_paise), 0)::integer INTO paid_refund_total
    FROM payment_refunds
    WHERE institution_id = NEW.institution_id
      AND payment_id = NEW.payment_id
      AND status = 'paid';
  SELECT COALESCE(sum(a.amount_paise), 0)::integer INTO allocated_total
    FROM payment_allocations a
    WHERE a.institution_id = NEW.institution_id AND a.payment_id = NEW.payment_id;
  SELECT COALESCE(sum(r.amount_paise), 0)::integer INTO allocation_reversed_total
    FROM payment_allocation_reversals r
    JOIN payment_allocations a ON a.institution_id = r.institution_id AND a.id = r.allocation_id
    WHERE a.institution_id = NEW.institution_id AND a.payment_id = NEW.payment_id;
  IF allocated_total - allocation_reversed_total + NEW.amount_paise
    > payment_net - paid_refund_total - payment_reversed_total THEN
    RAISE EXCEPTION 'Payment allocations exceed its remaining posted value';
  END IF;

  SELECT COALESCE(sum(
    CASE WHEN l.direction = 'debit' THEN l.amount_paise ELSE -l.amount_paise END
  ), 0)::integer INTO charge_net
    FROM financial_ledger_entries l
    JOIN financial_events e
      ON e.institution_id = l.institution_id AND e.id = l.financial_event_id
    WHERE e.institution_id = NEW.institution_id
      AND e.source_resource_type = 'fee_record'
      AND e.source_resource_id = NEW.fee_record_id::text;
  SELECT COALESCE(sum(a.amount_paise), 0)::integer INTO charge_allocated
    FROM payment_allocations a
    WHERE a.institution_id = NEW.institution_id AND a.fee_record_id = NEW.fee_record_id;
  SELECT COALESCE(sum(r.amount_paise), 0)::integer INTO charge_reversed
    FROM payment_allocation_reversals r
    JOIN payment_allocations a ON a.institution_id = r.institution_id AND a.id = r.allocation_id
    WHERE a.institution_id = NEW.institution_id AND a.fee_record_id = NEW.fee_record_id;
  IF charge_net <= 0 OR charge_allocated - charge_reversed + NEW.amount_paise > charge_net THEN
    RAISE EXCEPTION 'Active allocations exceed the net posted charge balance';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_allocation_amount_guard
BEFORE INSERT ON payment_allocations
FOR EACH ROW EXECUTE FUNCTION guard_payment_allocation_amounts();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_payment_allocation_reversal_amount()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  allocation_row payment_allocations%ROWTYPE;
  reversal_event financial_events%ROWTYPE;
  reversed_total integer;
BEGIN
  SELECT * INTO allocation_row
    FROM payment_allocations
    WHERE institution_id = NEW.institution_id AND id = NEW.allocation_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment allocation does not exist';
  END IF;
  SELECT * INTO reversal_event
    FROM financial_events
    WHERE institution_id = NEW.institution_id AND id = NEW.financial_event_id;
  IF NOT FOUND
    OR reversal_event.event_type <> 'allocation_reversed'
    OR reversal_event.source_resource_type <> 'payment_allocation_reversal'
    OR reversal_event.source_resource_id <> NEW.id::text
    OR reversal_event.reverses_event_id <> allocation_row.financial_event_id
    OR reversal_event.amount_paise <> NEW.amount_paise THEN
    RAISE EXCEPTION 'Allocation reversal must link to a matching reversal event';
  END IF;
  SELECT COALESCE(sum(amount_paise), 0)::integer INTO reversed_total
    FROM payment_allocation_reversals
    WHERE institution_id = NEW.institution_id AND allocation_id = NEW.allocation_id;
  IF reversed_total + NEW.amount_paise > allocation_row.amount_paise THEN
    RAISE EXCEPTION 'Allocation reversals exceed the original allocation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_allocation_reversal_amount_guard
BEFORE INSERT ON payment_allocation_reversals
FOR EACH ROW EXECUTE FUNCTION guard_payment_allocation_reversal_amount();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_paid_refund_amount()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  payment_row fee_payments%ROWTYPE;
  payment_event_amount integer;
  payment_reversed integer;
  existing_refunds integer;
  active_allocations integer;
  refund_event financial_events%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('paid', 'rejected', 'cancelled') THEN
      RAISE EXCEPTION 'A terminal refund record is immutable';
    END IF;
    IF NEW.institution_id <> OLD.institution_id
      OR NEW.student_id <> OLD.student_id
      OR NEW.payment_id <> OLD.payment_id
      OR NEW.amount_paise <> OLD.amount_paise
      OR NEW.currency <> OLD.currency
      OR NEW.requested_by_user_id <> OLD.requested_by_user_id
      OR NEW.reason <> OLD.reason THEN
      RAISE EXCEPTION 'Refund request details cannot be edited after creation';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
      (OLD.status = 'requested' AND NEW.status IN ('approved', 'rejected', 'cancelled'))
      OR (OLD.status = 'approved' AND NEW.status IN ('paid', 'rejected', 'cancelled'))
    ) THEN
      RAISE EXCEPTION 'Invalid refund status transition';
    END IF;
  END IF;

  IF NEW.status <> 'paid' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO payment_row
    FROM fee_payments
    WHERE institution_id = NEW.institution_id AND id = NEW.payment_id
    FOR UPDATE;
  IF NOT FOUND OR payment_row.status <> 'posted' THEN
    RAISE EXCEPTION 'Refund requires a posted payment';
  END IF;
  SELECT amount_paise INTO payment_event_amount
    FROM financial_events
    WHERE institution_id = NEW.institution_id
      AND id = payment_row.financial_event_id
      AND event_type = 'payment_posted';
  SELECT COALESCE(sum(amount_paise), 0)::integer INTO payment_reversed
    FROM financial_events
    WHERE institution_id = NEW.institution_id
      AND reverses_event_id = payment_row.financial_event_id;
  SELECT COALESCE(sum(amount_paise), 0)::integer INTO existing_refunds
    FROM payment_refunds
    WHERE institution_id = NEW.institution_id
      AND payment_id = NEW.payment_id
      AND status = 'paid'
      AND id <> NEW.id;
  SELECT COALESCE(sum(a.amount_paise - COALESCE(r.reversed, 0)), 0)::integer
    INTO active_allocations
    FROM payment_allocations a
    LEFT JOIN (
      SELECT allocation_id, sum(amount_paise)::integer AS reversed
      FROM payment_allocation_reversals
      GROUP BY allocation_id
    ) r ON r.allocation_id = a.id
    WHERE a.institution_id = NEW.institution_id AND a.payment_id = NEW.payment_id;
  SELECT * INTO refund_event
    FROM financial_events
    WHERE institution_id = NEW.institution_id AND id = NEW.financial_event_id;
  IF NEW.financial_event_id IS NULL
    OR refund_event.event_type <> 'refund_paid'
    OR refund_event.source_resource_type <> 'payment_refund'
    OR refund_event.source_resource_id <> NEW.id::text
    OR refund_event.student_id <> NEW.student_id
    OR refund_event.amount_paise <> NEW.amount_paise
    OR refund_event.currency <> NEW.currency THEN
    RAISE EXCEPTION 'Paid refund must link to a matching refund event';
  END IF;
  IF payment_event_amount IS NULL
    OR NEW.amount_paise + existing_refunds + active_allocations
      > payment_event_amount - payment_reversed THEN
    RAISE EXCEPTION 'Refund exceeds unallocated refundable payment value';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_refund_amount_guard
BEFORE INSERT OR UPDATE ON payment_refunds
FOR EACH ROW EXECUTE FUNCTION guard_paid_refund_amount();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION allocate_next_receipt_number(
  p_institution_id uuid,
  p_period_code varchar
)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  allocated_number integer;
BEGIN
  INSERT INTO receipt_sequences (institution_id, period_code, next_number)
  VALUES (p_institution_id, p_period_code, 2)
  ON CONFLICT (institution_id, period_code)
  DO UPDATE SET next_number = receipt_sequences.next_number + 1
  RETURNING next_number - 1 INTO allocated_number;
  RETURN allocated_number;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_fee_payment_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  linked_event financial_events%ROWTYPE;
  active_allocated integer;
  original_payment_amount integer;
  total_reversed integer;
  total_paid_refunds integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'posted' THEN
      SELECT * INTO linked_event
        FROM financial_events
        WHERE institution_id = NEW.institution_id AND id = NEW.financial_event_id;
      IF NOT FOUND
        OR linked_event.event_type <> 'payment_posted'
        OR linked_event.source_resource_type <> 'fee_payment'
        OR linked_event.source_resource_id <> NEW.id::text
        OR linked_event.student_id <> NEW.student_id
        OR linked_event.amount_paise <> NEW.amount_paise
        OR linked_event.currency <> NEW.currency THEN
        RAISE EXCEPTION 'Posted payment must link to a matching payment event';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.institution_id <> OLD.institution_id
    OR NEW.student_id <> OLD.student_id
    OR NEW.academic_session_id <> OLD.academic_session_id
    OR NEW.fee_record_id IS DISTINCT FROM OLD.fee_record_id
    OR NEW.payment_method_id <> OLD.payment_method_id
    OR NEW.amount_paise <> OLD.amount_paise
    OR NEW.currency <> OLD.currency
    OR NEW.paid_on <> OLD.paid_on
    OR NEW.external_reference IS DISTINCT FROM OLD.external_reference
    OR NEW.idempotency_key <> OLD.idempotency_key
    OR NEW.request_fingerprint <> OLD.request_fingerprint
    OR NEW.notes IS DISTINCT FROM OLD.notes
    OR NEW.recorded_by_user_id <> OLD.recorded_by_user_id
    OR NEW.recorded_at <> OLD.recorded_at
    OR (OLD.status <> 'pending_verification' AND NEW.financial_event_id IS DISTINCT FROM OLD.financial_event_id) THEN
    RAISE EXCEPTION 'Payment capture details are immutable; post a compensating event';
  END IF;

  IF OLD.status <> 'pending_verification'
    AND (NEW.verified_by_user_id IS DISTINCT FROM OLD.verified_by_user_id
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at) THEN
    RAISE EXCEPTION 'Payment verification evidence is immutable after posting';
  END IF;
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'pending_verification' AND NEW.status = 'posted' THEN
    SELECT * INTO linked_event
      FROM financial_events
      WHERE institution_id = NEW.institution_id AND id = NEW.financial_event_id;
    IF NOT FOUND
      OR linked_event.event_type <> 'payment_posted'
      OR linked_event.source_resource_type <> 'fee_payment'
      OR linked_event.source_resource_id <> NEW.id::text
      OR linked_event.student_id <> NEW.student_id
      OR linked_event.amount_paise <> NEW.amount_paise
      OR linked_event.currency <> NEW.currency THEN
      RAISE EXCEPTION 'Verification requires a matching posted payment event';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'posted' AND NEW.status IN ('reversed', 'returned') THEN
    IF NEW.status = 'reversed' AND NOT EXISTS (
      SELECT 1 FROM financial_events
      WHERE institution_id = NEW.institution_id
        AND event_type = 'payment_reversed'
        AND source_resource_type = 'fee_payment'
        AND source_resource_id = OLD.id::text
        AND reverses_event_id = OLD.financial_event_id
    ) THEN
      RAISE EXCEPTION 'Payment reversal event is required before changing payment status';
    END IF;
    IF NEW.status = 'returned' AND NOT EXISTS (
      SELECT 1 FROM financial_events
      WHERE institution_id = NEW.institution_id
        AND event_type = 'cheque_returned'
        AND source_resource_type = 'fee_payment'
        AND source_resource_id = OLD.id::text
        AND reverses_event_id = OLD.financial_event_id
    ) THEN
      RAISE EXCEPTION 'Returned-cheque event is required before changing payment status';
    END IF;
    SELECT COALESCE(sum(a.amount_paise - COALESCE(r.reversed, 0)), 0)::integer
      INTO active_allocated
      FROM payment_allocations a
      LEFT JOIN (
        SELECT allocation_id, sum(amount_paise)::integer AS reversed
        FROM payment_allocation_reversals
        GROUP BY allocation_id
      ) r ON r.allocation_id = a.id
      WHERE a.institution_id = NEW.institution_id AND a.payment_id = NEW.id;
    IF active_allocated <> 0 THEN
      RAISE EXCEPTION 'Release active allocations before reversing or returning a payment';
    END IF;
    SELECT amount_paise INTO original_payment_amount
      FROM financial_events
      WHERE institution_id = NEW.institution_id
        AND id = OLD.financial_event_id
        AND event_type = 'payment_posted';
    IF NEW.status = 'reversed' THEN
      SELECT COALESCE(sum(amount_paise), 0)::integer INTO total_reversed
        FROM financial_events
        WHERE institution_id = NEW.institution_id
          AND event_type = 'payment_reversed'
          AND reverses_event_id = OLD.financial_event_id;
      SELECT COALESCE(sum(amount_paise), 0)::integer INTO total_paid_refunds
        FROM payment_refunds
        WHERE institution_id = NEW.institution_id
          AND payment_id = NEW.id
          AND status = 'paid';
      IF total_reversed + total_paid_refunds <> original_payment_amount THEN
        RAISE EXCEPTION 'Payment status can be reversed only after its remaining value is fully reversed';
      END IF;
    ELSE
      SELECT COALESCE(sum(amount_paise), 0)::integer INTO total_reversed
        FROM financial_events
        WHERE institution_id = NEW.institution_id
          AND event_type = 'cheque_returned'
          AND reverses_event_id = OLD.financial_event_id;
      IF total_reversed <> original_payment_amount THEN
        RAISE EXCEPTION 'Returned cheque event must reverse the full payment value';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid payment status transition';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER fee_payment_lifecycle_guard
BEFORE INSERT OR UPDATE ON fee_payments
FOR EACH ROW EXECUTE FUNCTION guard_fee_payment_lifecycle();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_payment_receipt_issue()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  payment_status fee_payment_status;
  original_payment_id uuid;
BEGIN
  SELECT status INTO payment_status
    FROM fee_payments
    WHERE institution_id = NEW.institution_id AND id = NEW.payment_id
    FOR UPDATE;
  IF NOT FOUND OR payment_status <> 'posted' THEN
    RAISE EXCEPTION 'A receipt can only be issued for a posted payment';
  END IF;
  IF NEW.replaces_receipt_id IS NOT NULL THEN
    SELECT payment_id INTO original_payment_id
      FROM payment_receipts
      WHERE institution_id = NEW.institution_id AND id = NEW.replaces_receipt_id;
    IF NOT FOUND OR original_payment_id <> NEW.payment_id THEN
      RAISE EXCEPTION 'Replacement receipt must reference the same payment';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_receipt_issue_guard
BEFORE INSERT ON payment_receipts
FOR EACH ROW EXECUTE FUNCTION guard_payment_receipt_issue();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_payment_receipt_void()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  original_payment_id uuid;
  replacement_payment_id uuid;
BEGIN
  SELECT payment_id INTO original_payment_id
    FROM payment_receipts
    WHERE institution_id = NEW.institution_id AND id = NEW.receipt_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Receipt to void does not exist';
  END IF;
  IF NEW.replacement_receipt_id IS NOT NULL THEN
    SELECT payment_id INTO replacement_payment_id
      FROM payment_receipts
      WHERE institution_id = NEW.institution_id AND id = NEW.replacement_receipt_id;
    IF NOT FOUND OR replacement_payment_id <> original_payment_id THEN
      RAISE EXCEPTION 'Replacement receipt must evidence the same payment';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_receipt_void_guard
BEFORE INSERT ON payment_receipt_voids
FOR EACH ROW EXECUTE FUNCTION guard_payment_receipt_void();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prevent_financial_period_reopen()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'closed' AND NEW.status <> 'closed' THEN
    RAISE EXCEPTION 'A closed financial period cannot be reopened without an approved reopening workflow';
  END IF;
  IF OLD.status = 'closed' AND (
    NEW.starts_on <> OLD.starts_on OR
    NEW.ends_on <> OLD.ends_on OR
    NEW.code <> OLD.code
  ) THEN
    RAISE EXCEPTION 'A closed financial period is immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER financial_period_closed_guard
BEFORE UPDATE ON financial_periods
FOR EACH ROW EXECUTE FUNCTION prevent_financial_period_reopen();
