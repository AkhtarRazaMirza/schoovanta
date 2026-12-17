import { check, pgTable, uniqueIndex, varchar, text } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn } from '../common/columns.js';
export const schoolPermissions = pgTable(
  'school_permissions',
  {
    id: idColumn(),
    code: varchar('code', { length: 120 }).notNull(),
    description: text('description'),
    defaultScope: varchar('default_scope', { length: 32 }).default('institution').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex('school_permission_code_unique').on(t.code),
    check(
      'school_permission_scope_check',
      sql`${t.defaultScope} IN ('institution','assigned_class','financial','own_record','explicit_resource')`,
    ),
  ],
);
