import { integer, pgTable, timestamp, varchar } from 'drizzle-orm/pg-core';

export const accountLockouts = pgTable('account_lockouts', {
  accountKey: varchar('account_key', { length: 320 }).primaryKey(),
  failedCount: integer('failed_count').default(0).notNull(),
  windowStartedAt: timestamp('window_started_at', { withTimezone: true }).notNull(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
