import { foreignKey, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { paymentReceipts } from './payment-receipts.js';
import { users } from '../identity/users.js';

export const paymentReceiptVoids = pgTable(
  'payment_receipt_voids',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    receiptId: uuid('receipt_id').notNull(),
    replacementReceiptId: uuid('replacement_receipt_id'),
    voidedByUserId: uuid('voided_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    voidedAt: timestamp('voided_at', { withTimezone: true }).defaultNow().notNull(),
    reason: varchar('reason', { length: 500 }).notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'payment_receipt_void_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.receiptId],
      foreignColumns: [paymentReceipts.institutionId, paymentReceipts.id],
      name: 'payment_receipt_void_receipt_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.replacementReceiptId],
      foreignColumns: [paymentReceipts.institutionId, paymentReceipts.id],
      name: 'payment_receipt_void_replacement_tenant_fk',
    }),
    uniqueIndex('payment_receipt_void_once_unique').on(t.institutionId, t.receiptId),
  ],
);
