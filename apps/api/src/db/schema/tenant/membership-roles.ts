import { sql } from 'drizzle-orm';
import { foreignKey, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { schoolRoleEnum } from '../common/enums.js';
import { users } from '../identity/users.js';
import { institutions } from './institutions.js';
import { institutionMemberships } from './institution-memberships.js';
export const membershipRoles = pgTable(
  'membership_roles',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    membershipId: uuid('membership_id').notNull(),
    role: schoolRoleEnum('role').notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedByUserId: uuid('revoked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'membership_role_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.membershipId],
      foreignColumns: [institutionMemberships.institutionId, institutionMemberships.id],
      name: 'membership_role_membership_tenant_fk',
    }),
    uniqueIndex('membership_role_active_unique')
      .on(t.institutionId, t.membershipId, t.role)
      .where(sql`${t.revokedAt} IS NULL`),
    uniqueIndex('membership_role_tenant_id_unique').on(t.institutionId, t.id),
  ],
);
