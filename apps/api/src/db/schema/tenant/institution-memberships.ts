import { foreignKey, index, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { membershipStatusEnum } from '../common/enums.js';
import { institutions } from './institutions.js';
import { users } from '../identity/users.js';
export const institutionMemberships = pgTable(
  'institution_memberships',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    status: membershipStatusEnum('status').default('invited').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'membership_institution_fk',
    }),
    uniqueIndex('institution_membership_unique').on(t.institutionId, t.userId),
    uniqueIndex('institution_membership_tenant_id_unique').on(t.institutionId, t.id),
    index('membership_user_status_idx').on(t.userId, t.status),
  ],
);
