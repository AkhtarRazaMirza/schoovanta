import { boolean, foreignKey, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { schoolClasses } from './classes.js';
import { academicSessions } from './academic-sessions.js';
export const classOfferings = pgTable(
  'class_offerings',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    schoolClassId: uuid('school_class_id').notNull(),
    academicSessionId: uuid('academic_session_id').notNull(),
    sectionsEnabled: boolean('sections_enabled').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'class_offering_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.schoolClassId],
      foreignColumns: [schoolClasses.institutionId, schoolClasses.id],
      name: 'class_offering_class_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.academicSessionId],
      foreignColumns: [academicSessions.institutionId, academicSessions.id],
      name: 'class_offering_session_tenant_fk',
    }),
    uniqueIndex('class_offering_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('class_offering_tenant_class_session_unique').on(
      t.institutionId,
      t.schoolClassId,
      t.academicSessionId,
    ),
    uniqueIndex('class_offering_tenant_id_section_mode_unique').on(
      t.institutionId,
      t.id,
      t.sectionsEnabled,
    ),
    uniqueIndex('class_offering_tenant_id_class_session_unique').on(
      t.institutionId,
      t.id,
      t.schoolClassId,
      t.academicSessionId,
    ),
  ],
);
