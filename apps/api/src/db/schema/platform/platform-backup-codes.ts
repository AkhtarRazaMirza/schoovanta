import { index, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn } from '../common/columns.js';
import { users } from '../identity/users.js';

export const platformBackupCodes = pgTable(
  'platform_backup_codes',
  {
    id: idColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    batchId: uuid('batch_id').notNull(),
    codeHash: varchar('code_hash', { length: 128 }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    invalidatedAt: timestamp('invalidated_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex('platform_backup_code_unique').on(t.userId, t.batchId, t.codeHash),
    index('platform_backup_code_active_idx').on(t.userId, t.consumedAt, t.invalidatedAt),
  ],
);
