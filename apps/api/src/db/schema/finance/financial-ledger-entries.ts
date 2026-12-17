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
import { financialLedgerDirectionEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
import { students } from '../people/students.js';
import { academicSessions } from '../school/academic-sessions.js';
import { financialEvents } from './financial-events.js';
import { users } from '../identity/users.js';

export const financialLedgerEntries = pgTable(
  'financial_ledger_entries',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    academicSessionId: uuid('academic_session_id').notNull(),
    financialEventId: uuid('financial_event_id').notNull(),
    effectiveDate: date('effective_date').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true }).defaultNow().notNull(),
    currency: varchar('currency', { length: 3 }).notNull(),
    amountPaise: integer('amount_paise').notNull(),
    direction: financialLedgerDirectionEnum('direction').notNull(),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'financial_ledger_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'financial_ledger_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.academicSessionId],
      foreignColumns: [academicSessions.institutionId, academicSessions.id],
      name: 'financial_ledger_session_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.financialEventId, t.studentId],
      foreignColumns: [
        financialEvents.institutionId,
        financialEvents.id,
        financialEvents.studentId,
      ],
      name: 'financial_ledger_event_student_tenant_fk',
    }),
    uniqueIndex('financial_ledger_tenant_id_unique').on(t.institutionId, t.id),
    index('financial_ledger_student_session_date_idx').on(
      t.institutionId,
      t.studentId,
      t.academicSessionId,
      t.effectiveDate,
    ),
    index('financial_ledger_event_idx').on(t.institutionId, t.financialEventId),
    check('financial_ledger_amount_positive', sql`${t.amountPaise} > 0`),
  ],
);
