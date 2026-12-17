import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { isNotNull, isNull, sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { attendanceSessionStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
import { academicSessions } from '../school/academic-sessions.js';
import { schoolClasses } from '../school/classes.js';
import { classOfferings } from '../school/class-offerings.js';
import { sectionOfferings } from '../school/section-offerings.js';
import { users } from '../identity/users.js';
export const attendanceSessions = pgTable(
  'attendance_sessions',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    classOfferingId: uuid('class_offering_id').notNull(),
    academicSessionId: uuid('academic_session_id').notNull(),
    schoolClassId: uuid('school_class_id').notNull(),
    sectionOfferingId: uuid('section_offering_id'),
    sectionsEnabled: boolean('sections_enabled').notNull(),
    sectionScopeKey: uuid('section_scope_key')
      .notNull()
      .generatedAlwaysAs(
        sql`COALESCE(section_offering_id, '00000000-0000-0000-0000-000000000000'::uuid)`,
      ),
    attendanceDate: date('attendance_date').notNull(),
    status: attendanceSessionStatusEnum('status').default('draft').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedByUserId: uuid('submitted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }),
    reopenedByUserId: uuid('reopened_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reopenReason: varchar('reopen_reason', { length: 1000 }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'attendance_session_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.classOfferingId, t.sectionsEnabled],
      foreignColumns: [
        classOfferings.institutionId,
        classOfferings.id,
        classOfferings.sectionsEnabled,
      ],
      name: 'attendance_session_section_mode_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.classOfferingId, t.schoolClassId, t.academicSessionId],
      foreignColumns: [
        classOfferings.institutionId,
        classOfferings.id,
        classOfferings.schoolClassId,
        classOfferings.academicSessionId,
      ],
      name: 'attendance_session_class_offering_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.sectionOfferingId, t.schoolClassId, t.academicSessionId],
      foreignColumns: [
        sectionOfferings.institutionId,
        sectionOfferings.id,
        sectionOfferings.schoolClassId,
        sectionOfferings.academicSessionId,
      ],
      name: 'attendance_session_section_scope_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.academicSessionId],
      foreignColumns: [academicSessions.institutionId, academicSessions.id],
      name: 'attendance_session_academic_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.schoolClassId],
      foreignColumns: [schoolClasses.institutionId, schoolClasses.id],
      name: 'attendance_session_class_tenant_fk',
    }),
    check(
      'attendance_session_section_mode_check',
      sql`${t.sectionsEnabled} = (${t.sectionOfferingId} IS NOT NULL)`,
    ),
    uniqueIndex('attendance_session_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('attendance_session_attendance_scope_unique').on(
      t.institutionId,
      t.id,
      t.classOfferingId,
      t.academicSessionId,
    ),
    uniqueIndex('attendance_session_section_scope_unique').on(
      t.institutionId,
      t.id,
      t.sectionScopeKey,
    ),
    uniqueIndex('attendance_session_unsectioned_date_unique')
      .on(t.institutionId, t.classOfferingId, t.attendanceDate)
      .where(isNull(t.sectionOfferingId)),
    uniqueIndex('attendance_session_sectioned_date_unique')
      .on(t.institutionId, t.sectionOfferingId, t.attendanceDate)
      .where(isNotNull(t.sectionOfferingId)),
    index('attendance_date_idx').on(t.institutionId, t.attendanceDate),
    check(
      'attendance_submitted_fields_required',
      sql`${t.status} <> 'submitted' OR (${t.submittedAt} IS NOT NULL AND ${t.submittedByUserId} IS NOT NULL)`,
    ),
    check(
      'attendance_reopen_reason_required',
      sql`${t.status} <> 'reopened' OR (${t.reopenedAt} IS NOT NULL AND ${t.reopenedByUserId} IS NOT NULL AND coalesce(length(trim(${t.reopenReason})), 0) > 0)`,
    ),
  ],
);
