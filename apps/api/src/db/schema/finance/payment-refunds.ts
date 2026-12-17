import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { refundStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
import { feePayments } from './fee-payments.js';
import { financialEvents } from './financial-events.js';
import { users } from '../identity/users.js';

export const paymentRefunds = pgTable(
  'payment_refunds',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    paymentId: uuid('payment_id').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: varchar('currency', { length: 3 }).default('INR').notNull(),
    status: refundStatusEnum('status').default('requested').notNull(),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedByUserId: uuid('approved_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    paidByUserId: uuid('paid_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
    financialEventId: uuid('financial_event_id'),
    reason: varchar('reason', { length: 1000 }).notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    paidOn: date('paid_on'),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'payment_refund_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.paymentId, t.studentId],
      foreignColumns: [feePayments.institutionId, feePayments.id, feePayments.studentId],
      name: 'payment_refund_payment_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.financialEventId, t.studentId],
      foreignColumns: [
        financialEvents.institutionId,
        financialEvents.id,
        financialEvents.studentId,
      ],
      name: 'payment_refund_event_student_tenant_fk',
    }),
    uniqueIndex('payment_refund_event_unique').on(t.institutionId, t.financialEventId),
    index('payment_refund_payment_status_idx').on(t.institutionId, t.paymentId, t.status),
    check('payment_refund_amount_positive', sql`${t.amountPaise} > 0`),
    check(
      'payment_refund_paid_event_check',
      sql`(${t.status} = 'paid' AND ${t.financialEventId} IS NOT NULL AND ${t.paidOn} IS NOT NULL AND ${t.paidByUserId} IS NOT NULL) OR (${t.status} <> 'paid' AND ${t.financialEventId} IS NULL)`,
    ),
    check(
      'payment_refund_approval_check',
      sql`${t.status} NOT IN ('approved', 'paid') OR (${t.approvedByUserId} IS NOT NULL AND ${t.approvedAt} IS NOT NULL)`,
    ),
  ],
);
