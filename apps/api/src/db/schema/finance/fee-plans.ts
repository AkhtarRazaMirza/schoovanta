import { boolean, foreignKey, pgTable, text, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import {
  createdAtColumn,
  idColumn,
  institutionIdColumn,
  updatedAtColumn,
} from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';

export const feePlans = pgTable(
  'fee_plans',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    code: varchar('code', { length: 60 }).notNull(),
    name: varchar('name', { length: 140 }).notNull(),
    description: text('description'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'fee_plan_institution_fk',
    }),
    uniqueIndex('fee_plan_code_unique').on(t.institutionId, t.code),
    uniqueIndex('fee_plan_tenant_id_unique').on(t.institutionId, t.id),
  ],
);
