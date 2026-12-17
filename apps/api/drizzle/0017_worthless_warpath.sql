ALTER TABLE "academic_sessions" DROP CONSTRAINT "academic_session_april_march_check";--> statement-breakpoint
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_session_date_range_check" CHECK ("academic_sessions"."ends_on" >= "academic_sessions"."starts_on");--> statement-breakpoint
ALTER TABLE "academic_sessions"
ADD CONSTRAINT "academic_session_no_overlapping_dates"
EXCLUDE USING gist (
  "institution_id" WITH =,
  daterange("starts_on", "ends_on", '[]') WITH &&
);
