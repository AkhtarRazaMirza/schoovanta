import { date, foreignKey, index, pgTable, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import {
  idColumn,
  createdAtColumn,
  updatedAtColumn,
  institutionIdColumn,
} from '../common/columns.js';
import { studentStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
export const students = pgTable(
  'students',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    admissionNumber: varchar('admission_number', { length: 64 }),
    fullName: varchar('full_name', { length: 180 }).notNull(),
    dateOfBirth: date('date_of_birth'),
    admissionDate: date('admission_date').notNull(),
    status: studentStatusEnum('status').default('active').notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'student_institution_fk',
    }),
    uniqueIndex('student_admission_number_unique').on(t.institutionId, t.admissionNumber),
    uniqueIndex('student_tenant_id_unique').on(t.institutionId, t.id),
    index('student_tenant_name_idx').on(t.institutionId, t.fullName),
  ],
);
