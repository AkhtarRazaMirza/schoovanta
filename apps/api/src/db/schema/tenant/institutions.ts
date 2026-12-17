import { pgTable, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, updatedAtColumn } from '../common/columns.js';
import { institutionStatusEnum } from '../common/enums.js';
export const institutions = pgTable(
  'institutions',
  {
    id: idColumn(),
    name: varchar('name', { length: 180 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull(),
    status: institutionStatusEnum('status').default('active').notNull(),
    timezone: varchar('timezone', { length: 64 }).default('Asia/Kolkata').notNull(),
    locale: varchar('locale', { length: 20 }).default('en-IN').notNull(),
    currency: varchar('currency', { length: 3 }).default('INR').notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [uniqueIndex('institutions_slug_lower_unique').on(sql`lower(${t.slug})`)],
);
