import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  uniqueIndex,
  uuid,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { staff } from './staff.js';
import { users } from '../identity/users.js';
import { classOfferings } from '../school/class-offerings.js';
import { sectionOfferings } from '../school/section-offerings.js';
export const teacherAssignments = pgTable(
  'teacher_assignments',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    staffId: uuid('staff_id').notNull(),
    classOfferingId: uuid('class_offering_id').notNull(),
    sectionOfferingId: uuid('section_offering_id'),
    sectionsEnabled: boolean('sections_enabled').notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledByUserId: uuid('cancelled_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancellationReason: varchar('cancellation_reason', { length: 500 }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    archivedByUserId: uuid('archived_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'teacher_assignment_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.staffId],
      foreignColumns: [staff.institutionId, staff.id],
      name: 'teacher_assignment_staff_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.classOfferingId, t.sectionsEnabled],
      foreignColumns: [
        classOfferings.institutionId,
        classOfferings.id,
        classOfferings.sectionsEnabled,
      ],
      name: 'teacher_assignment_section_mode_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.classOfferingId],
      foreignColumns: [classOfferings.institutionId, classOfferings.id],
      name: 'teacher_assignment_class_offering_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.sectionOfferingId, t.classOfferingId],
      foreignColumns: [
        sectionOfferings.institutionId,
        sectionOfferings.id,
        sectionOfferings.classOfferingId,
      ],
      name: 'teacher_assignment_section_class_offering_fk',
    }),
    check(
      'teacher_assignment_section_mode_check',
      sql`${t.sectionsEnabled} = (${t.sectionOfferingId} IS NOT NULL)`,
    ),
    uniqueIndex('teacher_assignment_tenant_id_unique').on(t.institutionId, t.id),
    index('teacher_assignment_creator_idx').on(t.institutionId, t.createdByUserId),
    index('teacher_assignment_scope_idx').on(
      t.institutionId,
      t.staffId,
      t.classOfferingId,
      t.sectionOfferingId,
    ),
    check(
      'teacher_assignment_cancellation_fields_check',
      sql`(${t.cancelledAt} IS NULL AND ${t.cancellationReason} IS NULL) OR (${t.cancelledAt} IS NOT NULL AND ${t.cancellationReason} IS NOT NULL AND length(btrim(${t.cancellationReason})) >= 3)`,
    ),
    check(
      'teacher_assignment_date_range_check',
      sql`${t.endsOn} IS NULL OR ${t.endsOn} >= ${t.startsOn}`,
    ),
  ],
);
