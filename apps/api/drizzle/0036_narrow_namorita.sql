ALTER TABLE "teacher_assignments" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD COLUMN "cancelled_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD COLUMN "cancellation_reason" varchar(500);--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignment_cancellation_fields_check" CHECK (("teacher_assignments"."cancelled_at" IS NULL AND "teacher_assignments"."cancellation_reason" IS NULL) OR ("teacher_assignments"."cancelled_at" IS NOT NULL AND "teacher_assignments"."cancellation_reason" IS NOT NULL AND length(btrim("teacher_assignments"."cancellation_reason")) >= 3));--> statement-breakpoint
ALTER TABLE "teacher_assignments" DROP CONSTRAINT "teacher_assignment_no_overlapping_same_teacher_scope";--> statement-breakpoint
ALTER TABLE "teacher_assignments"
ADD CONSTRAINT "teacher_assignment_no_overlapping_same_teacher_scope"
EXCLUDE USING gist (
  institution_id WITH =,
  staff_id WITH =,
  class_offering_id WITH =,
  (COALESCE(section_offering_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
  daterange(starts_on, ends_on, '[]') WITH &&
)
WHERE (cancelled_at IS NULL);--> statement-breakpoint
CREATE TRIGGER teacher_assignment_canceller_membership_guard
BEFORE INSERT OR UPDATE ON teacher_assignments
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('cancelled_by_user_id');
