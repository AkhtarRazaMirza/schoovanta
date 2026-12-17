import { boolean, foreignKey, pgTable, uniqueIndex, varchar, text } from 'drizzle-orm/pg-core';
import {
  idColumn,
  createdAtColumn,
  updatedAtColumn,
  institutionIdColumn,
} from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';

export const feeCategories = pgTable(
  'fee_categories',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    code: varchar('code', { length: 60 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'fee_category_institution_fk',
    }),
    uniqueIndex('fee_category_code_unique').on(t.institutionId, t.code),
    uniqueIndex('fee_category_tenant_id_unique').on(t.institutionId, t.id),
  ],
);
