import { boolean, foreignKey, pgTable, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import {
  idColumn,
  createdAtColumn,
  updatedAtColumn,
  institutionIdColumn,
} from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';

export const institutionPaymentMethods = pgTable(
  'institution_payment_methods',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    code: varchar('code', { length: 60 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'institution_payment_method_institution_fk',
    }),
    uniqueIndex('institution_payment_method_code_unique').on(t.institutionId, t.code),
    uniqueIndex('institution_payment_method_tenant_id_unique').on(t.institutionId, t.id),
  ],
);
