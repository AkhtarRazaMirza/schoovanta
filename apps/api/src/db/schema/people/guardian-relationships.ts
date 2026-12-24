import {
  boolean,
  check,
  foreignKey,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
  timestamp,
} from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { sql } from 'drizzle-orm';
import { institutions } from '../tenant/institutions.js';
import { students } from './students.js';
import { guardianContacts } from './guardian-contacts.js';
import { users } from '../identity/users.js';
export const guardianRelationships = pgTable(
  'guardian_relationships',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    studentId: uuid('student_id').notNull(),
    guardianContactId: uuid('guardian_contact_id').notNull(),
    relationship: varchar('relationship', { length: 60 }).notNull(),
    isPrimary: boolean('is_primary').default(false).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verificationMethod: varchar('verification_method', { length: 40 }),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check(
      'guardian_relationship_verification_method_check',
      sql.raw(
        "verification_method IS NULL OR verification_method IN ('in_person', 'school_record', 'document_sighted', 'phone_confirmation', 'other_approved_process')",
      ),
    ),
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'guardian_relationship_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.id],
      name: 'guardian_relationship_student_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.guardianContactId],
      foreignColumns: [guardianContacts.institutionId, guardianContacts.id],
      name: 'guardian_relationship_contact_tenant_fk',
    }),
    uniqueIndex('guardian_relationship_unique').on(
      t.institutionId,
      t.studentId,
      t.guardianContactId,
    ),
    uniqueIndex('guardian_relationship_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('guardian_relationship_one_primary_unique')
      .on(t.institutionId, t.studentId)
      .where(sql`${t.isPrimary} = true`),
  ],
);
