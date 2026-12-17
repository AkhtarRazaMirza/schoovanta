import { check, foreignKey, index, pgTable, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { supportAccessGrants } from './support-access-grants.js';

export const supportAccessGrantResources = pgTable(
  'support_access_grant_resources',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    supportAccessGrantId: uuid('support_access_grant_id').notNull(),
    resourceType: varchar('resource_type', { length: 100 }).notNull(),
    resourceId: varchar('resource_id', { length: 128 }).notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'support_grant_resource_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.supportAccessGrantId],
      foreignColumns: [supportAccessGrants.institutionId, supportAccessGrants.id],
      name: 'support_grant_resource_grant_tenant_fk',
    }),
    uniqueIndex('support_grant_resource_exact_scope_unique').on(
      t.institutionId,
      t.supportAccessGrantId,
      t.resourceType,
      t.resourceId,
    ),
    uniqueIndex('support_grant_resource_tenant_id_unique').on(t.institutionId, t.id),
    index('support_grant_resource_lookup_idx').on(t.institutionId, t.resourceType, t.resourceId),
    check(
      'support_grant_resource_no_wildcard_check',
      sql`${t.resourceType} <> '*' AND ${t.resourceId} <> '*'`,
    ),
  ],
);
