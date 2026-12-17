import { pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn } from '../common/columns.js';
import { schoolRoleEnum } from '../common/enums.js';
import { schoolPermissions } from './school-permissions.js';
export const schoolRolePermissions = pgTable(
  'school_role_permissions',
  {
    id: idColumn(),
    role: schoolRoleEnum('role').notNull(),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => schoolPermissions.id, { onDelete: 'restrict' }),
    createdAt: createdAtColumn(),
  },
  (t) => [uniqueIndex('school_role_permission_unique').on(t.role, t.permissionId)],
);
