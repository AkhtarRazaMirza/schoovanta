import {
  boolean,
  check,
  foreignKey,
  integer,
  pgTable,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
export const schoolClasses = pgTable(
  'school_classes',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    name: varchar('name', { length: 80 }).notNull(),
    sortOrder: integer('sort_order').notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'school_class_institution_fk',
    }),
    uniqueIndex('school_class_name_unique').on(t.institutionId, t.name),
    uniqueIndex('school_class_tenant_id_unique').on(t.institutionId, t.id),
    check('school_class_sort_order_nonnegative', sql`${t.sortOrder} >= 0`),
  ],
);
