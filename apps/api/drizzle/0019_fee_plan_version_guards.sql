ALTER TABLE "fee_plan_versions"
ADD CONSTRAINT "fee_plan_version_no_overlapping_active_dates"
EXCLUDE USING gist (
  "institution_id" WITH =,
  "fee_plan_id" WITH =,
  daterange("effective_from", "effective_to", '[]') WITH &&
)
WHERE ("status" = 'active');--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_fee_plan_version_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'retired' THEN
    RAISE EXCEPTION 'Retired fee plan versions are immutable';
  END IF;

  IF OLD.status = 'draft' AND (NEW.effective_from IS DISTINCT FROM OLD.effective_from OR NEW.effective_to IS DISTINCT FROM OLD.effective_to) THEN
    IF EXISTS (
      SELECT 1 FROM fee_plan_items i
      WHERE i.institution_id = OLD.institution_id
        AND i.fee_plan_version_id = OLD.id
        AND i.due_date IS NOT NULL
        AND (i.due_date < NEW.effective_from OR (NEW.effective_to IS NOT NULL AND i.due_date > NEW.effective_to))
    ) THEN
      RAISE EXCEPTION 'Fee plan version effective dates cannot exclude an existing installment due date';
    END IF;
  END IF;

  IF OLD.status = 'active' THEN
    IF NEW.fee_plan_id IS DISTINCT FROM OLD.fee_plan_id
      OR NEW.version_number IS DISTINCT FROM OLD.version_number
      OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
      OR NEW.effective_to IS DISTINCT FROM OLD.effective_to
      OR NEW.institution_id IS DISTINCT FROM OLD.institution_id THEN
      RAISE EXCEPTION 'Active fee plan version identity and effective dates are immutable';
    END IF;
    IF NEW.status NOT IN ('active', 'retired') THEN
      RAISE EXCEPTION 'Active fee plan version can only be retired';
    END IF;
  ELSIF OLD.status = 'draft' AND NEW.status NOT IN ('draft', 'active') THEN
    RAISE EXCEPTION 'Draft fee plan version can only be activated';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER fee_plan_version_update_guard
BEFORE UPDATE ON "fee_plan_versions"
FOR EACH ROW EXECUTE FUNCTION guard_fee_plan_version_update();--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_fee_plan_item_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_institution_id uuid;
  target_version_id uuid;
  version_status fee_plan_version_status;
  effective_start date;
  effective_end date;
  item_due_date date;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.institution_id IS DISTINCT FROM OLD.institution_id OR NEW.fee_plan_version_id IS DISTINCT FROM OLD.fee_plan_version_id) THEN
    RAISE EXCEPTION 'Fee plan items cannot be moved between versions';
  END IF;

  IF TG_OP = 'DELETE' THEN
    target_institution_id := OLD.institution_id;
    target_version_id := OLD.fee_plan_version_id;
    item_due_date := OLD.due_date;
  ELSE
    target_institution_id := NEW.institution_id;
    target_version_id := NEW.fee_plan_version_id;
    item_due_date := NEW.due_date;
  END IF;

  SELECT status, effective_from, effective_to
  INTO version_status, effective_start, effective_end
  FROM fee_plan_versions
  WHERE institution_id = target_institution_id AND id = target_version_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fee plan version not found';
  END IF;
  IF version_status <> 'draft' THEN
    RAISE EXCEPTION 'Fee plan items can only be changed while their version is draft';
  END IF;
  IF item_due_date IS NOT NULL AND (item_due_date < effective_start OR (effective_end IS NOT NULL AND item_due_date > effective_end)) THEN
    RAISE EXCEPTION 'Fee plan item due date must fall within version effective dates';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER fee_plan_item_mutation_guard
BEFORE INSERT OR UPDATE OR DELETE ON "fee_plan_items"
FOR EACH ROW EXECUTE FUNCTION guard_fee_plan_item_mutation();
