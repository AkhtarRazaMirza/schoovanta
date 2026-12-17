import {
  check,
  date,
  foreignKey,
  integer,
  pgTable,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAtColumn, idColumn, institutionIdColumn, updatedAtColumn } from '../common/columns.js';
import { feePlanVersionStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
import { feePlans } from './fee-plans.js';

export const feePlanVersions = pgTable(
  'fee_plan_versions',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    feePlanId: uuid('fee_plan_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    status: feePlanVersionStatusEnum('status').default('draft').notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'fee_plan_version_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.feePlanId],
      foreignColumns: [feePlans.institutionId, feePlans.id],
      name: 'fee_plan_version_plan_tenant_fk',
    }),
    uniqueIndex('fee_plan_version_number_unique').on(t.institutionId, t.feePlanId, t.versionNumber),
    uniqueIndex('fee_plan_version_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('fee_plan_version_tenant_id_plan_unique').on(t.institutionId, t.id, t.feePlanId),
    check('fee_plan_version_number_positive', sql`${t.versionNumber} > 0`),
    check(
      'fee_plan_version_date_range_check',
      sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} >= ${t.effectiveFrom}`,
    ),
  ],
);
