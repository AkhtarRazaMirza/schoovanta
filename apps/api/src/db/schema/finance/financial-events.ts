import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { financialEventTypeEnum } from '../common/enums.js';
import { financialPeriods } from './financial-periods.js';
import { institutions } from '../tenant/institutions.js';
import { students } from '../people/students.js';
import { studentEnrollments } from '../people/student-enrollments.js';
import { academicSessions } from '../school/academic-sessions.js';
import { users } from '../identity/users.js';

export const financialEvents = pgTable(
  'financial_events',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    studentEnrollmentId: uuid('student_enrollment_id'),
    academicSessionId: uuid('academic_session_id').notNull(),
    financialPeriodId: uuid('financial_period_id').notNull(),
    eventType: financialEventTypeEnum('event_type').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: varchar('currency', { length: 3 }).default('INR').notNull(),
    effectiveDate: date('effective_date').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true }).defaultNow().notNull(),
    sourceResourceType: varchar('source_resource_type', { length: 80 }).notNull(),
    sourceResourceId: varchar('source_resource_id', { length: 128 }).notNull(),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedByUserId: uuid('approved_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    reason: varchar('reason', { length: 1000 }),
    reference: varchar('reference', { length: 160 }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestId: varchar('request_id', { length: 128 }),
    reversesEventId: uuid('reverses_event_id'),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'financial_event_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'financial_event_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentEnrollmentId, t.studentId],
      foreignColumns: [
        studentEnrollments.institutionId,
        studentEnrollments.id,
        studentEnrollments.studentId,
      ],
      name: 'financial_event_enrollment_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.academicSessionId],
      foreignColumns: [academicSessions.institutionId, academicSessions.id],
      name: 'financial_event_session_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.financialPeriodId],
      foreignColumns: [financialPeriods.institutionId, financialPeriods.id],
      name: 'financial_event_period_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.reversesEventId],
      foreignColumns: [t.institutionId, t.id],
      name: 'financial_event_reversal_tenant_fk',
    }),
    uniqueIndex('financial_event_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('financial_event_tenant_id_student_unique').on(t.institutionId, t.id, t.studentId),
    uniqueIndex('financial_event_idempotency_unique').on(
      t.institutionId,
      t.actorUserId,
      t.eventType,
      t.idempotencyKey,
    ),
    index('financial_event_student_date_idx').on(t.institutionId, t.studentId, t.effectiveDate),
    check('financial_event_amount_positive', sql`${t.amountPaise} > 0`),
    check(
      'financial_event_reversal_reference_check',
      sql`(${t.eventType} IN ('allocation_reversed', 'payment_reversed', 'cheque_returned') AND ${t.reversesEventId} IS NOT NULL) OR (${t.eventType} NOT IN ('allocation_reversed', 'payment_reversed', 'cheque_returned') AND ${t.reversesEventId} IS NULL)`,
    ),
  ],
);
