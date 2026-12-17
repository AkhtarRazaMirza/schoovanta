import {
  check,
  foreignKey,
  integer,
  pgTable,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';

export const receiptSequences = pgTable(
  'receipt_sequences',
  {
    institutionId: institutionIdColumn().notNull(),
    periodCode: varchar('period_code', { length: 32 }).notNull(),
    nextNumber: integer('next_number').default(1).notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'receipt_sequence_institution_fk',
    }),
    uniqueIndex('receipt_sequence_scope_unique').on(t.institutionId, t.periodCode),
    check('receipt_sequence_next_number_positive', sql`${t.nextNumber} > 0`),
  ],
);
