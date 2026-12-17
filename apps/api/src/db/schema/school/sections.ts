import { foreignKey, pgTable, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { schoolClasses } from './classes.js';
export const sections = pgTable(
  'sections',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    schoolClassId: uuid('school_class_id').notNull(),
    code: varchar('code', { length: 40 }).notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'section_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.schoolClassId],
      foreignColumns: [schoolClasses.institutionId, schoolClasses.id],
      name: 'section_class_tenant_fk',
    }),
    uniqueIndex('section_code_unique').on(t.institutionId, t.schoolClassId, t.code),
    uniqueIndex('section_tenant_id_class_unique').on(t.institutionId, t.id, t.schoolClassId),
  ],
);
