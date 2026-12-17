import { foreignKey, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { students } from '../people/students.js';
import { studentEnrollments } from '../people/student-enrollments.js';
import { academicSessions } from '../school/academic-sessions.js';
import { users } from '../identity/users.js';
import { feePlanVersions } from './fee-plan-versions.js';

export const feeAssignments = pgTable(
  'fee_assignments',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    studentEnrollmentId: uuid('student_enrollment_id'),
    academicSessionId: uuid('academic_session_id').notNull(),
    feePlanVersionId: uuid('fee_plan_version_id').notNull(),
    assignedByUserId: uuid('assigned_by_user_id')
      .notNull()
      .references(() => users.id, {
        onDelete: 'restrict',
      }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'fee_assignment_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'fee_assignment_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentEnrollmentId, t.studentId],
      foreignColumns: [
        studentEnrollments.institutionId,
        studentEnrollments.id,
        studentEnrollments.studentId,
      ],
      name: 'fee_assignment_enrollment_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.academicSessionId],
      foreignColumns: [academicSessions.institutionId, academicSessions.id],
      name: 'fee_assignment_session_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.feePlanVersionId],
      foreignColumns: [feePlanVersions.institutionId, feePlanVersions.id],
      name: 'fee_assignment_plan_version_tenant_fk',
    }),
    uniqueIndex('fee_assignment_student_session_version_unique').on(
      t.institutionId,
      t.studentId,
      t.academicSessionId,
      t.feePlanVersionId,
    ),
    uniqueIndex('fee_assignment_tenant_id_student_session_version_unique').on(
      t.institutionId,
      t.id,
      t.studentId,
      t.academicSessionId,
      t.feePlanVersionId,
    ),
  ],
);
