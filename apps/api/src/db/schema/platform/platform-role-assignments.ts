import { pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn } from '../common/columns.js';
import { platformRoleEnum } from '../common/enums.js';
import { users } from '../identity/users.js';
export const platformRoleAssignments = pgTable(
  'platform_role_assignments',
  {
    id: idColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    role: platformRoleEnum('role').notNull(),
    assignedByUserId: uuid('assigned_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    createdAt: createdAtColumn(),
  },
  (t) => [uniqueIndex('platform_role_user_role_unique').on(t.userId, t.role)],
);
