import {
  boolean,
  check,
  foreignKey,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { academicSessions } from './academic-sessions.js';
import { schoolClasses } from './classes.js';
import { sections } from './sections.js';
import { classOfferings } from './class-offerings.js';

export const sectionOfferings = pgTable(
  'section_offerings',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    classOfferingId: uuid('class_offering_id').notNull(),
    sectionId: uuid('section_id').notNull(),
    schoolClassId: uuid('school_class_id').notNull(),
    academicSessionId: uuid('academic_session_id').notNull(),
    sectionsEnabled: boolean('sections_enabled').default(true).notNull(),
    label: varchar('label', { length: 40 }).notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'section_offering_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.classOfferingId, t.sectionsEnabled],
      foreignColumns: [
        classOfferings.institutionId,
        classOfferings.id,
        classOfferings.sectionsEnabled,
      ],
      name: 'section_offering_section_mode_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.classOfferingId, t.schoolClassId, t.academicSessionId],
      foreignColumns: [
        classOfferings.institutionId,
        classOfferings.id,
        classOfferings.schoolClassId,
        classOfferings.academicSessionId,
      ],
      name: 'section_offering_class_offering_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.sectionId, t.schoolClassId],
      foreignColumns: [sections.institutionId, sections.id, sections.schoolClassId],
      name: 'section_offering_section_class_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.schoolClassId],
      foreignColumns: [schoolClasses.institutionId, schoolClasses.id],
      name: 'section_offering_class_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.academicSessionId],
      foreignColumns: [academicSessions.institutionId, academicSessions.id],
      name: 'section_offering_session_tenant_fk',
    }),
    check('section_offering_requires_sections_enabled', sql`${t.sectionsEnabled} = true`),
    uniqueIndex('section_offering_label_unique').on(
      t.institutionId,
      t.schoolClassId,
      t.academicSessionId,
      t.label,
    ),
    uniqueIndex('section_offering_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('section_offering_tenant_id_class_session_unique').on(
      t.institutionId,
      t.id,
      t.schoolClassId,
      t.academicSessionId,
    ),
    uniqueIndex('section_offering_tenant_id_class_unique').on(
      t.institutionId,
      t.id,
      t.schoolClassId,
    ),
    uniqueIndex('section_offering_tenant_id_class_offering_unique').on(
      t.institutionId,
      t.id,
      t.classOfferingId,
    ),
    uniqueIndex('section_offering_transfer_scope_unique').on(
      t.institutionId,
      t.id,
      t.classOfferingId,
      t.schoolClassId,
      t.academicSessionId,
    ),
  ],
);
