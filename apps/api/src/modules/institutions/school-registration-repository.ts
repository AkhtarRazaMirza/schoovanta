import { desc, eq, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { withPgSerializationRetry } from '../../db/retry.js';
import {
  emailDeliveryOutbox,
  institutionInvitations,
  institutionOwnerSeats,
  institutionSettings,
  institutions,
  platformAuditEvents,
  schoolRegistrationRequests,
} from '../../db/schema.js';
import { INVITATION_TTL_MS } from '../auth/invitations.js';
import type { EncryptedBlob } from '../platform/crypto.js';

export type SchoolRegistrationInput = {
  schoolName: string;
  ownerName: string;
  ownerEmail: string;
  secondOwnerEmail?: string;
  phone: string;
  location: string;
  message?: string;
};

export type SchoolOwnerInvitationInput = {
  id: string;
  email: string;
  tokenHash: string;
  encryptedOutbox: EncryptedBlob;
  providerIdempotencyKey: string;
};

export const schoolRegistrationRepository = {
  async submit(input: SchoolRegistrationInput) {
    const [row] = await db
      .insert(schoolRegistrationRequests)
      .values({
        schoolName: input.schoolName.trim(),
        ownerName: input.ownerName.trim(),
        ownerEmail: input.ownerEmail.trim().toLowerCase(),
        secondOwnerEmail: input.secondOwnerEmail?.trim().toLowerCase() || null,
        phone: input.phone.trim(),
        location: input.location.trim(),
        message: input.message?.trim() || null,
      })
      .returning({
        id: schoolRegistrationRequests.id,
        createdAt: schoolRegistrationRequests.createdAt,
      });
    return row;
  },

  async list(status?: string) {
    const rows = await db
      .select()
      .from(schoolRegistrationRequests)
      .where(status ? eq(schoolRegistrationRequests.status, status) : undefined)
      .orderBy(desc(schoolRegistrationRequests.createdAt))
      .limit(200);
    return rows;
  },

  async markUnderReview(requestId: string, actorUserId: string, now: Date) {
    return db.transaction(async (tx) => {
      const [request] = await tx
        .select({ id: schoolRegistrationRequests.id, status: schoolRegistrationRequests.status })
        .from(schoolRegistrationRequests)
        .where(eq(schoolRegistrationRequests.id, requestId))
        .for('update')
        .limit(1);
      if (!request) return 'not_found' as const;
      if (request.status === 'approved' || request.status === 'rejected') return 'final' as const;
      await tx
        .update(schoolRegistrationRequests)
        .set({
          status: 'under_review',
          reviewedByUserId: actorUserId,
          reviewedAt: now,
          updatedAt: now,
        })
        .where(eq(schoolRegistrationRequests.id, requestId));
      await tx.insert(platformAuditEvents).values({
        actorUserId,
        action: 'platform.school_registration.under_review',
        targetType: 'school_registration_request',
        targetId: requestId,
        metadata: {},
      });
      return 'ok' as const;
    });
  },

  async reject(requestId: string, actorUserId: string, reason: string, now: Date) {
    return db.transaction(async (tx) => {
      const [request] = await tx
        .select({ id: schoolRegistrationRequests.id, status: schoolRegistrationRequests.status })
        .from(schoolRegistrationRequests)
        .where(eq(schoolRegistrationRequests.id, requestId))
        .for('update')
        .limit(1);
      if (!request) return 'not_found' as const;
      if (request.status === 'approved' || request.status === 'rejected') return 'final' as const;
      await tx
        .update(schoolRegistrationRequests)
        .set({
          status: 'rejected',
          rejectionReason: reason.trim(),
          reviewedByUserId: actorUserId,
          reviewedAt: now,
          updatedAt: now,
        })
        .where(eq(schoolRegistrationRequests.id, requestId));
      await tx.insert(platformAuditEvents).values({
        actorUserId,
        action: 'platform.school_registration.rejected',
        targetType: 'school_registration_request',
        targetId: requestId,
        metadata: { reason: reason.trim() },
      });
      return 'ok' as const;
    });
  },

  async approve(input: {
    requestId: string;
    actorUserId: string;
    slug: string;
    invitations: SchoolOwnerInvitationInput[];
    now: Date;
  }) {
    return withPgSerializationRetry(() =>
      db.transaction(async (tx) => {
        const [request] = await tx
          .select()
          .from(schoolRegistrationRequests)
          .where(eq(schoolRegistrationRequests.id, input.requestId))
          .for('update')
          .limit(1);
        if (!request) return { ok: false as const, reason: 'not_found' as const };
        if (request.status === 'approved')
          return { ok: false as const, reason: 'already_approved' as const };
        if (request.status === 'rejected')
          return { ok: false as const, reason: 'already_rejected' as const };
        if (input.invitations.length < 1 || input.invitations.length > 2) {
          return { ok: false as const, reason: 'invalid_invitations' as const };
        }
        const normalizedSlug = input.slug.trim().toLowerCase();
        const [existing] = await tx
          .select({ id: institutions.id })
          .from(institutions)
          .where(sql`lower(${institutions.slug}) = ${normalizedSlug}`)
          .limit(1);
        if (existing) return { ok: false as const, reason: 'slug_exists' as const };

        const [institution] = await tx
          .insert(institutions)
          .values({
            name: request.schoolName,
            slug: normalizedSlug,
            status: 'onboarding_pending',
            timezone: 'Asia/Kolkata',
            locale: 'en-IN',
            currency: 'INR',
          })
          .returning({ id: institutions.id });
        await tx.insert(institutionSettings).values({ institutionId: institution.id });

        const expiresAt = new Date(input.now.getTime() + INVITATION_TTL_MS);
        const invitationIds: string[] = [];
        for (let index = 0; index < input.invitations.length; index += 1) {
          const invite = input.invitations[index]!;
          const email = invite.email.trim().toLowerCase();
          const [created] = await tx
            .insert(institutionInvitations)
            .values({
              id: invite.id,
              institutionId: institution.id,
              invitedEmail: email,
              intendedRole: 'school_owner',
              tokenHash: invite.tokenHash,
              expiresAt,
              createdByUserId: input.actorUserId,
              createdAt: input.now,
            })
            .returning({ id: institutionInvitations.id });
          invitationIds.push(created.id);
          await tx.insert(institutionOwnerSeats).values({
            institutionId: institution.id,
            seatNumber: index + 1,
            invitationId: created.id,
            status: 'pending',
            updatedAt: input.now,
          });
          await tx.insert(emailDeliveryOutbox).values({
            invitationId: created.id,
            recipientEmail: email,
            encryptedPayload: invite.encryptedOutbox.ciphertext,
            keyVersion: invite.encryptedOutbox.keyVersion,
            iv: invite.encryptedOutbox.iv,
            authTag: invite.encryptedOutbox.authTag,
            providerIdempotencyKey: invite.providerIdempotencyKey,
            status: 'pending',
            nextAttemptAt: input.now,
            createdAt: input.now,
            updatedAt: input.now,
          });
        }
        await tx
          .update(schoolRegistrationRequests)
          .set({
            status: 'approved',
            reviewedByUserId: input.actorUserId,
            reviewedAt: input.now,
            institutionId: institution.id,
            updatedAt: input.now,
          })
          .where(eq(schoolRegistrationRequests.id, input.requestId));
        await tx.insert(platformAuditEvents).values({
          actorUserId: input.actorUserId,
          institutionId: institution.id,
          action: 'platform.school_registration.approved',
          targetType: 'school_registration_request',
          targetId: input.requestId,
          metadata: { institutionId: institution.id, invitationCount: invitationIds.length },
        });
        return {
          ok: true as const,
          institutionId: institution.id,
          invitationCount: invitationIds.length,
        };
      }),
    );
  },
};
