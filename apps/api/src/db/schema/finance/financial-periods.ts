import { check, date, foreignKey, index, pgTable, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { financialPeriodStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';

export const financialPeriods = pgTable(
  'financial_periods',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    status: financialPeriodStatusEnum('status').default('open').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'financial_period_institution_fk',
    }),
    uniqueIndex('financial_period_code_unique').on(t.institutionId, t.code),
    uniqueIndex('financial_period_tenant_id_unique').on(t.institutionId, t.id),
    index('financial_period_open_date_lookup_idx').on(
      t.institutionId,
      t.status,
      t.startsOn,
      t.endsOn,
    ),
    check('financial_period_date_range_check', sql`${t.endsOn} >= ${t.startsOn}`),
  ],
);
