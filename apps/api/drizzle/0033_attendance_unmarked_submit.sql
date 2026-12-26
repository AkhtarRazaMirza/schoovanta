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

  -- Per PRD v1.0 §4.4, unmarked students remain explicitly unmarked on submission
  -- (never silently converted to absent), while any recorded rows must belong to an
  -- active placement in this session's scope on the attendance date.
  IF NEW.status = 'submitted' AND OLD.status IN ('draft', 'reopened') THEN
    IF EXISTS (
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
      RAISE EXCEPTION 'Attendance cannot be submitted with records outside the active session roster';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
