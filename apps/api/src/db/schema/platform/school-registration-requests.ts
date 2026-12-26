import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn, updatedAtColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { users } from '../identity/users.js';

export const schoolRegistrationRequests = pgTable(
  'school_registration_requests',
  {
    id: idColumn(),
    schoolName: varchar('school_name', { length: 180 }).notNull(),
    ownerName: varchar('owner_name', { length: 160 }).notNull(),
    ownerEmail: varchar('owner_email', { length: 254 }).notNull(),
    secondOwnerEmail: varchar('second_owner_email', { length: 254 }),
    phone: varchar('phone', { length: 32 }).notNull(),
    location: varchar('location', { length: 240 }).notNull(),
    message: varchar('message', { length: 1200 }),
    status: varchar('status', { length: 24 }).notNull().default('pending'),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    rejectionReason: varchar('rejection_reason', { length: 500 }),
    institutionId: uuid('institution_id').references(() => institutions.id, {
      onDelete: 'set null',
    }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      'school_registration_request_status_check',
      sql`${t.status} IN ('pending', 'under_review', 'approved', 'rejected')`,
    ),
    check(
      'school_registration_request_distinct_owners_check',
      sql`${t.secondOwnerEmail} IS NULL OR lower(${t.secondOwnerEmail}) <> lower(${t.ownerEmail})`,
    ),
    index('school_registration_request_status_created_idx').on(t.status, t.createdAt),
    index('school_registration_request_owner_email_idx').on(sql`lower(${t.ownerEmail})`),
  ],
);
