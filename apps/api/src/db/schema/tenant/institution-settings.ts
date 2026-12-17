import { jsonb, pgTable, uuid } from 'drizzle-orm/pg-core';
import { createdAtColumn, updatedAtColumn } from '../common/columns.js';
import { institutions } from './institutions.js';

type AttendancePolicy = {
  markingWindow?: { opensAt?: string; closesAt?: string };
  lateCutoff?: string | null;
  holidays?: { weekdays?: number[]; dates?: string[] };
  leaveStatuses?: string[];
  excusedEnabled?: boolean;
  halfDayEnabled?: boolean;
  correctionTransitions?: Array<{ from: string; to: string }>;
  lateReportPresentation?: string;
  unmarkedStudentAlerts?: {
    enabled?: boolean;
    recipientRoles?: string[];
    deliveryChannels?: string[];
    notifyAfterMinutes?: number;
  };
};

export const institutionSettings = pgTable('institution_settings', {
  institutionId: uuid('institution_id')
    .primaryKey()
    .references(() => institutions.id, { onDelete: 'restrict' }),
  attendancePolicy: jsonb('attendance_policy').$type<AttendancePolicy>().notNull().default({}),
  calendarPolicy: jsonb('calendar_policy').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAtColumn(),
  updatedAt: updatedAtColumn(),
});
