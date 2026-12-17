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
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { students } from '../people/students.js';
import { feeRecords } from './fee-records.js';
import { institutionPaymentMethods } from './institution-payment-methods.js';
import { users } from '../identity/users.js';
import { feePaymentStatusEnum } from '../common/enums.js';
import { academicSessions } from '../school/academic-sessions.js';
import { financialEvents } from './financial-events.js';
export const feePayments = pgTable(
  'fee_payments',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    feeRecordId: uuid('fee_record_id'),
    academicSessionId: uuid('academic_session_id').notNull(),
    status: feePaymentStatusEnum('status').default('posted').notNull(),
    financialEventId: uuid('financial_event_id'),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    paymentMethodId: uuid('payment_method_id').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: varchar('currency', { length: 3 }).default('INR').notNull(),
    paidOn: date('paid_on').notNull(),
    externalReference: varchar('external_reference', { length: 120 }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestFingerprint: varchar('request_fingerprint', { length: 128 }).notNull(),
    notes: varchar('notes', { length: 1000 }),
    recordedByUserId: uuid('recorded_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'fee_payment_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'fee_payment_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.academicSessionId],
      foreignColumns: [academicSessions.institutionId, academicSessions.id],
      name: 'fee_payment_session_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.financialEventId, t.studentId],
      foreignColumns: [
        financialEvents.institutionId,
        financialEvents.id,
        financialEvents.studentId,
      ],
      name: 'fee_payment_event_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.feeRecordId, t.studentId],
      foreignColumns: [feeRecords.institutionId, feeRecords.id, feeRecords.studentId],
      name: 'fee_payment_fee_record_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.paymentMethodId],
      foreignColumns: [institutionPaymentMethods.institutionId, institutionPaymentMethods.id],
      name: 'fee_payment_method_tenant_fk',
    }),
    uniqueIndex('fee_payment_tenant_idempotency_unique').on(t.institutionId, t.idempotencyKey),
    uniqueIndex('fee_payment_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('fee_payment_financial_event_unique')
      .on(t.institutionId, t.financialEventId)
      .where(sql`"financial_event_id" IS NOT NULL`),
    uniqueIndex('fee_payment_tenant_id_student_unique').on(t.institutionId, t.id, t.studentId),
    index('fee_payment_student_date_idx').on(t.institutionId, t.studentId, t.paidOn),
    index('fee_payment_reconciliation_daily_idx').on(
      t.institutionId,
      t.paidOn,
      t.paymentMethodId,
      t.status,
    ),
    check('fee_payment_amount_positive', sql`${t.amountPaise} > 0`),
    check(
      'fee_payment_posted_event_check',
      sql`(${t.status} = 'pending_verification' AND ${t.financialEventId} IS NULL) OR (${t.status} <> 'pending_verification' AND ${t.financialEventId} IS NOT NULL)`,
    ),
    check(
      'fee_payment_verification_check',
      sql`${t.verifiedAt} IS NULL OR ${t.verifiedByUserId} IS NOT NULL`,
    ),
  ],
);
