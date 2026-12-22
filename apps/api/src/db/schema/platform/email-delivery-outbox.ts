import {
  bigint,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn } from '../common/columns.js';
import { outboxStatusEnum } from '../common/enums.js';
import { institutionInvitations } from '../identity/institution-invitations.js';

export const emailDeliveryOutbox = pgTable(
  'email_delivery_outbox',
  {
    id: idColumn(),
    invitationId: uuid('invitation_id')
      .notNull()
      .references(() => institutionInvitations.id, { onDelete: 'restrict' }),
    recipientEmail: varchar('recipient_email', { length: 254 }).notNull(),
    encryptedPayload: text('encrypted_payload'),
    keyVersion: varchar('key_version', { length: 32 }),
    iv: varchar('iv', { length: 64 }),
    authTag: varchar('auth_tag', { length: 64 }),
    providerIdempotencyKey: varchar('provider_idempotency_key', { length: 128 }).notNull(),
    providerMessageId: varchar('provider_message_id', { length: 128 }),
    status: outboxStatusEnum('status').default('pending').notNull(),
    claimCount: integer('claim_count').default(0).notNull(),
    providerAttemptCount: integer('provider_attempt_count').default(0).notNull(),
    lockedBy: varchar('locked_by', { length: 128 }),
    leaseGeneration: bigint('lease_generation', { mode: 'number' }).default(0).notNull(),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    firstDispatchedAt: timestamp('first_dispatched_at', { withTimezone: true }),
    lastDispatchedAt: timestamp('last_dispatched_at', { withTimezone: true }),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
    providerAcceptedAt: timestamp('provider_accepted_at', { withTimezone: true }),
    lastErrorCode: varchar('last_error_code', { length: 120 }),
    createdAt: createdAtColumn(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('email_delivery_outbox_invitation_unique').on(t.invitationId),
    uniqueIndex('email_delivery_outbox_idempotency_unique').on(t.providerIdempotencyKey),
    index('email_delivery_outbox_claim_idx').on(t.status, t.nextAttemptAt, t.leaseExpiresAt),
  ],
);
