import { pgTable, uniqueIndex, varchar, text } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn } from '../common/columns.js';

export const platformPermissions = pgTable(
  'platform_permissions',
  {
    id: idColumn(),
    code: varchar('code', { length: 120 }).notNull(),
    description: text('description'),
    createdAt: createdAtColumn(),
  },
  (t) => [uniqueIndex('platform_permission_code_unique').on(t.code)],
);
