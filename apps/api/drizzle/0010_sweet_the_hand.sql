CREATE UNIQUE INDEX "fee_record_financial_event_unique" ON "fee_records" USING btree ("institution_id","financial_event_id");--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_financial_ledger_entry()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  source_event financial_events%ROWTYPE;
  debit_total integer;
  credit_total integer;
  current_charge_net integer;
  active_charge_allocations integer;
BEGIN
  SELECT * INTO source_event
    FROM financial_events
    WHERE institution_id = NEW.institution_id AND id = NEW.financial_event_id
    FOR UPDATE;
  IF NOT FOUND
    OR source_event.student_id <> NEW.student_id
    OR source_event.academic_session_id <> NEW.academic_session_id
    OR source_event.currency <> NEW.currency
    OR source_event.effective_date <> NEW.effective_date
    OR source_event.actor_user_id <> NEW.actor_user_id THEN
    RAISE EXCEPTION 'Ledger effect must match its source event, student, session, currency, date and actor';
  END IF;

  IF (source_event.event_type IN ('charge_posted', 'payment_reversed', 'refund_paid', 'cheque_returned') AND NEW.direction <> 'debit')
    OR (source_event.event_type IN ('concession_posted', 'payment_posted') AND NEW.direction <> 'credit') THEN
    RAISE EXCEPTION 'Ledger direction is invalid for this financial event type';
  END IF;

  SELECT COALESCE(sum(amount_paise) FILTER (WHERE direction = 'debit'), 0)::integer,
         COALESCE(sum(amount_paise) FILTER (WHERE direction = 'credit'), 0)::integer
    INTO debit_total, credit_total
    FROM financial_ledger_entries
    WHERE institution_id = NEW.institution_id AND financial_event_id = NEW.financial_event_id;
  IF (NEW.direction = 'debit' AND debit_total + NEW.amount_paise > source_event.amount_paise)
    OR (NEW.direction = 'credit' AND credit_total + NEW.amount_paise > source_event.amount_paise) THEN
    RAISE EXCEPTION 'Ledger effects exceed their source event amount';
  END IF;

  IF source_event.source_resource_type = 'fee_record' AND source_event.event_type <> 'charge_posted' THEN
    PERFORM 1
      FROM fee_records
      WHERE institution_id = NEW.institution_id
        AND id = source_event.source_resource_id::uuid
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Charge adjustment must reference an existing fee record';
    END IF;
    SELECT COALESCE(sum(
      CASE WHEN l.direction = 'debit' THEN l.amount_paise ELSE -l.amount_paise END
    ), 0)::integer INTO current_charge_net
      FROM financial_ledger_entries l
      JOIN financial_events e
        ON e.institution_id = l.institution_id AND e.id = l.financial_event_id
      WHERE e.institution_id = NEW.institution_id
        AND e.source_resource_type = 'fee_record'
        AND e.source_resource_id = source_event.source_resource_id;
    current_charge_net := current_charge_net +
      CASE WHEN NEW.direction = 'debit' THEN NEW.amount_paise ELSE -NEW.amount_paise END;
    SELECT COALESCE(sum(a.amount_paise - COALESCE(r.reversed_amount, 0)), 0)::integer
      INTO active_charge_allocations
      FROM payment_allocations a
      LEFT JOIN (
        SELECT allocation_id, sum(amount_paise)::integer AS reversed_amount
        FROM payment_allocation_reversals
        GROUP BY allocation_id
      ) r ON r.allocation_id = a.id
      WHERE a.institution_id = NEW.institution_id
        AND a.fee_record_id = source_event.source_resource_id::uuid;
    IF current_charge_net < active_charge_allocations THEN
      RAISE EXCEPTION 'Reverse allocations before reducing a charge below its allocated amount';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER financial_ledger_entry_guard
BEFORE INSERT ON financial_ledger_entries
FOR EACH ROW EXECUTE FUNCTION guard_financial_ledger_entry();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_fee_record_posting()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  charge_event financial_events%ROWTYPE;
  debit_total integer;
  credit_total integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO charge_event
      FROM financial_events
      WHERE institution_id = NEW.institution_id
        AND id = NEW.financial_event_id
      FOR UPDATE;
    IF NOT FOUND
      OR charge_event.event_type <> 'charge_posted'
      OR charge_event.student_id <> NEW.student_id
      OR charge_event.student_enrollment_id IS DISTINCT FROM NEW.student_enrollment_id
      OR charge_event.academic_session_id <> NEW.academic_session_id
      OR charge_event.student_enrollment_id IS DISTINCT FROM NEW.student_enrollment_id
      OR charge_event.amount_paise <> NEW.amount_paise
      OR charge_event.currency <> NEW.currency
      OR charge_event.source_resource_type <> 'fee_record'
      OR charge_event.source_resource_id <> NEW.id::text THEN
      RAISE EXCEPTION 'Fee record must link to a matching charge-posted financial event';
    END IF;
    SELECT COALESCE(sum(amount_paise) FILTER (WHERE direction = 'debit'), 0)::integer,
           COALESCE(sum(amount_paise) FILTER (WHERE direction = 'credit'), 0)::integer
      INTO debit_total, credit_total
      FROM financial_ledger_entries
      WHERE institution_id = NEW.institution_id
        AND financial_event_id = NEW.financial_event_id;
    IF debit_total <> NEW.amount_paise OR credit_total <> 0 THEN
      RAISE EXCEPTION 'Fee record requires a complete debit ledger effect';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Posted fee records cannot be deleted';
  END IF;
  IF NEW.institution_id <> OLD.institution_id
    OR NEW.student_id <> OLD.student_id
    OR NEW.academic_session_id <> OLD.academic_session_id
    OR NEW.financial_event_id <> OLD.financial_event_id
    OR NEW.student_enrollment_id IS DISTINCT FROM OLD.student_enrollment_id
    OR NEW.fee_category_id <> OLD.fee_category_id
    OR NEW.title <> OLD.title
    OR NEW.amount_paise <> OLD.amount_paise
    OR NEW.currency <> OLD.currency
    OR NEW.due_date IS DISTINCT FROM OLD.due_date
    OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'Posted fee charge details are immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER fee_record_posting_guard
BEFORE INSERT OR UPDATE OR DELETE ON fee_records
FOR EACH ROW EXECUTE FUNCTION guard_fee_record_posting();
