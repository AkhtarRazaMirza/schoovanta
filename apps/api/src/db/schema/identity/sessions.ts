import { index, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn } from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
import { users } from './users.js';
export const sessions = pgTable(
  'sessions',
  {
    id: idColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    activeInstitutionId: uuid('active_institution_id').references(() => institutions.id, {
      onDelete: 'set null',
    }),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    previousTokenHash: varchar('previous_token_hash', { length: 128 }),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex('session_token_hash_unique').on(t.tokenHash),
    index('sessions_previous_token_hash_idx').on(t.previousTokenHash),
    index('sessions_user_idx').on(t.userId),
    index('sessions_active_institution_idx').on(t.activeInstitutionId),
    index('sessions_expiry_idx').on(t.expiresAt),
  ],
);
