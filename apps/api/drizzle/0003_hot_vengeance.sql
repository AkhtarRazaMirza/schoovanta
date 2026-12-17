CREATE TABLE "payment_allocation_reversals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"allocation_id" uuid NOT NULL,
	"financial_event_id" uuid NOT NULL,
	"amount_paise" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_allocation_reversal_amount_positive" CHECK ("payment_allocation_reversals"."amount_paise" > 0)
);--> statement-breakpoint
CREATE TABLE "payment_receipt_voids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"replacement_receipt_id" uuid,
	"voided_by_user_id" uuid NOT NULL,
	"voided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" varchar(500) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "payment_allocation_reversal_event_unique" ON "payment_allocation_reversals" USING btree ("institution_id","financial_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_receipt_void_once_unique" ON "payment_receipt_voids" USING btree ("institution_id","receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_allocation_tenant_id_unique" ON "payment_allocations" USING btree ("institution_id","id");--> statement-breakpoint
ALTER TABLE "payment_allocation_reversals" ADD CONSTRAINT "payment_allocation_reversal_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocation_reversals" ADD CONSTRAINT "payment_allocation_reversal_allocation_tenant_fk" FOREIGN KEY ("institution_id","allocation_id") REFERENCES "public"."payment_allocations"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocation_reversals" ADD CONSTRAINT "payment_allocation_reversal_event_tenant_fk" FOREIGN KEY ("institution_id","financial_event_id") REFERENCES "public"."financial_events"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipt_voids" ADD CONSTRAINT "payment_receipt_voids_voided_by_user_id_users_id_fk" FOREIGN KEY ("voided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipt_voids" ADD CONSTRAINT "payment_receipt_void_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipt_voids" ADD CONSTRAINT "payment_receipt_void_receipt_tenant_fk" FOREIGN KEY ("institution_id","receipt_id") REFERENCES "public"."payment_receipts"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipt_voids" ADD CONSTRAINT "payment_receipt_void_replacement_tenant_fk" FOREIGN KEY ("institution_id","replacement_receipt_id") REFERENCES "public"."payment_receipts"("institution_id","id") ON DELETE no action ON UPDATE no action;
