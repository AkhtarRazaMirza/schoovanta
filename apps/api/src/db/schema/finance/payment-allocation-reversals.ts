import {
  check,
  foreignKey,
  integer,
  pgTable,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { paymentAllocations } from './payment-allocations.js';
import { financialEvents } from './financial-events.js';

export const paymentAllocationReversals = pgTable(
  'payment_allocation_reversals',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    allocationId: uuid('allocation_id').notNull(),
    financialEventId: uuid('financial_event_id').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'payment_allocation_reversal_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.allocationId],
      foreignColumns: [paymentAllocations.institutionId, paymentAllocations.id],
      name: 'payment_allocation_reversal_allocation_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.financialEventId],
      foreignColumns: [financialEvents.institutionId, financialEvents.id],
      name: 'payment_allocation_reversal_event_tenant_fk',
    }),
    uniqueIndex('payment_allocation_reversal_event_unique').on(t.institutionId, t.financialEventId),
    check('payment_allocation_reversal_amount_positive', sql`${t.amountPaise} > 0`),
  ],
);
