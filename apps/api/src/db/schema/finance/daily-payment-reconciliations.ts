import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  varchar,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { institutionPaymentMethods } from './institution-payment-methods.js';
import { users } from '../identity/users.js';

export const dailyPaymentReconciliations = pgTable(
  'daily_payment_reconciliations',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    reconciliationDate: date('reconciliation_date').notNull(),
    paymentMethodId: uuid('payment_method_id').notNull(),
    statementReference: varchar('statement_reference', { length: 120 }).notNull(),
    statementTotalPaise: integer('statement_total_paise').notNull(),
    systemPaymentCount: integer('system_payment_count').notNull(),
    systemTotalPaise: integer('system_total_paise').notNull(),
    variancePaise: integer('variance_paise').notNull(),
    status: varchar('status', { length: 20 }).default('variance').notNull(),
    reviewNotes: varchar('review_notes', { length: 1000 }),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'daily_payment_reconciliation_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.paymentMethodId],
      foreignColumns: [institutionPaymentMethods.institutionId, institutionPaymentMethods.id],
      name: 'daily_payment_reconciliation_method_tenant_fk',
    }),
    uniqueIndex('daily_payment_reconciliation_statement_unique').on(
      t.institutionId,
      t.reconciliationDate,
      t.paymentMethodId,
      t.statementReference,
    ),
    uniqueIndex('daily_payment_reconciliation_tenant_id_unique').on(t.institutionId, t.id),
    index('daily_payment_reconciliation_date_idx').on(
      t.institutionId,
      t.reconciliationDate,
      t.paymentMethodId,
    ),
    check(
      'daily_payment_reconciliation_statement_total_nonnegative',
      sql`${t.statementTotalPaise} >= 0`,
    ),
    check(
      'daily_payment_reconciliation_system_count_nonnegative',
      sql`${t.systemPaymentCount} >= 0`,
    ),
    check('daily_payment_reconciliation_system_total_nonnegative', sql`${t.systemTotalPaise} >= 0`),
    check(
      'daily_payment_reconciliation_variance_check',
      sql`${t.variancePaise} = ${t.statementTotalPaise} - ${t.systemTotalPaise}`,
    ),
    check(
      'daily_payment_reconciliation_status_check',
      sql`${t.status} IN ('matched', 'variance', 'reviewed')`,
    ),
    check(
      'daily_payment_reconciliation_review_check',
      sql`(${t.reviewedAt} IS NULL AND ${t.reviewedByUserId} IS NULL AND ${t.status} <> 'reviewed') OR (${t.reviewedAt} IS NOT NULL AND ${t.reviewedByUserId} IS NOT NULL AND ${t.status} = 'reviewed')`,
    ),
  ],
);
