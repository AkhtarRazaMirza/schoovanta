import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  varchar,
  uuid,
} from 'drizzle-orm/pg-core';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { schoolRoleEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
import { users } from './users.js';

export const institutionInvitations = pgTable(
  'institution_invitations',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    invitedEmail: varchar('invited_email', { length: 254 }).notNull(),
    intendedRole: schoolRoleEnum('intended_role').notNull(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'institution_invitation_institution_fk',
    }),
    uniqueIndex('institution_invitation_token_hash_unique').on(t.tokenHash),
    uniqueIndex('institution_invitation_tenant_id_unique').on(t.institutionId, t.id),
    uniqueIndex('institution_invitation_pending_unique')
      .on(t.institutionId, sql`lower(${t.invitedEmail})`, t.intendedRole)
      .where(sql`${t.acceptedAt} IS NULL AND ${t.revokedAt} IS NULL`),
    index('institution_invitation_pending_lookup_idx').on(
      t.institutionId,
      t.invitedEmail,
      t.intendedRole,
      t.expiresAt,
    ),
    index('institution_invitation_expiry_idx').on(t.expiresAt),
  ],
);
