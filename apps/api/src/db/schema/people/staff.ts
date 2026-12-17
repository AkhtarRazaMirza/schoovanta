import { foreignKey, pgTable, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import {
  idColumn,
  createdAtColumn,
  updatedAtColumn,
  institutionIdColumn,
} from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { institutionMemberships } from '../tenant/institution-memberships.js';
import { users } from '../identity/users.js';
export const staff = pgTable(
  'staff',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'restrict' }),
    fullName: varchar('full_name', { length: 180 }).notNull(),
    designation: varchar('designation', { length: 100 }),
    department: varchar('department', { length: 100 }),
    employmentStatus: varchar('employment_status', { length: 24 }).default('active').notNull(),
    phone: varchar('phone', { length: 32 }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'staff_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.userId],
      foreignColumns: [institutionMemberships.institutionId, institutionMemberships.userId],
      name: 'staff_user_membership_tenant_fk',
    }),
    uniqueIndex('staff_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('staff_user_tenant_unique').on(t.institutionId, t.userId),
  ],
);
