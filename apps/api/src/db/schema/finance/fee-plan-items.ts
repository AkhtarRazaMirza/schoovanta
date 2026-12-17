import {
  check,
  date,
  foreignKey,
  integer,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAtColumn, idColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { feeCategories } from './fee-categories.js';
import { feePlanVersions } from './fee-plan-versions.js';

export const feePlanItems = pgTable(
  'fee_plan_items',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    feePlanVersionId: uuid('fee_plan_version_id').notNull(),
    feeCategoryId: uuid('fee_category_id').notNull(),
    code: varchar('code', { length: 60 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    installmentNumber: integer('installment_number').default(1).notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: varchar('currency', { length: 3 }).default('INR').notNull(),
    dueDate: date('due_date'),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'fee_plan_item_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.feePlanVersionId],
      foreignColumns: [feePlanVersions.institutionId, feePlanVersions.id],
      name: 'fee_plan_item_version_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.feeCategoryId],
      foreignColumns: [feeCategories.institutionId, feeCategories.id],
      name: 'fee_plan_item_category_tenant_fk',
    }),
    uniqueIndex('fee_plan_item_code_unique').on(t.institutionId, t.feePlanVersionId, t.code),
    uniqueIndex('fee_plan_item_tenant_id_version_category_unique').on(
      t.institutionId,
      t.id,
      t.feePlanVersionId,
      t.feeCategoryId,
    ),
    uniqueIndex('fee_plan_item_installment_unique').on(
      t.institutionId,
      t.feePlanVersionId,
      t.feeCategoryId,
      t.installmentNumber,
    ),
    check('fee_plan_item_amount_positive', sql`${t.amountPaise} > 0`),
    check('fee_plan_item_installment_positive', sql`${t.installmentNumber} > 0`),
  ],
);
