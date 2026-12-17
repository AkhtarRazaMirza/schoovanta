CREATE OR REPLACE FUNCTION guard_attendance_session_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  academic_status text;
  academic_start date;
  academic_end date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Attendance sessions cannot be deleted';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Attendance sessions must start in draft status';
    END IF;
    SELECT status::text, starts_on, ends_on INTO academic_status, academic_start, academic_end
    FROM academic_sessions
    WHERE institution_id = NEW.institution_id AND id = NEW.academic_session_id;
    IF NOT FOUND OR academic_status <> 'active'
      OR NEW.attendance_date < academic_start OR NEW.attendance_date > academic_end THEN
      RAISE EXCEPTION 'Attendance date must fall within an active academic session';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled attendance sessions are immutable';
  END IF;
  IF OLD.status = 'submitted' AND NEW.status = 'submitted'
    AND (NEW.submitted_at IS DISTINCT FROM OLD.submitted_at OR NEW.submitted_by_user_id IS DISTINCT FROM OLD.submitted_by_user_id) THEN
    RAISE EXCEPTION 'Submitted attendance attribution is immutable until the session is reopened';
  END IF;

  IF NEW.institution_id IS DISTINCT FROM OLD.institution_id
    OR NEW.class_offering_id IS DISTINCT FROM OLD.class_offering_id
    OR NEW.academic_session_id IS DISTINCT FROM OLD.academic_session_id
    OR NEW.school_class_id IS DISTINCT FROM OLD.school_class_id
    OR NEW.section_offering_id IS DISTINCT FROM OLD.section_offering_id
    OR NEW.sections_enabled IS DISTINCT FROM OLD.sections_enabled
    OR NEW.attendance_date IS DISTINCT FROM OLD.attendance_date
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Attendance session scope and date are immutable';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'draft' AND NEW.status IN ('submitted', 'cancelled')) OR
      (OLD.status = 'submitted' AND NEW.status = 'reopened') OR
      (OLD.status = 'reopened' AND NEW.status IN ('submitted', 'cancelled'))
    ) THEN
      RAISE EXCEPTION 'Invalid attendance session status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  IF NEW.status = 'submitted' AND OLD.status IN ('draft', 'reopened') THEN
    IF EXISTS (
      SELECT 1 FROM student_placements p
      WHERE p.institution_id = NEW.institution_id
        AND p.class_offering_id = NEW.class_offering_id
        AND p.academic_session_id = NEW.academic_session_id
        AND p.section_offering_id IS NOT DISTINCT FROM NEW.section_offering_id
        AND p.starts_on <= NEW.attendance_date
        AND (p.ends_on IS NULL OR p.ends_on >= NEW.attendance_date)
        AND NOT EXISTS (
          SELECT 1 FROM attendance_records r
          WHERE r.institution_id = NEW.institution_id
            AND r.attendance_session_id = NEW.id
            AND r.student_placement_id = p.id
        )
    ) OR EXISTS (
      SELECT 1 FROM attendance_records r
      WHERE r.institution_id = NEW.institution_id
        AND r.attendance_session_id = NEW.id
        AND NOT EXISTS (
          SELECT 1 FROM student_placements p
          WHERE p.institution_id = r.institution_id
            AND p.id = r.student_placement_id
            AND p.class_offering_id = NEW.class_offering_id
            AND p.academic_session_id = NEW.academic_session_id
            AND p.section_offering_id IS NOT DISTINCT FROM NEW.section_offering_id
            AND p.starts_on <= NEW.attendance_date
            AND (p.ends_on IS NULL OR p.ends_on >= NEW.attendance_date)
        )
    ) THEN
      RAISE EXCEPTION 'Attendance cannot be submitted until every active placement has exactly one valid record';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER attendance_session_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON attendance_sessions
