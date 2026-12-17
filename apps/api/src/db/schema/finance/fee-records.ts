import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { feeRecordStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
import { students } from '../people/students.js';
import { studentEnrollments } from '../people/student-enrollments.js';
import { feeCategories } from './fee-categories.js';
import { academicSessions } from '../school/academic-sessions.js';
import { financialEvents } from './financial-events.js';
import { feeAssignments } from './fee-assignments.js';
import { feePlanItems } from './fee-plan-items.js';
export const feeRecords = pgTable(
  'fee_records',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    academicSessionId: uuid('academic_session_id').notNull(),
    financialEventId: uuid('financial_event_id').notNull(),
    feeAssignmentId: uuid('fee_assignment_id'),
    feePlanItemId: uuid('fee_plan_item_id'),
    feePlanVersionId: uuid('fee_plan_version_id'),
    studentEnrollmentId: uuid('student_enrollment_id'),
    feeCategoryId: uuid('fee_category_id').notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: varchar('currency', { length: 3 }).default('INR').notNull(),
    dueDate: date('due_date'),
    status: feeRecordStatusEnum('status').default('due').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'fee_record_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'fee_record_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.academicSessionId],
      foreignColumns: [academicSessions.institutionId, academicSessions.id],
      name: 'fee_record_session_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.financialEventId, t.studentId],
      foreignColumns: [
        financialEvents.institutionId,
        financialEvents.id,
        financialEvents.studentId,
      ],
      name: 'fee_record_event_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentEnrollmentId, t.studentId],
      foreignColumns: [
        studentEnrollments.institutionId,
        studentEnrollments.id,
        studentEnrollments.studentId,
      ],
      name: 'fee_record_enrolment_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.feeCategoryId],
      foreignColumns: [feeCategories.institutionId, feeCategories.id],
      name: 'fee_record_category_tenant_fk',
    }),
    foreignKey({
      columns: [
        t.institutionId,
        t.feeAssignmentId,
        t.studentId,
        t.academicSessionId,
        t.feePlanVersionId,
      ],
      foreignColumns: [
        feeAssignments.institutionId,
        feeAssignments.id,
        feeAssignments.studentId,
        feeAssignments.academicSessionId,
        feeAssignments.feePlanVersionId,
      ],
      name: 'fee_record_assignment_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.feePlanItemId, t.feePlanVersionId, t.feeCategoryId],
      foreignColumns: [
        feePlanItems.institutionId,
        feePlanItems.id,
        feePlanItems.feePlanVersionId,
        feePlanItems.feeCategoryId,
      ],
      name: 'fee_record_plan_item_tenant_fk',
    }),
    uniqueIndex('fee_record_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('fee_record_tenant_id_student_unique').on(t.institutionId, t.id, t.studentId),
    uniqueIndex('fee_record_financial_event_unique').on(t.institutionId, t.financialEventId),
    index('fee_record_student_due_date_idx').on(
      t.institutionId,
      t.studentId,
      t.dueDate,
      t.createdAt,
    ),
    uniqueIndex('fee_record_assignment_plan_item_unique')
      .on(t.institutionId, t.feeAssignmentId, t.feePlanItemId)
      .where(sql`${t.feeAssignmentId} IS NOT NULL`),
    check(
      'fee_record_plan_assignment_pair_check',
      sql`(${t.feeAssignmentId} IS NULL AND ${t.feePlanItemId} IS NULL AND ${t.feePlanVersionId} IS NULL) OR (${t.feeAssignmentId} IS NOT NULL AND ${t.feePlanItemId} IS NOT NULL AND ${t.feePlanVersionId} IS NOT NULL)`,
    ),
    check('fee_record_amount_positive', sql`${t.amountPaise} > 0`),
  ],
);
