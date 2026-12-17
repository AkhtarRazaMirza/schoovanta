ALTER TABLE "payment_receipts" DROP CONSTRAINT "payment_receipt_void_state_check";--> statement-breakpoint
ALTER TABLE "payment_receipts" DROP COLUMN "status";--> statement-breakpoint
ALTER TABLE "payment_receipts" DROP COLUMN "voided_at";--> statement-breakpoint
ALTER TABLE "payment_receipts" DROP COLUMN "void_reason";