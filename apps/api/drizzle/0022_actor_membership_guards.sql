CREATE OR REPLACE FUNCTION assert_active_institution_actor()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  new_row jsonb := to_jsonb(NEW);
  institution_key uuid;
  actor_key uuid;
  old_institution_key uuid;
  old_actor_key uuid;
BEGIN
  institution_key := (new_row ->> 'institution_id')::uuid;
  actor_key := nullif(new_row ->> TG_ARGV[0], '')::uuid;

  IF TG_OP = 'UPDATE' THEN
    old_institution_key := (to_jsonb(OLD) ->> 'institution_id')::uuid;
    old_actor_key := nullif(to_jsonb(OLD) ->> TG_ARGV[0], '')::uuid;
    IF old_institution_key IS NOT DISTINCT FROM institution_key
      AND old_actor_key IS NOT DISTINCT FROM actor_key THEN
      RETURN NEW;
    END IF;
  END IF;

  IF actor_key IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM institution_memberships m
    WHERE m.institution_id = institution_key
      AND m.user_id = actor_key
      AND m.status = 'active'
      AND m.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Actor % must have an active membership in institution %', actor_key, institution_key;
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER audit_event_actor_membership_guard
BEFORE INSERT OR UPDATE ON audit_events
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('actor_user_id');--> statement-breakpoint
CREATE TRIGGER attendance_record_actor_membership_guard
BEFORE INSERT OR UPDATE ON attendance_records
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('marked_by_user_id');--> statement-breakpoint
CREATE TRIGGER attendance_session_submitter_membership_guard
BEFORE INSERT OR UPDATE ON attendance_sessions
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('submitted_by_user_id');--> statement-breakpoint
CREATE TRIGGER attendance_session_reopener_membership_guard
BEFORE INSERT OR UPDATE ON attendance_sessions
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('reopened_by_user_id');--> statement-breakpoint
CREATE TRIGGER attendance_correction_actor_membership_guard
BEFORE INSERT OR UPDATE ON attendance_corrections
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('corrected_by_user_id');--> statement-breakpoint
CREATE TRIGGER guardian_relationship_verifier_membership_guard
BEFORE INSERT OR UPDATE ON guardian_relationships
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('verified_by_user_id');--> statement-breakpoint
CREATE TRIGGER section_transfer_requester_membership_guard
BEFORE INSERT OR UPDATE ON section_transfer_requests
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('requested_by_user_id');--> statement-breakpoint
CREATE TRIGGER section_transfer_decider_membership_guard
BEFORE INSERT OR UPDATE ON section_transfer_requests
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('decision_by_user_id');--> statement-breakpoint
CREATE TRIGGER student_enrollment_creator_membership_guard
BEFORE INSERT OR UPDATE ON student_enrollments
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('created_by_user_id');--> statement-breakpoint
CREATE TRIGGER student_placement_approver_membership_guard
BEFORE INSERT OR UPDATE ON student_placements
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('approved_by_user_id');--> statement-breakpoint
CREATE TRIGGER fee_assignment_actor_membership_guard
BEFORE INSERT OR UPDATE ON fee_assignments
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('assigned_by_user_id');--> statement-breakpoint
CREATE TRIGGER fee_payment_recorder_membership_guard
BEFORE INSERT OR UPDATE ON fee_payments
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('recorded_by_user_id');--> statement-breakpoint
CREATE TRIGGER fee_payment_verifier_membership_guard
BEFORE INSERT OR UPDATE ON fee_payments
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('verified_by_user_id');--> statement-breakpoint
CREATE TRIGGER financial_event_actor_membership_guard
BEFORE INSERT OR UPDATE ON financial_events
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('actor_user_id');--> statement-breakpoint
CREATE TRIGGER financial_event_approver_membership_guard
BEFORE INSERT OR UPDATE ON financial_events
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('approved_by_user_id');--> statement-breakpoint
CREATE TRIGGER financial_ledger_actor_membership_guard
BEFORE INSERT OR UPDATE ON financial_ledger_entries
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('actor_user_id');--> statement-breakpoint
CREATE TRIGGER payment_refund_requester_membership_guard
BEFORE INSERT OR UPDATE ON payment_refunds
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('requested_by_user_id');--> statement-breakpoint
CREATE TRIGGER payment_refund_approver_membership_guard
BEFORE INSERT OR UPDATE ON payment_refunds
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('approved_by_user_id');--> statement-breakpoint
CREATE TRIGGER payment_refund_payer_membership_guard
BEFORE INSERT OR UPDATE ON payment_refunds
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('paid_by_user_id');--> statement-breakpoint
CREATE TRIGGER payment_receipt_voider_membership_guard
BEFORE INSERT OR UPDATE ON payment_receipt_voids
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('voided_by_user_id');--> statement-breakpoint
CREATE TRIGGER daily_reconciliation_creator_membership_guard
BEFORE INSERT OR UPDATE ON daily_payment_reconciliations
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('created_by_user_id');--> statement-breakpoint
CREATE TRIGGER daily_reconciliation_reviewer_membership_guard
BEFORE INSERT OR UPDATE ON daily_payment_reconciliations
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('reviewed_by_user_id');
