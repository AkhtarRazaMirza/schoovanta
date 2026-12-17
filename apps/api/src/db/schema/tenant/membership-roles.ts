import { foreignKey, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { schoolRoleEnum } from '../common/enums.js';
import { institutions } from './institutions.js';
import { institutionMemberships } from './institution-memberships.js';
export const membershipRoles = pgTable(
  'membership_roles',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    membershipId: uuid('membership_id').notNull(),
    role: schoolRoleEnum('role').notNull(),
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
    uniqueIndex('membership_role_unique').on(t.institutionId, t.membershipId, t.role),
    uniqueIndex('membership_role_tenant_id_unique').on(t.institutionId, t.id),
  ],
);
