import { foreignKey, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { attendanceStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
import { attendanceRecords } from './attendance-records.js';
import { users } from '../identity/users.js';
export const attendanceCorrections = pgTable(
  'attendance_corrections',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    attendanceRecordId: uuid('attendance_record_id').notNull(),
    previousStatus: attendanceStatusEnum('previous_status').notNull(),
    newStatus: attendanceStatusEnum('new_status').notNull(),
    reason: text('reason').notNull(),
    correctedByUserId: uuid('corrected_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'attendance_correction_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.attendanceRecordId],
      foreignColumns: [attendanceRecords.institutionId, attendanceRecords.id],
      name: 'attendance_correction_record_tenant_fk',
    }),
  ],
);
