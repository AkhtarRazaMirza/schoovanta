CREATE TYPE "public"."outbox_status" AS ENUM('pending', 'processing', 'retry_scheduled', 'provider_accepted', 'delivered', 'failed_terminal', 'delivery_unknown');--> statement-breakpoint
CREATE TYPE "public"."owner_seat_status" AS ENUM('pending', 'active', 'vacated');--> statement-breakpoint
CREATE TYPE "public"."totp_factor_status" AS ENUM('pending', 'active', 'revoked');--> statement-breakpoint
ALTER TYPE "public"."institution_status" ADD VALUE 'onboarding_pending' BEFORE 'active';--> statement-breakpoint
ALTER TYPE "public"."institution_status" ADD VALUE 'restricted' BEFORE 'suspended';--> statement-breakpoint
CREATE TABLE "institution_owner_seats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institution_id" uuid NOT NULL,
	"seat_number" smallint NOT NULL,
	"user_id" uuid,
	"membership_id" uuid,
	"invitation_id" uuid,
	"status" "owner_seat_status" DEFAULT 'pending' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "owner_seat_number_check" CHECK ("institution_owner_seats"."seat_number" IN (1, 2))
);
--> statement-breakpoint
CREATE TABLE "platform_totp_factors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "totp_factor_status" DEFAULT 'pending' NOT NULL,
	"key_version" varchar(32) NOT NULL,
	"encrypted_secret" text NOT NULL,
	"iv" varchar(64) NOT NULL,
	"auth_tag" varchar(64) NOT NULL,
	"last_verified_step" bigint DEFAULT -1 NOT NULL,
	"activated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_backup_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"code_hash" varchar(128) NOT NULL,
	"consumed_at" timestamp with time zone,
	"invalidated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_mfa_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"factor_id" uuid NOT NULL,
	"action" varchar(80) NOT NULL,
	"institution_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_delivery_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invitation_id" uuid NOT NULL,
	"recipient_email" varchar(254) NOT NULL,
	"encrypted_payload" text,
	"key_version" varchar(32),
	"iv" varchar(64),
	"auth_tag" varchar(64),
	"provider_idempotency_key" varchar(128) NOT NULL,
	"provider_message_id" varchar(128),
	"status" "outbox_status" DEFAULT 'pending' NOT NULL,
	"claim_count" integer DEFAULT 0 NOT NULL,
	"provider_attempt_count" integer DEFAULT 0 NOT NULL,
	"locked_by" varchar(128),
	"lease_generation" bigint DEFAULT 0 NOT NULL,
	"lease_expires_at" timestamp with time zone,
	"first_dispatched_at" timestamp with time zone,
	"last_dispatched_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"provider_accepted_at" timestamp with time zone,
	"last_error_code" varchar(120),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "security_notification_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"event_type" varchar(80) NOT NULL,
	"recipient_email" varchar(254) NOT NULL,
	"in_app_read_at" timestamp with time zone,
	"provider_idempotency_key" varchar(128) NOT NULL,
	"provider_message_id" varchar(128),
	"status" "outbox_status" DEFAULT 'pending' NOT NULL,
	"claim_count" integer DEFAULT 0 NOT NULL,
	"provider_attempt_count" integer DEFAULT 0 NOT NULL,
	"manual_retry_count" integer DEFAULT 0 NOT NULL,
	"locked_by" varchar(128),
	"lease_generation" bigint DEFAULT 0 NOT NULL,
	"lease_expires_at" timestamp with time zone,
	"first_dispatched_at" timestamp with time zone,
	"last_dispatched_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"provider_accepted_at" timestamp with time zone,
	"last_error_code" varchar(120),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "membership_role_unique";--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "active_institution_id" uuid;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD COLUMN "revoked_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "institution_owner_seats" ADD CONSTRAINT "institution_owner_seats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_owner_seats" ADD CONSTRAINT "institution_owner_seats_invitation_id_institution_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."institution_invitations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_owner_seats" ADD CONSTRAINT "owner_seat_institution_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_owner_seats" ADD CONSTRAINT "owner_seat_membership_tenant_fk" FOREIGN KEY ("institution_id","membership_id") REFERENCES "public"."institution_memberships"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_totp_factors" ADD CONSTRAINT "platform_totp_factors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_backup_codes" ADD CONSTRAINT "platform_backup_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_mfa_challenges" ADD CONSTRAINT "platform_mfa_challenges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_mfa_challenges" ADD CONSTRAINT "platform_mfa_challenges_factor_id_platform_totp_factors_id_fk" FOREIGN KEY ("factor_id") REFERENCES "public"."platform_totp_factors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_mfa_challenges" ADD CONSTRAINT "platform_mfa_challenges_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_delivery_outbox" ADD CONSTRAINT "email_delivery_outbox_invitation_id_institution_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."institution_invitations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_notification_outbox" ADD CONSTRAINT "security_notification_outbox_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "institution_owner_seat_number_unique" ON "institution_owner_seats" USING btree ("institution_id","seat_number");--> statement-breakpoint
CREATE UNIQUE INDEX "institution_owner_seat_invitation_unique" ON "institution_owner_seats" USING btree ("invitation_id") WHERE "institution_owner_seats"."invitation_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "institution_owner_seat_user_unique" ON "institution_owner_seats" USING btree ("institution_id","user_id") WHERE "institution_owner_seats"."user_id" IS NOT NULL AND "institution_owner_seats"."status" IN ('pending', 'active');--> statement-breakpoint
CREATE UNIQUE INDEX "platform_totp_active_user_unique" ON "platform_totp_factors" USING btree ("user_id") WHERE "platform_totp_factors"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "platform_totp_pending_user_unique" ON "platform_totp_factors" USING btree ("user_id") WHERE "platform_totp_factors"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "platform_backup_code_unique" ON "platform_backup_codes" USING btree ("user_id","batch_id","code_hash");--> statement-breakpoint
CREATE INDEX "platform_backup_code_active_idx" ON "platform_backup_codes" USING btree ("user_id","consumed_at","invalidated_at");--> statement-breakpoint
CREATE INDEX "platform_mfa_challenge_lookup_idx" ON "platform_mfa_challenges" USING btree ("user_id","action","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "email_delivery_outbox_invitation_unique" ON "email_delivery_outbox" USING btree ("invitation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "email_delivery_outbox_idempotency_unique" ON "email_delivery_outbox" USING btree ("provider_idempotency_key");--> statement-breakpoint
CREATE INDEX "email_delivery_outbox_claim_idx" ON "email_delivery_outbox" USING btree ("status","next_attempt_at","lease_expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "security_notification_outbox_idempotency_unique" ON "security_notification_outbox" USING btree ("provider_idempotency_key");--> statement-breakpoint
CREATE INDEX "security_notification_outbox_claim_idx" ON "security_notification_outbox" USING btree ("status","next_attempt_at","lease_expires_at");--> statement-breakpoint
CREATE INDEX "security_notification_outbox_user_idx" ON "security_notification_outbox" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_active_institution_id_institutions_id_fk" FOREIGN KEY ("active_institution_id") REFERENCES "public"."institutions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD CONSTRAINT "membership_roles_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_active_institution_idx" ON "sessions" USING btree ("active_institution_id");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_role_active_unique" ON "membership_roles" USING btree ("institution_id","membership_id","role") WHERE "membership_roles"."revoked_at" IS NULL;