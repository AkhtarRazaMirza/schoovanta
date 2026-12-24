import { and, asc, eq } from 'drizzle-orm';
import type { DatabaseTransaction } from '../../config/db.js';
import {
  auditEvents,
  institutionMemberships,
  institutionOwnerSeats,
  institutions,
  sessions,
} from '../../db/schema.js';

export async function suspendMembershipForStaffArchive(
  tx: DatabaseTransaction,
  input: {
    institutionId: string;
    userId: string;
    actorUserId: string;
    now: Date;
  },
): Promise<'not_linked' | 'already_inactive' | 'suspended'> {
  const [institution] = await tx
    .select({ id: institutions.id })
    .from(institutions)
    .where(eq(institutions.id, input.institutionId))
    .for('update')
    .limit(1);
  if (!institution) return 'not_linked';

  const ownerSeats = await tx
    .select({
      id: institutionOwnerSeats.id,
      membershipId: institutionOwnerSeats.membershipId,
      status: institutionOwnerSeats.status,
      seatNumber: institutionOwnerSeats.seatNumber,
    })
    .from(institutionOwnerSeats)
    .where(eq(institutionOwnerSeats.institutionId, input.institutionId))
    .orderBy(asc(institutionOwnerSeats.seatNumber))
    .for('update');

  const [membership] = await tx
    .select({ id: institutionMemberships.id, status: institutionMemberships.status })
    .from(institutionMemberships)
    .where(
      and(
        eq(institutionMemberships.institutionId, input.institutionId),
        eq(institutionMemberships.userId, input.userId),
      ),
    )
    .for('update')
    .limit(1);
  if (!membership) return 'not_linked';

  const activeOwnerSeat = ownerSeats.find(
    (seat) => seat.membershipId === membership.id && seat.status === 'active',
  );

  if (activeOwnerSeat) {
    throw Object.assign(
      new Error('A staff record linked to an active School Owner seat cannot be archived.'),
      {
        code: 'STAFF_OWNER_SEAT_ARCHIVE_BLOCKED',
      },
    );
  }

  await tx
    .update(sessions)
    .set({ activeInstitutionId: null })
    .where(
      and(eq(sessions.userId, input.userId), eq(sessions.activeInstitutionId, input.institutionId)),
    );

  if (membership.status !== 'active') return 'already_inactive';

  await tx
    .update(institutionMemberships)
    .set({ status: 'suspended', revokedAt: null })
    .where(eq(institutionMemberships.id, membership.id));

  await tx.insert(auditEvents).values({
    institutionId: input.institutionId,
    actorUserId: input.actorUserId,
    action: 'membership.suspended',
    resourceType: 'institution_membership',
    resourceId: membership.id,
    metadata: { reason: 'staff_archived' },
    createdAt: input.now,
  });

  return 'suspended';
}
