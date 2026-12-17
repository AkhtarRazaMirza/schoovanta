ALTER TABLE "teacher_assignments" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_user_membership_tenant_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."institution_memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "teacher_assignment_creator_idx" ON "teacher_assignments" USING btree ("institution_id","created_by_user_id");--> statement-breakpoint
CREATE TRIGGER staff_user_membership_guard
BEFORE INSERT OR UPDATE ON staff
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('user_id');--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_teacher_assignment_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  session_start date;
  session_end date;
  linked_user_id uuid;
  staff_status text;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.created_by_user_id IS NULL THEN
    RAISE EXCEPTION 'New teacher assignments require a creating actor';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT user_id, employment_status INTO linked_user_id, staff_status
    FROM staff WHERE institution_id = NEW.institution_id AND id = NEW.staff_id;
    IF NOT FOUND OR linked_user_id IS NULL OR staff_status <> 'active' THEN
      RAISE EXCEPTION 'Teacher assignment requires an active staff record linked to a school user';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM institution_memberships m WHERE m.institution_id = NEW.institution_id AND m.user_id = linked_user_id AND m.status = 'active' AND m.revoked_at IS NULL) THEN
      RAISE EXCEPTION 'Teacher user must have an active institution membership';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id THEN
    RAISE EXCEPTION 'Teacher assignment creator attribution is immutable';
  END IF;
  SELECT a.starts_on, a.ends_on INTO session_start, session_end
  FROM class_offerings c
  JOIN academic_sessions a ON a.institution_id = c.institution_id AND a.id = c.academic_session_id
  WHERE c.institution_id = NEW.institution_id AND c.id = NEW.class_offering_id;
  IF NOT FOUND OR NEW.starts_on < session_start OR NEW.starts_on > session_end
    OR (NEW.ends_on IS NOT NULL AND (NEW.ends_on < NEW.starts_on OR NEW.ends_on > session_end)) THEN
    RAISE EXCEPTION 'Teacher assignment dates must fall within the academic session';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER teacher_assignment_integrity_guard
BEFORE INSERT OR UPDATE ON teacher_assignments
FOR EACH ROW EXECUTE FUNCTION guard_teacher_assignment_integrity();--> statement-breakpoint
CREATE TRIGGER teacher_assignment_creator_membership_guard
BEFORE INSERT OR UPDATE ON teacher_assignments
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('created_by_user_id');--> statement-breakpoint
ALTER TABLE teacher_assignments
ADD CONSTRAINT teacher_assignment_no_overlapping_same_teacher_scope
EXCLUDE USING gist (
  institution_id WITH =,
  staff_id WITH =,
  class_offering_id WITH =,
  (COALESCE(section_offering_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
  daterange(starts_on, ends_on, '[]') WITH &&
);
