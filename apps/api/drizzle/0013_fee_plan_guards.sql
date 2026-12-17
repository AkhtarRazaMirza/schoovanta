CREATE OR REPLACE FUNCTION guard_fee_plan_version_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  plan_is_active boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Active and retired fee plan versions cannot be deleted';
    END IF;
    IF EXISTS (
      SELECT 1 FROM fee_assignments
      WHERE institution_id = OLD.institution_id
        AND fee_plan_version_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'A fee plan version with student assignments cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'retired' THEN
    RAISE EXCEPTION 'A retired fee plan version is immutable';
  END IF;

  IF OLD.status = 'active' THEN
    IF NEW.status <> 'retired'
      OR ROW(NEW.institution_id, NEW.fee_plan_id, NEW.version_number, NEW.effective_from, NEW.effective_to, NEW.created_at)
        IS DISTINCT FROM
         ROW(OLD.institution_id, OLD.fee_plan_id, OLD.version_number, OLD.effective_from, OLD.effective_to, OLD.created_at) THEN
      RAISE EXCEPTION 'An active fee plan version can only be retired; create a new version for changes';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status = 'active' THEN
    SELECT is_active INTO plan_is_active
    FROM fee_plans
    WHERE institution_id = NEW.institution_id AND id = NEW.fee_plan_id
    FOR SHARE;

    IF NOT FOUND OR NOT plan_is_active THEN
      RAISE EXCEPTION 'Only an active fee plan can have an active version';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM fee_plan_items
      WHERE institution_id = NEW.institution_id
        AND fee_plan_version_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'A fee plan version must contain at least one item before activation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER fee_plan_version_lifecycle_guard
BEFORE UPDATE OR DELETE ON fee_plan_versions
FOR EACH ROW EXECUTE FUNCTION guard_fee_plan_version_lifecycle();--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_fee_plan_item_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version_status fee_plan_version_status;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT status INTO version_status
    FROM fee_plan_versions
    WHERE institution_id = NEW.institution_id
      AND id = NEW.fee_plan_version_id
    FOR UPDATE;

    IF NOT FOUND OR version_status <> 'draft' THEN
      RAISE EXCEPTION 'Fee plan items can only be added to a draft version';
    END IF;
    RETURN NEW;
  END IF;

  SELECT status INTO version_status
  FROM fee_plan_versions
  WHERE institution_id = OLD.institution_id
    AND id = OLD.fee_plan_version_id
  FOR UPDATE;

  IF NOT FOUND OR version_status <> 'draft' THEN
    RAISE EXCEPTION 'Fee plan items are immutable after version activation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW.institution_id <> OLD.institution_id
    OR NEW.fee_plan_version_id <> OLD.fee_plan_version_id THEN
    RAISE EXCEPTION 'A fee plan item cannot be moved to another institution or version';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER fee_plan_item_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON fee_plan_items
FOR EACH ROW EXECUTE FUNCTION guard_fee_plan_item_lifecycle();--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_fee_assignment_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version_status fee_plan_version_status;
  effective_from date;
  effective_to date;
  plan_is_active boolean;
  enrollment_session_id uuid;
BEGIN
  SELECT v.status, v.effective_from, v.effective_to, p.is_active
  INTO version_status, effective_from, effective_to, plan_is_active
  FROM fee_plan_versions v
  JOIN fee_plans p
    ON p.institution_id = v.institution_id AND p.id = v.fee_plan_id
  WHERE v.institution_id = NEW.institution_id
    AND v.id = NEW.fee_plan_version_id
  FOR SHARE OF v, p;

  IF NOT FOUND OR version_status <> 'active' OR NOT plan_is_active THEN
    RAISE EXCEPTION 'Fee assignments require an active fee plan version';
  END IF;

  IF NEW.assigned_at::date < effective_from
    OR (effective_to IS NOT NULL AND NEW.assigned_at::date > effective_to) THEN
    RAISE EXCEPTION 'Fee plan version is not effective on the assignment date';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM fee_plan_items
    WHERE institution_id = NEW.institution_id
      AND fee_plan_version_id = NEW.fee_plan_version_id
  ) THEN
    RAISE EXCEPTION 'Cannot assign a fee plan version without fee items';
  END IF;

  IF NEW.student_enrollment_id IS NOT NULL THEN
    SELECT academic_session_id INTO enrollment_session_id
    FROM student_enrollments
    WHERE institution_id = NEW.institution_id
      AND id = NEW.student_enrollment_id
      AND student_id = NEW.student_id;

    IF NOT FOUND OR enrollment_session_id <> NEW.academic_session_id THEN
      RAISE EXCEPTION 'Fee assignment academic session must match the student enrollment';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER fee_assignment_insert_guard
BEFORE INSERT ON fee_assignments
FOR EACH ROW EXECUTE FUNCTION guard_fee_assignment_insert();--> statement-breakpoint

CREATE OR REPLACE FUNCTION reject_fee_assignment_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Fee assignments are immutable; correct generated charges with financial events';
END;
$$;--> statement-breakpoint
CREATE TRIGGER fee_assignment_immutable_guard
BEFORE UPDATE OR DELETE ON fee_assignments
FOR EACH ROW EXECUTE FUNCTION reject_fee_assignment_mutation();--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_fee_record_plan_item()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  assignment_row fee_assignments%ROWTYPE;
  item_row fee_plan_items%ROWTYPE;
BEGIN
  IF NEW.fee_assignment_id IS NULL
    AND NEW.fee_plan_item_id IS NULL
    AND NEW.fee_plan_version_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO assignment_row
  FROM fee_assignments
  WHERE institution_id = NEW.institution_id
    AND id = NEW.fee_assignment_id
  FOR KEY SHARE;

  SELECT * INTO item_row
  FROM fee_plan_items
  WHERE institution_id = NEW.institution_id
    AND id = NEW.fee_plan_item_id
    AND fee_plan_version_id = NEW.fee_plan_version_id
    AND fee_category_id = NEW.fee_category_id
  FOR KEY SHARE;

  IF assignment_row.id IS NULL OR item_row.id IS NULL
    OR assignment_row.student_id <> NEW.student_id
    OR assignment_row.academic_session_id <> NEW.academic_session_id
    OR assignment_row.student_enrollment_id IS DISTINCT FROM NEW.student_enrollment_id
    OR assignment_row.fee_plan_version_id <> NEW.fee_plan_version_id
    OR item_row.title <> NEW.title
    OR item_row.amount_paise <> NEW.amount_paise
    OR item_row.currency <> NEW.currency
    OR item_row.due_date IS DISTINCT FROM NEW.due_date THEN
    RAISE EXCEPTION 'Generated fee charge must match its assigned fee plan item';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER fee_record_plan_item_guard
BEFORE INSERT OR UPDATE ON fee_records
FOR EACH ROW EXECUTE FUNCTION guard_fee_record_plan_item();--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_fee_record_plan_link_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.fee_assignment_id IS DISTINCT FROM OLD.fee_assignment_id
    OR NEW.fee_plan_item_id IS DISTINCT FROM OLD.fee_plan_item_id
    OR NEW.fee_plan_version_id IS DISTINCT FROM OLD.fee_plan_version_id THEN
    RAISE EXCEPTION 'A posted fee charge cannot be moved to another fee plan assignment';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER fee_record_plan_link_immutable_guard
BEFORE UPDATE ON fee_records
FOR EACH ROW EXECUTE FUNCTION guard_fee_record_plan_link_immutable();
