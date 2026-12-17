ALTER TABLE "fee_plan_versions"
ADD CONSTRAINT "fee_plan_version_no_overlapping_effective_dates"
EXCLUDE USING gist (
  "institution_id" WITH =,
  "fee_plan_id" WITH =,
  daterange("effective_from", "effective_to", '[]') WITH &&
)
WHERE ("status" IN ('active', 'retired'));
