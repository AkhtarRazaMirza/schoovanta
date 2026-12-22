import { sql } from 'drizzle-orm';
import { bigint, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAtColumn, idColumn } from '../common/columns.js';
import { totpFactorStatusEnum } from '../common/enums.js';
import { users } from '../identity/users.js';

export const platformTotpFactors = pgTable(
  'platform_totp_factors',
  {
    id: idColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    status: totpFactorStatusEnum('status').default('pending').notNull(),
    keyVersion: varchar('key_version', { length: 32 }).notNull(),
    encryptedSecret: text('encrypted_secret').notNull(),
    iv: varchar('iv', { length: 64 }).notNull(),
    authTag: varchar('auth_tag', { length: 64 }).notNull(),
    lastVerifiedStep: bigint('last_verified_step', { mode: 'number' }).default(-1).notNull(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex('platform_totp_active_user_unique')
      .on(t.userId)
      .where(sql`${t.status} = 'active'`),
    uniqueIndex('platform_totp_pending_user_unique')
      .on(t.userId)
      .where(sql`${t.status} = 'pending'`),
  ],
);
