import { foreignKey, index, jsonb, pgTable, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { users } from '../identity/users.js';
export const auditEvents = pgTable(
  'audit_events',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 120 }).notNull(),
    resourceType: varchar('resource_type', { length: 100 }).notNull(),
    resourceId: varchar('resource_id', { length: 128 }),
    requestId: varchar('request_id', { length: 128 }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'audit_event_institution_fk',
    }),
    index('audit_tenant_created_idx').on(t.institutionId, t.createdAt),
    index('audit_tenant_actor_idx').on(t.institutionId, t.actorUserId),
    uniqueIndex('audit_tenant_id_unique').on(t.institutionId, t.id),
  ],
);
