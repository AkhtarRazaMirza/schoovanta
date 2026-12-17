import { check, date, foreignKey, index, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { enrolmentStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
import { students } from './students.js';
import { classOfferings } from '../school/class-offerings.js';
import { users } from '../identity/users.js';
export const studentEnrollments = pgTable(
  'student_enrollments',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    classOfferingId: uuid('class_offering_id').notNull(),
    schoolClassId: uuid('school_class_id').notNull(),
    academicSessionId: uuid('academic_session_id').notNull(),
    status: enrolmentStatusEnum('status').default('active').notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'student_enrolment_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'student_enrolment_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.classOfferingId, t.schoolClassId, t.academicSessionId],
      foreignColumns: [
        classOfferings.institutionId,
        classOfferings.id,
        classOfferings.schoolClassId,
        classOfferings.academicSessionId,
      ],
      name: 'student_enrolment_class_offering_fk',
    }),
    uniqueIndex('student_enrolment_student_session_unique').on(
      t.institutionId,
      t.studentId,
      t.academicSessionId,
    ),
    uniqueIndex('student_enrolment_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('student_enrolment_tenant_id_student_unique').on(
      t.institutionId,
      t.id,
      t.studentId,
    ),
    index('student_enrolment_roster_idx').on(t.institutionId, t.classOfferingId, t.status),
    index('student_enrolment_session_roster_idx').on(
      t.institutionId,
      t.academicSessionId,
      t.status,
      t.studentId,
    ),
    check(
      'student_enrolment_date_range_check',
      sql`${t.endsOn} IS NULL OR ${t.endsOn} >= ${t.startsOn}`,
    ),
  ],
);
