import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { isNull, sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { studentEnrollments } from './student-enrollments.js';
import { students } from './students.js';
import { classOfferings } from '../school/class-offerings.js';
import { sectionOfferings } from '../school/section-offerings.js';
import { users } from '../identity/users.js';

export const studentPlacements = pgTable(
  'student_placements',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentEnrollmentId: uuid('student_enrollment_id').notNull(),
    studentId: uuid('student_id').notNull(),
    classOfferingId: uuid('class_offering_id').notNull(),
    schoolClassId: uuid('school_class_id').notNull(),
    academicSessionId: uuid('academic_session_id').notNull(),
    sectionOfferingId: uuid('section_offering_id'),
    sectionsEnabled: boolean('sections_enabled').notNull(),
    sectionScopeKey: uuid('section_scope_key')
      .notNull()
      .generatedAlwaysAs(
        sql`COALESCE(section_offering_id, '00000000-0000-0000-0000-000000000000'::uuid)`,
      ),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on'),
    approvedByUserId: uuid('approved_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'student_placement_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentEnrollmentId, t.studentId],
      foreignColumns: [
        studentEnrollments.institutionId,
        studentEnrollments.id,
        studentEnrollments.studentId,
      ],
      name: 'student_placement_enrolment_student_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'student_placement_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.classOfferingId, t.sectionsEnabled],
      foreignColumns: [
        classOfferings.institutionId,
        classOfferings.id,
        classOfferings.sectionsEnabled,
      ],
      name: 'student_placement_section_mode_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.classOfferingId, t.schoolClassId, t.academicSessionId],
      foreignColumns: [
        classOfferings.institutionId,
        classOfferings.id,
        classOfferings.schoolClassId,
        classOfferings.academicSessionId,
      ],
      name: 'student_placement_class_offering_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.sectionOfferingId, t.schoolClassId, t.academicSessionId],
      foreignColumns: [
        sectionOfferings.institutionId,
        sectionOfferings.id,
        sectionOfferings.schoolClassId,
        sectionOfferings.academicSessionId,
      ],
      name: 'student_placement_section_offering_fk',
    }),
    check(
      'student_placement_section_mode_check',
      sql`${t.sectionsEnabled} = (${t.sectionOfferingId} IS NOT NULL)`,
    ),
    uniqueIndex('student_placement_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('student_placement_tenant_id_class_unique').on(
      t.institutionId,
      t.id,
      t.schoolClassId,
    ),
    uniqueIndex('student_placement_attendance_scope_unique').on(
      t.institutionId,
      t.id,
      t.classOfferingId,
      t.academicSessionId,
      t.studentId,
    ),
    uniqueIndex('student_placement_section_scope_unique').on(
      t.institutionId,
      t.id,
      t.sectionScopeKey,
    ),
    uniqueIndex('student_placement_transfer_scope_unique').on(
      t.institutionId,
      t.id,
      t.studentId,
      t.classOfferingId,
      t.schoolClassId,
      t.academicSessionId,
      t.sectionOfferingId,
    ),
    uniqueIndex('student_placement_one_current_per_session_unique')
      .on(t.institutionId, t.studentId, t.academicSessionId)
      .where(isNull(t.endsOn)),
    index('student_placement_history_idx').on(t.institutionId, t.studentId, t.startsOn),
    index('student_placement_attendance_lookup_idx').on(
      t.institutionId,
      t.classOfferingId,
      t.academicSessionId,
      t.sectionOfferingId,
      t.startsOn,
      t.endsOn,
    ),
    check(
      'student_placement_date_range_check',
      sql`${t.endsOn} IS NULL OR ${t.endsOn} >= ${t.startsOn}`,
    ),
  ],
);
