import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { feePayments } from './fee-payments.js';
import { feeRecords } from './fee-records.js';
import { financialEvents } from './financial-events.js';

export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    paymentId: uuid('payment_id').notNull(),
    feeRecordId: uuid('fee_record_id').notNull(),
    financialEventId: uuid('financial_event_id').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: varchar('currency', { length: 3 }).default('INR').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'payment_allocation_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.paymentId, t.studentId],
      foreignColumns: [feePayments.institutionId, feePayments.id, feePayments.studentId],
      name: 'payment_allocation_payment_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.feeRecordId, t.studentId],
      foreignColumns: [feeRecords.institutionId, feeRecords.id, feeRecords.studentId],
      name: 'payment_allocation_charge_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.financialEventId, t.studentId],
      foreignColumns: [
        financialEvents.institutionId,
        financialEvents.id,
        financialEvents.studentId,
      ],
      name: 'payment_allocation_event_student_tenant_fk',
    }),
    uniqueIndex('payment_allocation_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('payment_allocation_event_unique').on(t.institutionId, t.financialEventId),
    index('payment_allocation_payment_idx').on(t.institutionId, t.paymentId),
    index('payment_allocation_charge_idx').on(t.institutionId, t.feeRecordId),
    check('payment_allocation_amount_positive', sql`${t.amountPaise} > 0`),
  ],
);
