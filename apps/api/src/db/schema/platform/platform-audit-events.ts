import { check, foreignKey, index, jsonb, pgTable, uuid, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn } from '../common/columns.js';
import { users } from '../identity/users.js';
import { institutions } from '../tenant/institutions.js';
import { supportAccessGrants } from './support-access-grants.js';
export const platformAuditEvents = pgTable(
  'platform_audit_events',
  {
    id: idColumn(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    institutionId: uuid('institution_id'),
    supportAccessGrantId: uuid('support_access_grant_id'),
    action: varchar('action', { length: 120 }).notNull(),
    targetType: varchar('target_type', { length: 100 }),
    targetId: varchar('target_id', { length: 128 }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'platform_audit_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.supportAccessGrantId],
      foreignColumns: [supportAccessGrants.institutionId, supportAccessGrants.id],
      name: 'platform_audit_support_grant_tenant_fk',
    }),
    check(
      'platform_audit_support_grant_requires_institution_check',
      sql`${t.supportAccessGrantId} IS NULL OR ${t.institutionId} IS NOT NULL`,
    ),
    index('platform_audit_created_idx').on(t.createdAt),
    index('platform_audit_actor_idx').on(t.actorUserId),
    index('platform_audit_tenant_created_idx').on(t.institutionId, t.createdAt),
  ],
);
