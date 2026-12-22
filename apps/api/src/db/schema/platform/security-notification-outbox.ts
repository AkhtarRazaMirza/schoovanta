import {
  bigint,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn } from '../common/columns.js';
import { outboxStatusEnum } from '../common/enums.js';
import { users } from '../identity/users.js';

export const securityNotificationOutbox = pgTable(
  'security_notification_outbox',
  {
    id: idColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    eventType: varchar('event_type', { length: 80 }).notNull(),
    recipientEmail: varchar('recipient_email', { length: 254 }).notNull(),
    inAppReadAt: timestamp('in_app_read_at', { withTimezone: true }),
    providerIdempotencyKey: varchar('provider_idempotency_key', { length: 128 }).notNull(),
    providerMessageId: varchar('provider_message_id', { length: 128 }),
    status: outboxStatusEnum('status').default('pending').notNull(),
    claimCount: integer('claim_count').default(0).notNull(),
    providerAttemptCount: integer('provider_attempt_count').default(0).notNull(),
    manualRetryCount: integer('manual_retry_count').default(0).notNull(),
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
    uniqueIndex('security_notification_outbox_idempotency_unique').on(t.providerIdempotencyKey),
    index('security_notification_outbox_claim_idx').on(t.status, t.nextAttemptAt, t.leaseExpiresAt),
    index('security_notification_outbox_user_idx').on(t.userId, t.createdAt),
  ],
);