FOR EACH ROW EXECUTE FUNCTION guard_attendance_session_lifecycle();--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_attendance_record_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  session_status text;
  session_date date;
  placement_start date;
  placement_end date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT status::text INTO session_status FROM attendance_sessions
    WHERE institution_id = OLD.institution_id AND id = OLD.attendance_session_id FOR UPDATE;
    IF session_status <> 'draft' THEN
      RAISE EXCEPTION 'Attendance records can only be deleted while the session is draft';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.institution_id IS DISTINCT FROM OLD.institution_id
    OR NEW.attendance_session_id IS DISTINCT FROM OLD.attendance_session_id
    OR NEW.student_placement_id IS DISTINCT FROM OLD.student_placement_id
    OR NEW.student_id IS DISTINCT FROM OLD.student_id
    OR NEW.class_offering_id IS DISTINCT FROM OLD.class_offering_id
    OR NEW.academic_session_id IS DISTINCT FROM OLD.academic_session_id
    OR NEW.section_offering_id IS DISTINCT FROM OLD.section_offering_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Attendance record placement and session scope are immutable';
  END IF;

  SELECT status::text, attendance_date INTO session_status, session_date
  FROM attendance_sessions
  WHERE institution_id = NEW.institution_id AND id = NEW.attendance_session_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attendance session not found';
  END IF;
  IF TG_OP = 'INSERT' AND session_status <> 'draft' THEN
    RAISE EXCEPTION 'New attendance records can only be created in draft sessions';
  END IF;
  IF TG_OP = 'UPDATE' AND session_status NOT IN ('draft', 'reopened') THEN
    RAISE EXCEPTION 'Submitted attendance records are immutable';
  END IF;
  IF TG_OP = 'UPDATE' AND session_status = 'reopened'
    AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.is_late IS DISTINCT FROM OLD.is_late)
    AND NOT EXISTS (
      SELECT 1 FROM attendance_corrections c
      WHERE c.institution_id = NEW.institution_id
        AND c.attendance_record_id = NEW.id
        AND c.previous_status = OLD.status
        AND c.new_status = NEW.status
    ) THEN
    RAISE EXCEPTION 'Reopened attendance records can only change through an audited correction';
  END IF;

  SELECT p.starts_on, p.ends_on INTO placement_start, placement_end
  FROM student_placements p
  WHERE p.institution_id = NEW.institution_id
    AND p.id = NEW.student_placement_id
    AND p.student_id = NEW.student_id
    AND p.class_offering_id = NEW.class_offering_id
    AND p.academic_session_id = NEW.academic_session_id
    AND p.section_offering_id IS NOT DISTINCT FROM NEW.section_offering_id;
  IF NOT FOUND OR placement_start > session_date
    OR (placement_end IS NOT NULL AND placement_end < session_date) THEN
    RAISE EXCEPTION 'Attendance record requires an active student placement on the session date';
  END IF;

  IF NEW.is_late AND NEW.status <> 'present' THEN
    RAISE EXCEPTION 'Late attendance can only be marked for present students';
  END IF;
  IF NEW.marked_by_user_id IS NULL THEN
    RAISE EXCEPTION 'Attendance record requires a marking actor';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER attendance_record_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON attendance_records
FOR EACH ROW EXECUTE FUNCTION guard_attendance_record_lifecycle();--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_attendance_correction_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  current_status text;
  session_status text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Attendance corrections are append-only';
  END IF;

  SELECT r.status::text, a.status::text INTO current_status, session_status
  FROM attendance_records r
  JOIN attendance_sessions a ON a.institution_id = r.institution_id AND a.id = r.attendance_session_id
  WHERE r.institution_id = NEW.institution_id AND r.id = NEW.attendance_record_id
  FOR UPDATE OF r, a;

  IF NOT FOUND OR session_status <> 'reopened' THEN
    RAISE EXCEPTION 'Attendance corrections require a reopened session';
  END IF;
  IF current_status <> NEW.previous_status::text OR NEW.previous_status = NEW.new_status THEN
    RAISE EXCEPTION 'Attendance correction previous status must match the current record and change its status';
  END IF;
  IF length(trim(NEW.reason)) < 10 THEN
    RAISE EXCEPTION 'Attendance correction reason must contain at least 10 characters';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER attendance_correction_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON attendance_corrections
FOR EACH ROW EXECUTE FUNCTION guard_attendance_correction_lifecycle();
