import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  pgTable,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { idColumn, institutionIdColumn } from '../common/columns.js';
import { ownerSeatStatusEnum } from '../common/enums.js';
import { institutionInvitations } from '../identity/institution-invitations.js';
import { users } from '../identity/users.js';
import { institutions } from './institutions.js';
import { institutionMemberships } from './institution-memberships.js';

export const institutionOwnerSeats = pgTable(
  'institution_owner_seats',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    seatNumber: smallint('seat_number').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'restrict' }),
    membershipId: uuid('membership_id'),
    invitationId: uuid('invitation_id'),
    status: ownerSeatStatusEnum('status').default('pending').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'owner_seat_institution_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.membershipId],
      foreignColumns: [institutionMemberships.institutionId, institutionMemberships.id],
      name: 'owner_seat_membership_tenant_fk',
    }),
    foreignKey({
      columns: [t.institutionId, t.invitationId],
      foreignColumns: [institutionInvitations.institutionId, institutionInvitations.id],
      name: 'owner_seat_invitation_tenant_fk',
    }),
    check('owner_seat_number_check', sql`${t.seatNumber} IN (1, 2)`),
    uniqueIndex('institution_owner_seat_number_unique').on(t.institutionId, t.seatNumber),
    uniqueIndex('institution_owner_seat_invitation_unique')
      .on(t.invitationId)
      .where(sql`${t.invitationId} IS NOT NULL`),
    uniqueIndex('institution_owner_seat_user_unique')
      .on(t.institutionId, t.userId)
      .where(sql`${t.userId} IS NOT NULL AND ${t.status} IN ('pending', 'active')`),
  ],
);
