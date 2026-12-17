import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { studentPlacements } from './student-placements.js';
import { students } from './students.js';
import { sectionOfferings } from '../school/section-offerings.js';
import { users } from '../identity/users.js';

export const sectionTransferRequests = pgTable(
  'section_transfer_requests',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    schoolClassId: uuid('school_class_id').notNull(),
    classOfferingId: uuid('class_offering_id').notNull(),
    academicSessionId: uuid('academic_session_id').notNull(),
    currentPlacementId: uuid('current_placement_id').notNull(),
    currentSectionOfferingId: uuid('current_section_offering_id').notNull(),
    requestedSectionOfferingId: uuid('requested_section_offering_id').notNull(),
    resultingPlacementId: uuid('resulting_placement_id'),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    decisionByUserId: uuid('decision_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    status: varchar('status', { length: 16 }).default('pending').notNull(),
    requestReason: text('request_reason'),
    decisionReason: text('decision_reason'),
    approvedEffectiveDate: date('approved_effective_date'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'section_transfer_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'section_transfer_student_tenant_fk',
    }),
    foreignKey({
      columns: [
        t.institutionId,
        t.currentPlacementId,
        t.studentId,
        t.classOfferingId,
        t.schoolClassId,
        t.academicSessionId,
        t.currentSectionOfferingId,
      ],
      foreignColumns: [
        studentPlacements.institutionId,
        studentPlacements.id,
        studentPlacements.studentId,
        studentPlacements.classOfferingId,
        studentPlacements.schoolClassId,
        studentPlacements.academicSessionId,
        studentPlacements.sectionOfferingId,
      ],
      name: 'section_transfer_current_placement_scope_fk',
    }),
    foreignKey({
      columns: [
        t.institutionId,
        t.requestedSectionOfferingId,
        t.classOfferingId,
        t.schoolClassId,
        t.academicSessionId,
      ],
      foreignColumns: [
        sectionOfferings.institutionId,
        sectionOfferings.id,
        sectionOfferings.classOfferingId,
        sectionOfferings.schoolClassId,
        sectionOfferings.academicSessionId,
      ],
      name: 'section_transfer_destination_scope_fk',
    }),
    foreignKey({
      columns: [
        t.institutionId,
        t.resultingPlacementId,
        t.studentId,
        t.classOfferingId,
        t.schoolClassId,
        t.academicSessionId,
        t.requestedSectionOfferingId,
      ],
      foreignColumns: [
        studentPlacements.institutionId,
        studentPlacements.id,
        studentPlacements.studentId,
        studentPlacements.classOfferingId,
        studentPlacements.schoolClassId,
        studentPlacements.academicSessionId,
        studentPlacements.sectionOfferingId,
      ],
      name: 'section_transfer_result_placement_scope_fk',
    }),
    uniqueIndex('section_transfer_tenant_id_unique').on(t.institutionId, t.id),
    index('section_transfer_status_idx').on(t.institutionId, t.status, t.createdAt),
    check(
      'section_transfer_status_check',
      sql`${t.status} IN ('pending','approved','rejected','cancelled')`,
    ),
    check(
      'section_transfer_different_destination_check',
      sql`${t.currentSectionOfferingId} <> ${t.requestedSectionOfferingId}`,
    ),
    check(
      'section_transfer_approval_fields_check',
      sql`(${t.status} NOT IN ('approved','rejected')) OR (${t.decisionByUserId} IS NOT NULL AND ${t.decidedAt} IS NOT NULL)`,
    ),
    check(
      'section_transfer_approved_result_required',
      sql`${t.status} <> 'approved' OR (${t.approvedEffectiveDate} IS NOT NULL AND ${t.resultingPlacementId} IS NOT NULL)`,
    ),
  ],
);
