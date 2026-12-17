ALTER TABLE "import_batches" DROP CONSTRAINT "import_batches_uploaded_by_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "import_batches" DROP CONSTRAINT "import_batches_approved_by_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "academic_session_id" uuid;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batch_session_tenant_fk" FOREIGN KEY ("institution_id","academic_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batch_uploader_membership_fk" FOREIGN KEY ("institution_id","uploaded_by_user_id") REFERENCES "public"."institution_memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batch_approver_membership_fk" FOREIGN KEY ("institution_id","approved_by_user_id") REFERENCES "public"."institution_memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "import_batch_source_checksum_unique" ON "import_batches" USING btree ("institution_id","source_checksum") WHERE "import_batches"."source_checksum" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "import_batch_tenant_session_idx" ON "import_batches" USING btree ("institution_id","academic_session_id");--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batch_total_rows_nonnegative" CHECK ("import_batches"."total_rows" >= 0);--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_row_number_positive" CHECK ("import_rows"."row_number" > 0);--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_row_raw_data_object_check" CHECK (jsonb_typeof("import_rows"."raw_data") = 'object');--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_row_normalized_data_object_check" CHECK ("import_rows"."normalized_data" IS NULL OR jsonb_typeof("import_rows"."normalized_data") = 'object');--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_row_validation_errors_array_check" CHECK (jsonb_typeof("import_rows"."validation_errors") = 'array');--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_row_outcome_check" CHECK ("import_rows"."outcome" IS NULL OR "import_rows"."outcome" IN ('created', 'updated', 'skipped', 'failed', 'conflict'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_import_batch_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  uploader_status membership_status;
  approver_status membership_status;
  actual_rows integer;
  min_row integer;
  max_row integer;
  incomplete_rows integer;
  failed_rows integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.academic_session_id IS NULL THEN
      RAISE EXCEPTION 'Import batch requires an academic session context';
    END IF;
    SELECT status INTO uploader_status FROM institution_memberships
      WHERE institution_id = NEW.institution_id AND user_id = NEW.uploaded_by_user_id;
    IF uploader_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'Import uploader must have an active institution membership';
    END IF;
    IF NEW.status <> 'created' THEN
      RAISE EXCEPTION 'Import batches must start in created status';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status IN ('committed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'Terminal import batches are immutable';
  END IF;
  IF OLD.status <> 'created' AND (NEW.total_rows IS DISTINCT FROM OLD.total_rows OR NEW.uploaded_at IS DISTINCT FROM OLD.uploaded_at) THEN
    RAISE EXCEPTION 'Uploaded import row count and timestamp are immutable';
  END IF;
  IF OLD.status IN ('approved', 'committing', 'committed', 'commit_failed')
    AND (NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id OR NEW.approved_at IS DISTINCT FROM OLD.approved_at) THEN
    RAISE EXCEPTION 'Import approval attribution is immutable after approval';
  END IF;

  IF NEW.institution_id IS DISTINCT FROM OLD.institution_id
    OR NEW.academic_session_id IS DISTINCT FROM OLD.academic_session_id
    OR NEW.uploaded_by_user_id IS DISTINCT FROM OLD.uploaded_by_user_id
    OR NEW.source_checksum IS DISTINCT FROM OLD.source_checksum
    OR NEW.template_version IS DISTINCT FROM OLD.template_version
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Import batch source and tenant context are immutable';
  END IF;

  IF NEW.approved_by_user_id IS NOT NULL THEN
    SELECT status INTO approver_status FROM institution_memberships
      WHERE institution_id = NEW.institution_id AND user_id = NEW.approved_by_user_id;
    IF approver_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'Import approver must have an active institution membership';
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'created' AND NEW.status IN ('uploaded', 'cancelled')) OR
      (OLD.status = 'uploaded' AND NEW.status IN ('validated', 'review_required', 'rejected', 'cancelled')) OR
      (OLD.status IN ('validated', 'review_required') AND NEW.status IN ('approved', 'rejected', 'cancelled')) OR
      (OLD.status = 'approved' AND NEW.status IN ('committing', 'cancelled')) OR
      (OLD.status = 'committing' AND NEW.status IN ('committed', 'commit_failed')) OR
      (OLD.status = 'commit_failed' AND NEW.status IN ('committing', 'cancelled'))
    ) THEN
      RAISE EXCEPTION 'Invalid import batch status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  IF NEW.status = 'uploaded' AND OLD.status = 'created' THEN
    SELECT count(*)::integer, min(row_number), max(row_number)
      INTO actual_rows, min_row, max_row
      FROM import_rows
      WHERE institution_id = NEW.institution_id AND import_batch_id = NEW.id;
    IF NEW.uploaded_at IS NULL OR NEW.total_rows < 1 OR actual_rows <> NEW.total_rows OR min_row <> 1 OR max_row <> NEW.total_rows THEN
      RAISE EXCEPTION 'Uploaded import batch row count and sequence must match total_rows';
    END IF;
  END IF;

  IF NEW.status IN ('approved', 'committing', 'committed', 'commit_failed')
    AND (NEW.approved_by_user_id IS NULL OR NEW.approved_at IS NULL) THEN
    RAISE EXCEPTION 'Approved import batches require an approver and approval timestamp';
  END IF;

  IF NEW.status = 'committed' THEN
    IF NEW.committed_at IS NULL THEN
      RAISE EXCEPTION 'Committed import batches require committed_at';
    END IF;
    SELECT count(*)::integer INTO incomplete_rows FROM import_rows
      WHERE institution_id = NEW.institution_id AND import_batch_id = NEW.id
        AND (outcome IS NULL OR outcome NOT IN ('created', 'updated', 'skipped'));
    IF incomplete_rows <> 0 THEN
      RAISE EXCEPTION 'Committed import batches cannot contain unresolved or failed rows';
    END IF;
  END IF;

  IF NEW.status = 'commit_failed' THEN
    SELECT count(*)::integer INTO failed_rows FROM import_rows
      WHERE institution_id = NEW.institution_id AND import_batch_id = NEW.id
        AND outcome IN ('failed', 'conflict');
    IF failed_rows = 0 THEN
      RAISE EXCEPTION 'A failed import commit must identify failed or conflicting rows';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER import_batch_integrity_guard
BEFORE INSERT OR UPDATE ON import_batches
FOR EACH ROW EXECUTE FUNCTION guard_import_batch_integrity();--> statement-breakpoint

CREATE OR REPLACE FUNCTION guard_import_row_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  batch_status import_batch_status;
  batch_total_rows integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT status, total_rows INTO batch_status, batch_total_rows FROM import_batches
      WHERE institution_id = NEW.institution_id AND id = NEW.import_batch_id FOR UPDATE;
    IF batch_status IS DISTINCT FROM 'created' THEN
      RAISE EXCEPTION 'Import rows can only be added while the batch is created';
    END IF;
    IF NEW.row_number > batch_total_rows THEN
      RAISE EXCEPTION 'Import row number exceeds batch total_rows';
    END IF;
    RETURN NEW;
  END IF;

  SELECT status INTO batch_status FROM import_batches
    WHERE institution_id = OLD.institution_id AND id = OLD.import_batch_id FOR UPDATE;

  IF TG_OP = 'DELETE' THEN
    IF batch_status IS DISTINCT FROM 'created' THEN
      RAISE EXCEPTION 'Import rows cannot be deleted after upload';
    END IF;
    RETURN OLD;
  END IF;

  IF batch_status IN ('committed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'Import rows in terminal batches are immutable';
  END IF;
  IF NEW.institution_id IS DISTINCT FROM OLD.institution_id
    OR NEW.import_batch_id IS DISTINCT FROM OLD.import_batch_id
    OR NEW.row_number IS DISTINCT FROM OLD.row_number
    OR NEW.raw_data IS DISTINCT FROM OLD.raw_data
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Import row source data and batch context are immutable';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER import_row_integrity_guard
BEFORE INSERT OR UPDATE OR DELETE ON import_rows
FOR EACH ROW EXECUTE FUNCTION guard_import_row_integrity();
