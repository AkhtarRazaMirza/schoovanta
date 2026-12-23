DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "institution_owner_seats" s
    JOIN "institution_invitations" i ON i."id" = s."invitation_id"
    WHERE s."institution_id" <> i."institution_id"
  ) THEN
    RAISE EXCEPTION 'Cannot enforce owner_seat_invitation_tenant_fk: cross-tenant owner-seat invitation references exist.';
  END IF;
END
$$;--> statement-breakpoint
CREATE UNIQUE INDEX "institution_invitation_tenant_id_unique" ON "institution_invitations" USING btree ("institution_id","id");--> statement-breakpoint
ALTER TABLE "institution_owner_seats" DROP CONSTRAINT "institution_owner_seats_invitation_id_institution_invitations_id_fk";--> statement-breakpoint
ALTER TABLE "institution_owner_seats" ADD CONSTRAINT "owner_seat_invitation_tenant_fk" FOREIGN KEY ("institution_id","invitation_id") REFERENCES "public"."institution_invitations"("institution_id","id") ON DELETE SET NULL ("invitation_id") ON UPDATE NO ACTION;
