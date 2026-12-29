ALTER TABLE "teacher_assignments" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD COLUMN "archived_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE TRIGGER teacher_assignment_archiver_membership_guard
BEFORE INSERT OR UPDATE ON teacher_assignments
FOR EACH ROW EXECUTE FUNCTION assert_active_institution_actor('archived_by_user_id');
