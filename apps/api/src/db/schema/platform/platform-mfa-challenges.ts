import { index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn } from '../common/columns.js';
import { users } from '../identity/users.js';
import { institutions } from '../tenant/institutions.js';
import { platformTotpFactors } from './platform-totp-factors.js';

export const platformMfaChallenges = pgTable(
  'platform_mfa_challenges',
  {
    id: idColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    factorId: uuid('factor_id')
      .notNull()
      .references(() => platformTotpFactors.id, { onDelete: 'restrict' }),
    action: varchar('action', { length: 80 }).notNull(),
    institutionId: uuid('institution_id').references(() => institutions.id, {
      onDelete: 'set null',
    }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [index('platform_mfa_challenge_lookup_idx').on(t.userId, t.action, t.expiresAt)],
);
