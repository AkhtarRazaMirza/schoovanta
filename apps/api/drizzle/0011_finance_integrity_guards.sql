CREATE OR REPLACE FUNCTION reject_fee_payment_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Posted and pending financial payments cannot be deleted; use the reversal workflow';
END;
$$;--> statement-breakpoint
CREATE TRIGGER fee_payment_no_delete
BEFORE DELETE ON fee_payments
FOR EACH ROW EXECUTE FUNCTION reject_fee_payment_delete();--> statement-breakpoint

CREATE OR REPLACE FUNCTION ensure_financial_event_effect_link()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  effect_exists boolean := false;
  debit_total integer := 0;
  credit_total integer := 0;
BEGIN
  CASE NEW.event_type
    WHEN 'charge_posted' THEN
      SELECT EXISTS (
        SELECT 1 FROM fee_records
        WHERE institution_id = NEW.institution_id
          AND financial_event_id = NEW.id
          AND id::text = NEW.source_resource_id
          AND NEW.source_resource_type = 'fee_record'
          AND student_id = NEW.student_id
          AND academic_session_id = NEW.academic_session_id
          AND student_enrollment_id IS NOT DISTINCT FROM NEW.student_enrollment_id
          AND amount_paise = NEW.amount_paise
          AND currency = NEW.currency
      ) INTO effect_exists;

    WHEN 'concession_posted', 'charge_adjustment' THEN
      SELECT EXISTS (
        SELECT 1 FROM fee_records
        WHERE institution_id = NEW.institution_id
          AND id::text = NEW.source_resource_id
          AND NEW.source_resource_type = 'fee_record'
          AND student_id = NEW.student_id
          AND academic_session_id = NEW.academic_session_id
          AND student_enrollment_id IS NOT DISTINCT FROM NEW.student_enrollment_id
          AND currency = NEW.currency
      ) INTO effect_exists;

    WHEN 'payment_posted' THEN
      SELECT EXISTS (
        SELECT 1 FROM fee_payments
        WHERE institution_id = NEW.institution_id
          AND financial_event_id = NEW.id
          AND id::text = NEW.source_resource_id
          AND NEW.source_resource_type = 'fee_payment'
          AND status = 'posted'
          AND student_id = NEW.student_id
          AND academic_session_id = NEW.academic_session_id
          AND amount_paise = NEW.amount_paise
          AND currency = NEW.currency
      ) INTO effect_exists;

    WHEN 'payment_allocation_posted' THEN
      SELECT EXISTS (
        SELECT 1
        FROM payment_allocations a
        JOIN fee_payments p
          ON p.institution_id = a.institution_id AND p.id = a.payment_id
        JOIN fee_records f
          ON f.institution_id = a.institution_id AND f.id = a.fee_record_id
        WHERE a.institution_id = NEW.institution_id
          AND a.financial_event_id = NEW.id
          AND a.id::text = NEW.source_resource_id
          AND NEW.source_resource_type = 'payment_allocation'
          AND a.student_id = NEW.student_id
          AND p.academic_session_id = NEW.academic_session_id
          AND f.academic_session_id = NEW.academic_session_id
          AND a.amount_paise = NEW.amount_paise
          AND a.currency = NEW.currency
      ) INTO effect_exists;

    WHEN 'allocation_reversed' THEN
      SELECT EXISTS (
        SELECT 1
        FROM payment_allocation_reversals r
        JOIN payment_allocations a
          ON a.institution_id = r.institution_id AND a.id = r.allocation_id
        JOIN fee_payments p
          ON p.institution_id = a.institution_id AND p.id = a.payment_id
        WHERE r.institution_id = NEW.institution_id
          AND r.financial_event_id = NEW.id
          AND r.id::text = NEW.source_resource_id
          AND NEW.source_resource_type = 'payment_allocation_reversal'
          AND NEW.reverses_event_id = a.financial_event_id
          AND p.student_id = NEW.student_id
          AND p.academic_session_id = NEW.academic_session_id
          AND r.amount_paise = NEW.amount_paise
      ) INTO effect_exists;

    WHEN 'refund_paid' THEN
      SELECT EXISTS (
        SELECT 1
        FROM payment_refunds r
        JOIN fee_payments p
          ON p.institution_id = r.institution_id AND p.id = r.payment_id
        WHERE r.institution_id = NEW.institution_id
          AND r.financial_event_id = NEW.id
          AND r.id::text = NEW.source_resource_id
          AND NEW.source_resource_type = 'payment_refund'
          AND r.status = 'paid'
          AND r.student_id = NEW.student_id
          AND p.academic_session_id = NEW.academic_session_id
          AND r.amount_paise = NEW.amount_paise
          AND r.currency = NEW.currency
      ) INTO effect_exists;

    WHEN 'payment_reversed' THEN
      SELECT EXISTS (
        SELECT 1 FROM fee_payments
        WHERE institution_id = NEW.institution_id
          AND financial_event_id = NEW.reverses_event_id
          AND id::text = NEW.source_resource_id
          AND NEW.source_resource_type = 'fee_payment'
          AND status = 'reversed'
          AND student_id = NEW.student_id
          AND academic_session_id = NEW.academic_session_id
      ) INTO effect_exists;

    WHEN 'cheque_returned' THEN
      SELECT EXISTS (
        SELECT 1 FROM fee_payments
        WHERE institution_id = NEW.institution_id
          AND financial_event_id = NEW.reverses_event_id
          AND id::text = NEW.source_resource_id
          AND NEW.source_resource_type = 'fee_payment'
          AND status = 'returned'
          AND student_id = NEW.student_id
          AND academic_session_id = NEW.academic_session_id
      ) INTO effect_exists;
  END CASE;

  IF NOT effect_exists THEN
    RAISE EXCEPTION 'Financial event is missing its matching source record';
  END IF;

  IF NEW.event_type NOT IN ('payment_allocation_posted', 'allocation_reversed') THEN
    SELECT
      COALESCE(sum(amount_paise) FILTER (WHERE direction = 'debit'), 0)::integer,
      COALESCE(sum(amount_paise) FILTER (WHERE direction = 'credit'), 0)::integer
    INTO debit_total, credit_total
    FROM financial_ledger_entries
    WHERE institution_id = NEW.institution_id
      AND financial_event_id = NEW.id;

    IF debit_total + credit_total <> NEW.amount_paise
      OR (debit_total > 0 AND credit_total > 0) THEN
      RAISE EXCEPTION 'Financial event must have one complete, balanced student-ledger effect';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER financial_event_effect_link_guard
AFTER INSERT ON financial_events
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION ensure_financial_event_effect_link();
