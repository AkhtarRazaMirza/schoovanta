import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { withPgSerializationRetry } from '../../db/retry.js';
import {
  auditEvents,
  emailDeliveryOutbox,
  institutionInvitations,
  institutionMemberships,
  institutionOwnerSeats,
  institutions,
  institutionSettings,
  membershipRoles,
  platformAuditEvents,
  sessions,
  users,
} from '../../db/schema.js';
import { INVITATION_TTL_MS } from '../auth/invitations.js';
import type { InstitutionsRepository, WorkspaceSummary } from './types.js';

export const institutionsRepository: InstitutionsRepository = {
  async listMemberships(institutionId) {
    const memberships = await db
      .select({
        id: institutionMemberships.id,
        userId: institutionMemberships.userId,
        email: users.email,
        fullName: users.fullName,
        status: institutionMemberships.status,
        joinedAt: institutionMemberships.joinedAt,
      })
      .from(institutionMemberships)
      .innerJoin(users, eq(users.id, institutionMemberships.userId))
      .where(eq(institutionMemberships.institutionId, institutionId))
      .orderBy(asc(users.fullName));
    if (!memberships.length) return [];
    const roles = await db
      .select({
        membershipId: membershipRoles.membershipId,
        role: membershipRoles.role,
      })
      .from(membershipRoles)
      .where(
        and(
          eq(membershipRoles.institutionId, institutionId),
          inArray(
            membershipRoles.membershipId,
            memberships.map((row) => row.id),
          ),
          isNull(membershipRoles.revokedAt),
        ),
      );
    return memberships.map((membership) => ({
      ...membership,
      roles: roles.filter((role) => role.membershipId === membership.id).map((role) => role.role),
    }));
  },

  async createOnboardingInstitution(input) {
    return withPgSerializationRetry(() =>
      db.transaction(async (tx) => {
        const normalizedSlug = input.slug.trim().toLowerCase();
        const [existing] = await tx
          .select({ id: institutions.id })
          .from(institutions)
          .where(sql`lower(${institutions.slug}) = ${normalizedSlug}`)
          .limit(1);
        if (existing) {
          return { ok: false as const, reason: 'slug_exists' as const };
        }

        const [institution] = await tx
          .insert(institutions)
          .values({
            name: input.name.trim(),
            slug: normalizedSlug,
            status: 'onboarding_pending',
            timezone: input.timezone,
            locale: input.locale,
            currency: input.currency,
          })
          .returning({ id: institutions.id });

        await tx.insert(institutionSettings).values({
          institutionId: institution.id,
        });

        const expiresAt = new Date(input.now.getTime() + INVITATION_TTL_MS);
        const invitationIds: string[] = [];

        for (let idx = 0; idx < input.invitations.length; idx += 1) {
          const inv = input.invitations[idx]!;
          const normalizedEmail = inv.email.trim().toLowerCase();
          const [createdInv] = await tx
            .insert(institutionInvitations)
            .values({
              ...(inv.id ? { id: inv.id } : {}),
              institutionId: institution.id,
              invitedEmail: normalizedEmail,
              intendedRole: 'school_owner',
              tokenHash: inv.tokenHash,
              expiresAt,
              createdByUserId: input.actorUserId,
              createdAt: input.now,
            })
            .returning({ id: institutionInvitations.id });

          invitationIds.push(createdInv.id);

          await tx.insert(institutionOwnerSeats).values({
            institutionId: institution.id,
            seatNumber: idx + 1,
            invitationId: createdInv.id,
            status: 'pending',
            updatedAt: input.now,
          });

          await tx.insert(emailDeliveryOutbox).values({
            invitationId: createdInv.id,
            recipientEmail: normalizedEmail,
            encryptedPayload: inv.encryptedOutbox.ciphertext,
            keyVersion: inv.encryptedOutbox.keyVersion,
            iv: inv.encryptedOutbox.iv,
            authTag: inv.encryptedOutbox.authTag,
            providerIdempotencyKey: inv.providerIdempotencyKey,
            status: 'pending',
            nextAttemptAt: input.now,
            createdAt: input.now,
            updatedAt: input.now,
          });
        }

        await tx.insert(platformAuditEvents).values({
          actorUserId: input.actorUserId,
          institutionId: institution.id,
          action: 'platform.institution.created',
          targetType: 'institution',
          targetId: institution.id,
          metadata: { status: 'onboarding_pending', ownerSeatsCreated: input.invitations.length },
        });

        return {
          ok: true as const,
          institutionId: institution.id,
          invitationIds,
        };
      }),
    );
  },

  async listMyWorkspaces(userId) {
    const rows = await db
      .select({
        id: institutions.id,
        name: institutions.name,
        slug: institutions.slug,
        status: institutions.status,
      })
      .from(institutionMemberships)
      .innerJoin(institutions, eq(institutions.id, institutionMemberships.institutionId))
      .where(
        and(
          eq(institutionMemberships.userId, userId),
          eq(institutionMemberships.status, 'active'),
          inArray(institutions.status, ['active', 'onboarding_pending', 'restricted']),
        ),
      )
      .orderBy(asc(institutions.name));

    return rows.map((row): WorkspaceSummary => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      status: row.status,
      workspaceMode:
        row.status === 'onboarding_pending'
          ? 'onboarding_pending'
          : row.status === 'restricted'
            ? 'restricted'
            : 'active',
    }));
  },

  async getOnboardingStatus(institutionId, userId) {
    const [institution] = await db
      .select({
        id: institutions.id,
        name: institutions.name,
        slug: institutions.slug,
        status: institutions.status,
        timezone: institutions.timezone,
        locale: institutions.locale,
        currency: institutions.currency,
      })
      .from(institutions)
      .where(eq(institutions.id, institutionId))
      .limit(1);
    if (!institution || institution.status !== 'onboarding_pending') return undefined;

    const seats = await db
      .select({
        seatNumber: institutionOwnerSeats.seatNumber,
        status: institutionOwnerSeats.status,
        userId: institutionOwnerSeats.userId,
      })
      .from(institutionOwnerSeats)
      .where(eq(institutionOwnerSeats.institutionId, institutionId))
      .orderBy(asc(institutionOwnerSeats.seatNumber));

    const mySeat = seats.find((s) => s.userId === userId);
    return {
      institution,
      mySeatStatus: mySeat?.status ?? null,
      seats: seats.map((s) => ({ seatNumber: s.seatNumber, status: s.status })),
    };
  },

  async getRecoveryStatus(institutionId, userId) {
    const [institution] = await db
      .select({
        id: institutions.id,
        name: institutions.name,
        slug: institutions.slug,
        status: institutions.status,
      })
      .from(institutions)
      .where(eq(institutions.id, institutionId))
      .limit(1);
    if (!institution || institution.status !== 'restricted') return undefined;

    const [membership] = await db
      .select({ id: institutionMemberships.id })
      .from(institutionMemberships)
      .where(
        and(
          eq(institutionMemberships.institutionId, institutionId),
          eq(institutionMemberships.userId, userId),
          eq(institutionMemberships.status, 'active'),
        ),
      )
      .limit(1);
    if (!membership) return undefined;

    const [latestInvite] = await db
      .select({
        acceptedAt: institutionInvitations.acceptedAt,
        revokedAt: institutionInvitations.revokedAt,
        expiresAt: institutionInvitations.expiresAt,
      })
      .from(institutionInvitations)
      .where(
        and(
          eq(institutionInvitations.institutionId, institutionId),
          eq(institutionInvitations.intendedRole, 'school_owner'),
          isNull(institutionInvitations.revokedAt),
        ),
      )
      .orderBy(desc(institutionInvitations.createdAt))
      .limit(1);

    let replacementInvitationStatus: 'pending' | 'accepted' | 'expired' | 'none' = 'none';
    if (latestInvite) {
      if (latestInvite.acceptedAt) replacementInvitationStatus = 'accepted';
      else if (latestInvite.expiresAt <= new Date()) replacementInvitationStatus = 'expired';
      else replacementInvitationStatus = 'pending';
    }

    return {
      institution,
      replacementInvitationStatus,
    };
  },

  async createRecoveryOwnerInvitation(input) {
    return withPgSerializationRetry(() =>
      db.transaction(async (tx) => {
        const [institution] = await tx
          .select({ id: institutions.id, status: institutions.status })
          .from(institutions)
          .where(eq(institutions.id, input.institutionId))
          .for('update')
          .limit(1);
        if (!institution) return { ok: false as const, reason: 'not_found' as const };
        if (institution.status !== 'restricted') {
          return { ok: false as const, reason: 'not_restricted' as const };
        }

        const [vacatedSeat] = await tx
          .select({ id: institutionOwnerSeats.id })
          .from(institutionOwnerSeats)
          .where(
            and(
              eq(institutionOwnerSeats.institutionId, input.institutionId),
              eq(institutionOwnerSeats.status, 'vacated'),
            ),
          )
          .orderBy(asc(institutionOwnerSeats.seatNumber))
          .for('update')
          .limit(1);
        if (!vacatedSeat) {
          return { ok: false as const, reason: 'no_vacated_seat' as const };
        }

        const normalizedEmail = input.invitedEmail.trim().toLowerCase();
        await tx
          .update(institutionInvitations)
          .set({ revokedAt: input.now })
          .where(
            and(
              eq(institutionInvitations.institutionId, input.institutionId),
              eq(institutionInvitations.intendedRole, 'school_owner'),
              isNull(institutionInvitations.acceptedAt),
              isNull(institutionInvitations.revokedAt),
            ),
          );

        const expiresAt = new Date(input.now.getTime() + INVITATION_TTL_MS);
        const [createdInv] = await tx
          .insert(institutionInvitations)
          .values({
            ...(input.invitationId ? { id: input.invitationId } : {}),
            institutionId: input.institutionId,
            invitedEmail: normalizedEmail,
            intendedRole: 'school_owner',
            tokenHash: input.tokenHash,
            expiresAt,
            createdByUserId: input.actorUserId,
            createdAt: input.now,
          })
          .returning({ id: institutionInvitations.id });

        await tx
          .update(institutionOwnerSeats)
          .set({
            invitationId: createdInv.id,
            userId: null,
            membershipId: null,
            status: 'pending',
            updatedAt: input.now,
          })
          .where(eq(institutionOwnerSeats.id, vacatedSeat.id));

        await tx.insert(emailDeliveryOutbox).values({
          invitationId: createdInv.id,
          recipientEmail: normalizedEmail,
          encryptedPayload: input.encryptedOutbox.ciphertext,
          keyVersion: input.encryptedOutbox.keyVersion,
          iv: input.encryptedOutbox.iv,
          authTag: input.encryptedOutbox.authTag,
          providerIdempotencyKey: input.providerIdempotencyKey,
          status: 'pending',
          nextAttemptAt: input.now,
          createdAt: input.now,
          updatedAt: input.now,
        });

        await tx.insert(platformAuditEvents).values({
          actorUserId: input.actorUserId,
          institutionId: input.institutionId,
          action: 'platform.institution.recovery_invitation_created',
          targetType: 'institution_invitation',
          targetId: createdInv.id,
          metadata: {},
        });

        return { ok: true as const, invitationId: createdInv.id };
      }),
    );
  },

  async updateMembershipStatus(input) {
    return withPgSerializationRetry(() =>
      db.transaction(async (tx) => {
        // Deterministic lock order: institutions -> institution_owner_seats -> institution_memberships -> membership_roles
        const [institution] = await tx
          .select({ id: institutions.id, status: institutions.status })
          .from(institutions)
          .where(eq(institutions.id, input.institutionId))
          .for('update')
          .limit(1);
        if (!institution) return { ok: false as const, reason: 'not_found' as const };

        const seats = await tx
          .select({
            id: institutionOwnerSeats.id,
            seatNumber: institutionOwnerSeats.seatNumber,
            membershipId: institutionOwnerSeats.membershipId,
            status: institutionOwnerSeats.status,
          })
          .from(institutionOwnerSeats)
          .where(eq(institutionOwnerSeats.institutionId, input.institutionId))
          .orderBy(asc(institutionOwnerSeats.seatNumber))
          .for('update');

        const [membership] = await tx
          .select({
            id: institutionMemberships.id,
            userId: institutionMemberships.userId,
            status: institutionMemberships.status,
          })
          .from(institutionMemberships)
          .where(
            and(
              eq(institutionMemberships.id, input.membershipId),
              eq(institutionMemberships.institutionId, input.institutionId),
            ),
          )
          .for('update')
          .limit(1);
        if (!membership) return { ok: false as const, reason: 'not_found' as const };

        if (membership.status === 'revoked') {
          return { ok: false as const, reason: 'invalid_transition' as const };
        }

        let nextStatus: 'active' | 'suspended' | 'revoked';
        if (input.action === 'suspend') {
          if (membership.status !== 'active') {
            return { ok: false as const, reason: 'invalid_transition' as const };
          }
          nextStatus = 'suspended';
        } else if (input.action === 'reactivate') {
          if (membership.status !== 'suspended') {
            return { ok: false as const, reason: 'invalid_transition' as const };
          }
          nextStatus = 'active';
        } else {
          nextStatus = 'revoked';
        }

        await tx
          .update(institutionMemberships)
          .set({
            status: nextStatus,
            revokedAt: nextStatus === 'revoked' ? input.now : null,
          })
          .where(eq(institutionMemberships.id, membership.id));

        if (nextStatus === 'suspended' || nextStatus === 'revoked') {
          await tx
            .update(sessions)
            .set({ activeInstitutionId: null })
            .where(
              and(
                eq(sessions.userId, membership.userId),
                eq(sessions.activeInstitutionId, input.institutionId),
              ),
            );
        }

        if (nextStatus === 'revoked') {
          await tx
            .update(membershipRoles)
            .set({ revokedAt: input.now, revokedByUserId: input.actorUserId })
            .where(
              and(
                eq(membershipRoles.institutionId, input.institutionId),
                eq(membershipRoles.membershipId, membership.id),
                isNull(membershipRoles.revokedAt),
              ),
            );
        }

        let nextInstitutionStatus = institution.status;
        const heldSeat = seats.find(
          (s) => s.membershipId === membership.id && s.status === 'active',
        );
        if (heldSeat && (nextStatus === 'suspended' || nextStatus === 'revoked')) {
          await tx
            .update(institutionOwnerSeats)
            .set({ status: 'vacated', updatedAt: input.now })
            .where(eq(institutionOwnerSeats.id, heldSeat.id));

          if (institution.status === 'active') {
            const remainingActiveSeats = seats.filter(
              (seat) => seat.id !== heldSeat.id && seat.status === 'active',
            );
            if (remainingActiveSeats.length === 0) {
              nextInstitutionStatus = 'restricted';
              await tx
                .update(institutions)
                .set({ status: 'restricted', updatedAt: input.now })
                .where(eq(institutions.id, input.institutionId));
            }
          }
        }

        await tx.insert(auditEvents).values({
          institutionId: input.institutionId,
          actorUserId: input.actorUserId,
          action: `membership.${nextStatus}`,
          resourceType: 'institution_membership',
          resourceId: membership.id,
          metadata: { reason: input.reason, institutionStatus: nextInstitutionStatus },
        });

        return {
          ok: true as const,
          institutionStatus: nextInstitutionStatus,
          membershipStatus: nextStatus,
        };
      }),
    );
  },
};
