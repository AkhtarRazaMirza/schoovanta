import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { supportAccessGrantResources } from './support-access-grant-resources.js';
import { users } from '../identity/users.js';

export const supportAccessActionApprovals = pgTable(
  'support_access_action_approvals',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    supportAccessGrantId: uuid('support_access_grant_id').notNull(),
    resourceType: varchar('resource_type', { length: 100 }).notNull(),
    resourceId: varchar('resource_id', { length: 128 }).notNull(),
    actionCode: varchar('action_code', { length: 120 }).notNull(),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedByOwnerUserId: uuid('approved_by_owner_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    status: varchar('status', { length: 16 }).default('pending').notNull(),
    requestReason: text('request_reason').notNull(),
    decisionReason: text('decision_reason'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    consumedByUserId: uuid('consumed_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'support_action_approval_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.supportAccessGrantId, t.resourceType, t.resourceId],
      foreignColumns: [
        supportAccessGrantResources.institutionId,
        supportAccessGrantResources.supportAccessGrantId,
        supportAccessGrantResources.resourceType,
        supportAccessGrantResources.resourceId,
      ],
      name: 'support_action_approval_exact_resource_fk',
    }),
    uniqueIndex('support_action_approval_tenant_id_unique').on(t.institutionId, t.id),
    index('support_action_approval_grant_status_idx').on(
      t.institutionId,
      t.supportAccessGrantId,
      t.status,
    ),
    check(
      'support_action_approval_status_check',
      sql`${t.status} IN ('pending','approved','rejected','consumed','expired','revoked')`,
    ),
    check(
      'support_action_approval_decision_fields_check',
      sql`${t.status} NOT IN ('approved','consumed') OR (${t.approvedByOwnerUserId} IS NOT NULL AND ${t.approvedAt} IS NOT NULL)`,
    ),
    check(
      'support_action_approval_consumption_fields_check',
      sql`${t.status} <> 'consumed' OR (${t.consumedAt} IS NOT NULL AND ${t.consumedByUserId} IS NOT NULL)`,
    ),
  ],
);
