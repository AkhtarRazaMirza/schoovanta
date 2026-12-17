import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { sql } from 'drizzle-orm';
import { academicSessions } from '../school/academic-sessions.js';
import { institutionMemberships } from '../tenant/institution-memberships.js';
import { importBatchStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
export const importBatches = pgTable(
  'import_batches',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    academicSessionId: uuid('academic_session_id'),
    uploadedByUserId: uuid('uploaded_by_user_id').notNull(),
    approvedByUserId: uuid('approved_by_user_id'),
    status: importBatchStatusEnum('status').default('created').notNull(),
    templateVersion: varchar('template_version', { length: 40 }),
    sourceChecksum: varchar('source_checksum', { length: 128 }),
    totalRows: integer('total_rows').default(0).notNull(),
    validationSummary: jsonb('validation_summary')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    committedAt: timestamp('committed_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'import_batch_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.academicSessionId],
      foreignColumns: [academicSessions.institutionId, academicSessions.id],
      name: 'import_batch_session_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.uploadedByUserId],
      foreignColumns: [institutionMemberships.institutionId, institutionMemberships.userId],
      name: 'import_batch_uploader_membership_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.approvedByUserId],
      foreignColumns: [institutionMemberships.institutionId, institutionMemberships.userId],
      name: 'import_batch_approver_membership_fk',
    }),
    uniqueIndex('import_batch_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('import_batch_source_checksum_unique')
      .on(t.institutionId, t.sourceChecksum)
      .where(sql`${t.sourceChecksum} IS NOT NULL`),
    index('import_batch_tenant_status_idx').on(t.institutionId, t.status),
    index('import_batch_tenant_session_idx').on(t.institutionId, t.academicSessionId),
    check('import_batch_total_rows_nonnegative', sql`${t.totalRows} >= 0`),
  ],
);
