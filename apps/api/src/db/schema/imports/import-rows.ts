import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { sql } from 'drizzle-orm';
import { institutions } from '../tenant/institutions.js';
import { importBatches } from './import-batches.js';
export const importRows = pgTable(
  'import_rows',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    importBatchId: uuid('import_batch_id').notNull(),
    rowNumber: integer('row_number').notNull(),
    rawData: jsonb('raw_data').$type<Record<string, unknown>>().notNull(),
    normalizedData: jsonb('normalized_data').$type<Record<string, unknown>>(),
    validationErrors: jsonb('validation_errors').$type<string[]>().notNull().default([]),
    outcome: varchar('outcome', { length: 24 }),
    errorMessage: text('error_message'),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'import_row_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.importBatchId],
      foreignColumns: [importBatches.institutionId, importBatches.id],
      name: 'import_row_batch_tenant_fk',
    }),
    uniqueIndex('import_row_number_unique').on(t.institutionId, t.importBatchId, t.rowNumber),
    uniqueIndex('import_row_tenant_id_unique').on(t.institutionId, t.id),
    check('import_row_number_positive', sql`${t.rowNumber} > 0`),
    check('import_row_raw_data_object_check', sql`jsonb_typeof(${t.rawData}) = 'object'`),
    check(
      'import_row_normalized_data_object_check',
      sql`${t.normalizedData} IS NULL OR jsonb_typeof(${t.normalizedData}) = 'object'`,
    ),
    check(
      'import_row_validation_errors_array_check',
      sql`jsonb_typeof(${t.validationErrors}) = 'array'`,
    ),
    check(
      'import_row_outcome_check',
      sql`${t.outcome} IS NULL OR ${t.outcome} IN ('created', 'updated', 'skipped', 'failed', 'conflict')`,
    ),
  ],
);
