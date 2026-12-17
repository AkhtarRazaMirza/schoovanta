import { pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn } from '../common/columns.js';
import { platformRoleEnum } from '../common/enums.js';
import { platformPermissions } from './platform-permissions.js';

export const platformRolePermissions = pgTable(
  'platform_role_permissions',
  {
    id: idColumn(),
    role: platformRoleEnum('role').notNull(),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => platformPermissions.id, { onDelete: 'restrict' }),
    createdAt: createdAtColumn(),
  },
  (t) => [uniqueIndex('platform_role_permission_unique').on(t.role, t.permissionId)],
);
