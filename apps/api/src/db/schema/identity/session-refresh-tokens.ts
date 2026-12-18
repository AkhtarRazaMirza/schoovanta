import { index, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn } from '../common/columns.js';
import { sessions } from './sessions.js';

export const sessionRefreshTokens = pgTable(
  'session_refresh_tokens',
  {
    id: idColumn(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex('session_refresh_token_hash_unique').on(t.tokenHash),
    index('session_refresh_tokens_session_idx').on(t.sessionId),
  ],
);
