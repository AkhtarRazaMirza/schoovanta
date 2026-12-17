import {
  date,
  foreignKey,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { feePayments } from './fee-payments.js';

export const paymentReceipts = pgTable(
  'payment_receipts',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    paymentId: uuid('payment_id').notNull(),
    periodCode: varchar('period_code', { length: 32 }).notNull(),
    receiptNumber: varchar('receipt_number', { length: 64 }).notNull(),
    issuedOn: date('issued_on').notNull(),
    replacesReceiptId: uuid('replaces_receipt_id'),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'payment_receipt_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.paymentId],
      foreignColumns: [feePayments.institutionId, feePayments.id],
      name: 'payment_receipt_payment_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.replacesReceiptId],
      foreignColumns: [t.institutionId, t.id],
      name: 'payment_receipt_replacement_tenant_fk',
    }),
    uniqueIndex('payment_receipt_number_unique').on(t.institutionId, t.periodCode, t.receiptNumber),
    uniqueIndex('payment_receipt_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('payment_receipt_replacement_unique').on(t.institutionId, t.replacesReceiptId),
  ],
);
