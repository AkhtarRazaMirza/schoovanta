import { boolean, check, foreignKey, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { attendanceStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
import { attendanceSessions } from './attendance-sessions.js';
import { students } from '../people/students.js';
import { studentPlacements } from '../people/student-placements.js';
import { users } from '../identity/users.js';
export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    attendanceSessionId: uuid('attendance_session_id').notNull(),
    studentPlacementId: uuid('student_placement_id').notNull(),
    studentId: uuid('student_id').notNull(),
    classOfferingId: uuid('class_offering_id').notNull(),
    academicSessionId: uuid('academic_session_id').notNull(),
    sectionOfferingId: uuid('section_offering_id'),
    sectionScopeKey: uuid('section_scope_key')
      .notNull()
      .generatedAlwaysAs(
        sql`COALESCE(section_offering_id, '00000000-0000-0000-0000-000000000000'::uuid)`,
      ),
    status: attendanceStatusEnum('status').notNull(),
    isLate: boolean('is_late').default(false).notNull(),
    markedByUserId: uuid('marked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'attendance_record_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.attendanceSessionId, t.classOfferingId, t.academicSessionId],
      foreignColumns: [
        attendanceSessions.institutionId,
        attendanceSessions.id,
        attendanceSessions.classOfferingId,
        attendanceSessions.academicSessionId,
      ],
      name: 'attendance_record_session_scope_fk',
    }),
    foreignKey({
      columns: [
        t.institutionId,
        t.studentPlacementId,
        t.classOfferingId,
        t.academicSessionId,
        t.studentId,
      ],
      foreignColumns: [
        studentPlacements.institutionId,
        studentPlacements.id,
        studentPlacements.classOfferingId,
        studentPlacements.academicSessionId,
        studentPlacements.studentId,
      ],
      name: 'attendance_record_placement_scope_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.attendanceSessionId, t.sectionScopeKey],
      foreignColumns: [
        attendanceSessions.institutionId,
        attendanceSessions.id,
        attendanceSessions.sectionScopeKey,
      ],
      name: 'attendance_record_session_section_scope_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentPlacementId, t.sectionScopeKey],
      foreignColumns: [
        studentPlacements.institutionId,
        studentPlacements.id,
        studentPlacements.sectionScopeKey,
      ],
      name: 'attendance_record_placement_section_scope_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'attendance_record_student_tenant_fk',
    }),
    uniqueIndex('attendance_record_student_session_unique').on(
      t.institutionId,
      t.attendanceSessionId,
      t.studentId,
    ),
    uniqueIndex('attendance_record_tenant_id_unique').on(t.institutionId, t.id),
    check('attendance_late_requires_present', sql`NOT ${t.isLate} OR ${t.status} = 'present'`),
  ],
);
