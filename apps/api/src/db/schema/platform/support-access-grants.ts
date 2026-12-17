import {
  check,
  foreignKey,
  index,
  integer,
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
import { users } from '../identity/users.js';

export const supportAccessGrants = pgTable(
  'support_access_grants',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    recipientUserId: uuid('recipient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedByOwnerUserId: uuid('approved_by_owner_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    supportCaseId: varchar('support_case_id', { length: 120 }).notNull(),
    purpose: text('purpose').notNull(),
    status: varchar('status', { length: 16 }).default('pending').notNull(),
    grantVersion: integer('grant_version').default(1).notNull(),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'support_grant_institution_fk',
    }),
    uniqueIndex('support_grant_tenant_id_unique').on(t.institutionId, t.id),
    index('support_grant_tenant_expiry_idx').on(t.institutionId, t.expiresAt),
    index('support_grant_recipient_status_idx').on(t.recipientUserId, t.status),
    check(
      'support_grant_status_check',
      sql`${t.status} IN ('pending','approved','rejected','active','expired','revoked','closed')`,
    ),
    check(
      'support_grant_expiry_pair_check',
      sql`(${t.startsAt} IS NULL AND ${t.expiresAt} IS NULL) OR (${t.startsAt} IS NOT NULL AND ${t.expiresAt} IS NOT NULL AND ${t.expiresAt} > ${t.startsAt} AND ${t.expiresAt} <= ${t.startsAt} + interval '120 minutes')`,
    ),
    check(
      'support_grant_approval_fields_check',
      sql`${t.status} NOT IN ('approved','active','expired','closed') OR (${t.approvedByOwnerUserId} IS NOT NULL AND ${t.approvedAt} IS NOT NULL AND ${t.startsAt} IS NOT NULL AND ${t.expiresAt} IS NOT NULL)`,
    ),
    check(
      'support_grant_active_fields_check',
      sql`${t.status} <> 'active' OR ${t.activatedAt} IS NOT NULL`,
    ),
    check('support_grant_version_positive', sql`${t.grantVersion} > 0`),
  ],
);
