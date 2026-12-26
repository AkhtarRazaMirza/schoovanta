import { randomUUID } from 'node:crypto';
import { and, count, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { withPgSerializationRetry } from '../../db/retry.js';
import {
  attendanceSessions,
  auditEvents,
  emailDeliveryOutbox,
  institutionOwnerSeats,
  institutionSettings,
  institutions,
  platformAuditEvents,
  platformBackupCodes,
  platformMfaChallenges,
  platformPermissions,
  platformRoleAssignments,
  platformRolePermissions,
  platformTotpFactors,
  securityNotificationOutbox,
  sessions,
  students,
  supportAccessActionApprovals,
  supportAccessGrantResources,
  supportAccessGrants,
  users,
} from '../../db/schema.js';
import type { PlatformRepository } from './types.js';

const SENSITIVE_PLATFORM_AUDIT_ACTION_PREFIXES = [
  'platform.mfa.',
  'platform.administrator.created',
  'platform.admin.',
  'platform.ownership.',
  'platform.security_policy.',
  'platform.account_recovery.',
  'platform.institution.recovery_',
  'platform.backup.policy.',
  'platform.infrastructure.destructive.',
] as const;

export function redactSensitivePlatformAuditMetadata(
  action: string,
  metadata: Record<string, unknown>,
  includeSensitiveDetails: boolean,
): Record<string, unknown> {
  const sensitive = SENSITIVE_PLATFORM_AUDIT_ACTION_PREFIXES.some(
    (prefix) => action === prefix || action.startsWith(prefix),
  );
  return sensitive && !includeSensitiveDetails ? {} : metadata;
}

export const platformRepository: PlatformRepository = {
  async getPlatformOverview() {
    const [schoolTotals] = await db.select({ total: count() }).from(institutions);
    const [activeTotals] = await db
      .select({ total: count() })
      .from(institutions)
      .where(eq(institutions.status, 'active'));
    const [onboardingTotals] = await db
      .select({ total: count() })
      .from(institutions)
      .where(eq(institutions.status, 'onboarding_pending'));
    const [restrictedTotals] = await db
      .select({ total: count() })
      .from(institutions)
      .where(eq(institutions.status, 'restricted'));
    const [suspendedTotals] = await db
      .select({ total: count() })
      .from(institutions)
      .where(eq(institutions.status, 'suspended'));
    const [studentTotals] = await db.select({ total: count() }).from(students);
    const institutionRows = await db
      .select({
        id: institutions.id,
        name: institutions.name,
        slug: institutions.slug,
        status: institutions.status,
        createdAt: institutions.createdAt,
        studentCount: count(students.id),
      })
      .from(institutions)
      .leftJoin(students, eq(students.institutionId, institutions.id))
      .groupBy(institutions.id)
      .orderBy(desc(institutions.createdAt))
      .limit(100);

    return {
      totalSchools: schoolTotals?.total ?? 0,
      activeSchools: activeTotals?.total ?? 0,
      onboardingSchools: onboardingTotals?.total ?? 0,
      restrictedSchools: restrictedTotals?.total ?? 0,
      suspendedSchools: suspendedTotals?.total ?? 0,
      totalStudents: studentTotals?.total ?? 0,
      institutions: institutionRows,
    };
  },
  async listSupportAccessHistory(limit, offset) {
    const grants = await db
      .select({
        id: supportAccessGrants.id,
        institutionId: supportAccessGrants.institutionId,
        institutionName: institutions.name,
        institutionSlug: institutions.slug,
        requestedByUserId: supportAccessGrants.requestedByUserId,
        recipientUserId: supportAccessGrants.recipientUserId,
        approvedByOwnerUserId: supportAccessGrants.approvedByOwnerUserId,
        supportCaseId: supportAccessGrants.supportCaseId,
        purpose: supportAccessGrants.purpose,
        status: supportAccessGrants.status,
        createdAt: supportAccessGrants.createdAt,
        approvedAt: supportAccessGrants.approvedAt,
        startsAt: supportAccessGrants.startsAt,
        expiresAt: supportAccessGrants.expiresAt,
        revokedAt: supportAccessGrants.revokedAt,
        closedAt: supportAccessGrants.closedAt,
      })
      .from(supportAccessGrants)
      .innerJoin(institutions, eq(institutions.id, supportAccessGrants.institutionId))
      .orderBy(desc(supportAccessGrants.createdAt))
      .limit(limit)
      .offset(offset);

    if (grants.length === 0) return [];

    const userIds = [
      ...new Set(
        grants.flatMap((grant) =>
          [grant.requestedByUserId, grant.recipientUserId, grant.approvedByOwnerUserId].filter(
            (userId): userId is string => Boolean(userId),
          ),
        ),
      ),
    ];
    const usersById = new Map(
      (
        await db
          .select({ id: users.id, fullName: users.fullName, email: users.email })
          .from(users)
          .where(inArray(users.id, userIds))
      ).map((user) => [user.id, user]),
    );
    const resources = await db
      .select({
        supportAccessGrantId: supportAccessGrantResources.supportAccessGrantId,
        resourceType: supportAccessGrantResources.resourceType,
        resourceId: supportAccessGrantResources.resourceId,
      })
      .from(supportAccessGrantResources)
      .where(
        inArray(
          supportAccessGrantResources.supportAccessGrantId,
          grants.map((g) => g.id),
        ),
      );
    const resourcesByGrant = new Map<string, Array<{ resourceType: string; resourceId: string }>>();
    for (const resource of resources) {
      const current = resourcesByGrant.get(resource.supportAccessGrantId) ?? [];
      current.push({ resourceType: resource.resourceType, resourceId: resource.resourceId });
      resourcesByGrant.set(resource.supportAccessGrantId, current);
    }

    return grants.map((grant) => {
      const requester = usersById.get(grant.requestedByUserId);
      const recipient = usersById.get(grant.recipientUserId);
      const approver = grant.approvedByOwnerUserId
        ? usersById.get(grant.approvedByOwnerUserId)
        : undefined;
      return {
        ...grant,
        requestedByName: requester?.fullName ?? null,
        requestedByEmail: requester?.email ?? null,
        recipientName: recipient?.fullName ?? null,
        recipientEmail: recipient?.email ?? null,
        approvedByOwnerName: approver?.fullName ?? null,
        approvedByOwnerEmail: approver?.email ?? null,
        resources: resourcesByGrant.get(grant.id) ?? [],
      };
    });
  },

  async listPlatformAuditEvents(limit, offset, includeSensitiveDetails) {
    const rows = await db
      .select({
        id: platformAuditEvents.id,
        actorUserId: platformAuditEvents.actorUserId,
        actorName: users.fullName,
        actorEmail: users.email,
        institutionId: platformAuditEvents.institutionId,
        institutionName: institutions.name,
        supportAccessGrantId: platformAuditEvents.supportAccessGrantId,
        action: platformAuditEvents.action,
        targetType: platformAuditEvents.targetType,
        targetId: platformAuditEvents.targetId,
        metadata: platformAuditEvents.metadata,
        createdAt: platformAuditEvents.createdAt,
      })
      .from(platformAuditEvents)
      .leftJoin(users, eq(users.id, platformAuditEvents.actorUserId))
      .leftJoin(institutions, eq(institutions.id, platformAuditEvents.institutionId))
      .orderBy(desc(platformAuditEvents.createdAt))
      .limit(limit)
      .offset(offset);

    return rows.map((row) => ({
      ...row,
      metadata: redactSensitivePlatformAuditMetadata(
        row.action,
        row.metadata,
        includeSensitiveDetails,
      ),
    }));
  },
  async hasPlatformRole(userId, role) {
    const [row] = await db
      .select({ id: platformRoleAssignments.id })
      .from(platformRoleAssignments)
      .where(
        and(eq(platformRoleAssignments.userId, userId), eq(platformRoleAssignments.role, role)),
      )
      .limit(1);
    return Boolean(row);
  },

  async hasPlatformPermission(userId, permissionCode) {
    const [row] = await db
      .select({ id: platformPermissions.id })
      .from(platformRoleAssignments)
      .innerJoin(
        platformRolePermissions,
        eq(platformRolePermissions.role, platformRoleAssignments.role),
      )
      .innerJoin(
        platformPermissions,
        eq(platformPermissions.id, platformRolePermissions.permissionId),
      )
      .where(
        and(
          eq(platformRoleAssignments.userId, userId),
          eq(platformRoleAssignments.role, 'platform_owner'),
          eq(platformPermissions.code, permissionCode),
        ),
      )
      .limit(1);
    return Boolean(row);
  },

  async suspendInstitution({ actorUserId, institutionId, reason, incidentRef, now }) {
    return db.transaction(async (tx) => {
      const [inst] = await tx
        .select({ id: institutions.id, status: institutions.status })
        .from(institutions)
        .where(eq(institutions.id, institutionId))
        .for('update')
        .limit(1);
      if (!inst) return 'not_found' as const;
      if (inst.status === 'archived') return 'already_archived' as const;

      await tx
        .update(institutions)
        .set({ status: 'suspended', updatedAt: now })
        .where(eq(institutions.id, institutionId));

      const owners = await tx
        .select({ userId: users.id, email: users.email })
        .from(platformRoleAssignments)
        .innerJoin(users, eq(users.id, platformRoleAssignments.userId))
        .where(and(eq(platformRoleAssignments.role, 'platform_owner'), eq(users.isActive, true)));

      for (const owner of owners) {
        await tx.insert(securityNotificationOutbox).values({
          userId: owner.userId,
          eventType: 'platform.school.emergency_suspended',
          recipientEmail: owner.email,
          providerIdempotencyKey: `suspend:${institutionId}:${owner.userId}:${now.getTime()}`,
          nextAttemptAt: now,
        });
      }

      await tx.insert(platformAuditEvents).values({
        actorUserId,
        institutionId,
        action: 'platform.institution.suspended',
        targetType: 'institution',
        targetId: institutionId,
        metadata: {
          previousStatus: inst.status,
          reason,
          incidentRef: incidentRef ?? null,
          notifiedOwnerCount: owners.length,
        },
      });
      return 'suspended' as const;
    });
  },

  async restoreInstitution({ actorUserId, institutionId, reason, now }) {
    return db.transaction(async (tx) => {
      const [inst] = await tx
        .select({ id: institutions.id, status: institutions.status })
        .from(institutions)
        .where(eq(institutions.id, institutionId))
        .for('update')
        .limit(1);
      if (!inst) return { ok: false as const, reason: 'not_found' as const };
      if (inst.status !== 'suspended') {
        return { ok: false as const, reason: 'not_suspended' as const };
      }

      const activeSeats = await tx
        .select({ userId: institutionOwnerSeats.userId })
        .from(institutionOwnerSeats)
        .where(
          and(
            eq(institutionOwnerSeats.institutionId, institutionId),
            eq(institutionOwnerSeats.status, 'active'),
          ),
        );
      const distinctOwners = new Set(activeSeats.map((s) => s.userId).filter(Boolean));
      const nextStatus: 'active' | 'restricted' =
        activeSeats.length >= 1 && distinctOwners.size === activeSeats.length
          ? 'active'
          : 'restricted';

      await tx
        .update(institutions)
        .set({ status: nextStatus, updatedAt: now })
        .where(eq(institutions.id, institutionId));
      await tx.insert(platformAuditEvents).values({
        actorUserId,
        institutionId,
        action: 'platform.institution.restored',
        targetType: 'institution',
        targetId: institutionId,
        metadata: { nextStatus, reason },
      });
      return { ok: true as const, status: nextStatus };
    });
  },

  async findUserEmail(userId) {
    const [row] = await db
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.isActive, true)))
      .limit(1);
    return row?.email;
  },

  async findTotpFactorByStatus(userId, status) {
    const [row] = await db
      .select({
        id: platformTotpFactors.id,
        userId: platformTotpFactors.userId,
        status: platformTotpFactors.status,
        keyVersion: platformTotpFactors.keyVersion,
        encryptedSecret: platformTotpFactors.encryptedSecret,
        iv: platformTotpFactors.iv,
        authTag: platformTotpFactors.authTag,
        lastVerifiedStep: platformTotpFactors.lastVerifiedStep,
      })
      .from(platformTotpFactors)
      .where(and(eq(platformTotpFactors.userId, userId), eq(platformTotpFactors.status, status)))
      .limit(1);
    return row;
  },

  async createPendingTotpFactor(userId, encrypted, now) {
    return db.transaction(async (tx) => {
      await tx
        .update(platformTotpFactors)
        .set({ status: 'revoked', revokedAt: now })
        .where(
          and(eq(platformTotpFactors.userId, userId), eq(platformTotpFactors.status, 'pending')),
        );
      const [inserted] = await tx
        .insert(platformTotpFactors)
        .values({
          userId,
          status: 'pending',
          keyVersion: encrypted.keyVersion,
          encryptedSecret: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
        })
        .returning({ id: platformTotpFactors.id });
      return { id: inserted.id };
    });
  },

  async activatePendingTotpFactor({
    userId,
    factorId,
    matchedStep,
    batchId,
    backupCodeHashes,
    now,
  }) {
    return withPgSerializationRetry(() =>
      db.transaction(async (tx) => {
        await tx
          .update(platformTotpFactors)
          .set({ status: 'revoked', revokedAt: now })
          .where(
            and(eq(platformTotpFactors.userId, userId), eq(platformTotpFactors.status, 'active')),
          );

        const [activated] = await tx
          .update(platformTotpFactors)
          .set({
            status: 'active',
            activatedAt: now,
            lastVerifiedStep: matchedStep,
          })
          .where(
            and(
              eq(platformTotpFactors.id, factorId),
              eq(platformTotpFactors.userId, userId),
              eq(platformTotpFactors.status, 'pending'),
              lt(platformTotpFactors.lastVerifiedStep, matchedStep),
            ),
          )
          .returning({ id: platformTotpFactors.id });

        if (!activated) return false;

        await tx
          .update(platformBackupCodes)
          .set({ invalidatedAt: now })
          .where(
            and(eq(platformBackupCodes.userId, userId), isNull(platformBackupCodes.invalidatedAt)),
          );

        await tx.insert(platformBackupCodes).values(
          backupCodeHashes.map((codeHash) => ({
            userId,
            batchId,
            codeHash,
          })),
        );

        await tx.insert(platformAuditEvents).values({
          actorUserId: userId,
          action: 'platform.mfa.totp_enrolled',
          targetType: 'platform_totp_factor',
          targetId: factorId,
          metadata: { backupCodesIssued: backupCodeHashes.length },
        });
        return true;
      }),
    );
  },

  async createActionMfaChallenge({
    userId,
    factorId,
    matchedStep,
    action,
    institutionId,
    expiresAt,
    now,
  }) {
    return withPgSerializationRetry(() =>
      db.transaction(async (tx) => {
        const [updatedFactor] = await tx
          .update(platformTotpFactors)
          .set({ lastVerifiedStep: matchedStep })
          .where(
            and(
              eq(platformTotpFactors.id, factorId),
              eq(platformTotpFactors.userId, userId),
              eq(platformTotpFactors.status, 'active'),
              lt(platformTotpFactors.lastVerifiedStep, matchedStep),
            ),
          )
          .returning({ id: platformTotpFactors.id });

        if (!updatedFactor) return undefined;

        const [challenge] = await tx
          .insert(platformMfaChallenges)
          .values({
            userId,
            factorId,
            action,
            institutionId,
            expiresAt,
            createdAt: now,
          })
          .returning({ id: platformMfaChallenges.id });

        await tx.insert(platformAuditEvents).values({
          actorUserId: userId,
          institutionId,
          action: 'platform.mfa.challenge_verified',
          targetType: 'platform_mfa_challenge',
          targetId: challenge.id,
          metadata: { intendedAction: action },
        });

        return { challengeId: challenge.id };
      }),
    );
  },

  async consumeMfaChallenge({ challengeId, userId, action, institutionId, now }) {
    return db.transaction(async (tx) => {
      const institutionCondition = institutionId
        ? eq(platformMfaChallenges.institutionId, institutionId)
        : isNull(platformMfaChallenges.institutionId);

      const [consumed] = await tx
        .update(platformMfaChallenges)
        .set({ consumedAt: now })
        .where(
          and(
            eq(platformMfaChallenges.id, challengeId),
            eq(platformMfaChallenges.userId, userId),
            eq(platformMfaChallenges.action, action),
            institutionCondition,
            isNull(platformMfaChallenges.consumedAt),
            gt(platformMfaChallenges.expiresAt, now),
          ),
        )
        .returning({ id: platformMfaChallenges.id });

      return Boolean(consumed);
    });
  },

  async consumeBackupCode(userId, codeHash, now) {
    const [consumed] = await db
      .update(platformBackupCodes)
      .set({ consumedAt: now })
      .where(
        and(
          eq(platformBackupCodes.userId, userId),
          eq(platformBackupCodes.codeHash, codeHash),
          isNull(platformBackupCodes.consumedAt),
          isNull(platformBackupCodes.invalidatedAt),
        ),
      )
      .returning({ id: platformBackupCodes.id });

    if (consumed) {
      await db.insert(platformAuditEvents).values({
        actorUserId: userId,
        action: 'platform.mfa.backup_code_consumed',
        targetType: 'platform_backup_code',
        targetId: consumed.id,
        metadata: {},
      });
    }
    return Boolean(consumed);
  },

  async regenerateBackupCodes({
    userId,
    factorId,
    matchedStep,
    batchId,
    backupCodeHashes,
    recipientEmail,
    providerIdempotencyKey,
    now,
  }) {
    return withPgSerializationRetry(() =>
      db.transaction(async (tx) => {
        const [updatedFactor] = await tx
          .update(platformTotpFactors)
          .set({ lastVerifiedStep: matchedStep })
          .where(
            and(
              eq(platformTotpFactors.id, factorId),
              eq(platformTotpFactors.userId, userId),
              eq(platformTotpFactors.status, 'active'),
              lt(platformTotpFactors.lastVerifiedStep, matchedStep),
            ),
          )
          .returning({ id: platformTotpFactors.id });

        if (!updatedFactor) return { ok: false as const };

        await tx
          .update(platformBackupCodes)
          .set({ invalidatedAt: now })
          .where(
            and(eq(platformBackupCodes.userId, userId), isNull(platformBackupCodes.invalidatedAt)),
          );

        await tx.insert(platformBackupCodes).values(
          backupCodeHashes.map((codeHash) => ({
            userId,
            batchId,
            codeHash,
          })),
        );

        const [notification] = await tx
          .insert(securityNotificationOutbox)
          .values({
            userId,
            eventType: 'backup_codes_regenerated',
            recipientEmail,
            providerIdempotencyKey,
            status: 'pending',
            nextAttemptAt: now,
          })
          .returning({ id: securityNotificationOutbox.id });

        await tx.insert(platformAuditEvents).values({
          actorUserId: userId,
          action: 'platform.mfa.backup_codes_regenerated',
          targetType: 'platform_backup_code_batch',
          targetId: batchId,
          metadata: { notificationId: notification.id },
        });

        return { ok: true as const, notificationId: notification.id };
      }),
    );
  },

  async resetTotpForManualRecovery({ targetUserId, reviewerId, ticketRef, reason, now }) {
    await db.transaction(async (tx) => {
      await tx
        .update(platformTotpFactors)
        .set({ status: 'revoked', revokedAt: now })
        .where(
          and(
            eq(platformTotpFactors.userId, targetUserId),
            sql`${platformTotpFactors.status} IN ('pending', 'active')`,
          ),
        );
      await tx
        .update(platformBackupCodes)
        .set({ invalidatedAt: now })
        .where(
          and(
            eq(platformBackupCodes.userId, targetUserId),
            isNull(platformBackupCodes.invalidatedAt),
          ),
        );
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, targetUserId), isNull(sessions.revokedAt)));
      await tx.insert(platformAuditEvents).values({
        actorUserId: reviewerId,
        action: 'platform.mfa.manual_recovery_reset',
        targetType: 'user',
        targetId: targetUserId,
        metadata: { ticketRef, reason, evidenceVerified: true },
      });
    });
  },

  async listSecurityNotifications(userId) {
    return db
      .select({
        id: securityNotificationOutbox.id,
        userId: securityNotificationOutbox.userId,
        eventType: securityNotificationOutbox.eventType,
        recipientEmail: securityNotificationOutbox.recipientEmail,
        inAppReadAt: securityNotificationOutbox.inAppReadAt,
        providerIdempotencyKey: securityNotificationOutbox.providerIdempotencyKey,
        providerMessageId: securityNotificationOutbox.providerMessageId,
        status: securityNotificationOutbox.status,
        claimCount: securityNotificationOutbox.claimCount,
        providerAttemptCount: securityNotificationOutbox.providerAttemptCount,
        manualRetryCount: securityNotificationOutbox.manualRetryCount,
        lockedBy: securityNotificationOutbox.lockedBy,
        leaseGeneration: securityNotificationOutbox.leaseGeneration,
        leaseExpiresAt: securityNotificationOutbox.leaseExpiresAt,
        firstDispatchedAt: securityNotificationOutbox.firstDispatchedAt,
        lastDispatchedAt: securityNotificationOutbox.lastDispatchedAt,
        nextAttemptAt: securityNotificationOutbox.nextAttemptAt,
        lastErrorCode: securityNotificationOutbox.lastErrorCode,
        createdAt: securityNotificationOutbox.createdAt,
      })
      .from(securityNotificationOutbox)
      .where(eq(securityNotificationOutbox.userId, userId))
      .orderBy(desc(securityNotificationOutbox.createdAt));
  },

  async requestManualNotificationRetry({ notificationId, userId, now }) {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          id: securityNotificationOutbox.id,
          status: securityNotificationOutbox.status,
          manualRetryCount: securityNotificationOutbox.manualRetryCount,
        })
        .from(securityNotificationOutbox)
        .where(
          and(
            eq(securityNotificationOutbox.id, notificationId),
            eq(securityNotificationOutbox.userId, userId),
          ),
        )
        .for('update')
        .limit(1);

      if (!row) return 'not_found' as const;
      if (row.status === 'delivery_unknown') return 'delivery_unknown' as const;
      if (row.status !== 'failed_terminal') return 'not_terminal' as const;
      if (row.manualRetryCount >= 3) return 'cap_reached' as const;

      await tx
        .update(securityNotificationOutbox)
        .set({
          status: 'retry_scheduled',
          manualRetryCount: row.manualRetryCount + 1,
          nextAttemptAt: now,
          updatedAt: now,
        })
        .where(eq(securityNotificationOutbox.id, row.id));

      await tx.insert(platformAuditEvents).values({
        actorUserId: userId,
        action: 'platform.notification.manual_retry_requested',
        targetType: 'security_notification_outbox',
        targetId: row.id,
        metadata: { manualRetryCount: row.manualRetryCount + 1 },
      });

      return 'scheduled' as const;
    });
  },

  async reconcileOutboxDeliveryUnknown({
    kind,
    outboxId,
    actorUserId,
    outcome,
    providerMessageId,
    reason,
    now,
  }) {
    return db.transaction(async (tx) => {
      if (kind === 'email') {
        const [updated] = await tx
          .update(emailDeliveryOutbox)
          .set({
            status: outcome,
            providerMessageId: outcome === 'provider_accepted' ? (providerMessageId ?? null) : null,
            providerAcceptedAt: outcome === 'provider_accepted' ? now : null,
            encryptedPayload: null,
            iv: null,
            authTag: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(emailDeliveryOutbox.id, outboxId),
              eq(emailDeliveryOutbox.status, 'delivery_unknown'),
            ),
          )
          .returning({ id: emailDeliveryOutbox.id });
        if (!updated) return false;
      } else {
        const [updated] = await tx
          .update(securityNotificationOutbox)
          .set({
            status: outcome,
            providerMessageId: outcome === 'provider_accepted' ? (providerMessageId ?? null) : null,
            providerAcceptedAt: outcome === 'provider_accepted' ? now : null,
            updatedAt: now,
          })
          .where(
            and(
              eq(securityNotificationOutbox.id, outboxId),
              eq(securityNotificationOutbox.status, 'delivery_unknown'),
            ),
          )
          .returning({ id: securityNotificationOutbox.id });
        if (!updated) return false;
      }

      await tx.insert(platformAuditEvents).values({
        actorUserId,
        action:
          outcome === 'provider_accepted'
            ? 'outbox.reconciled_provider_accepted'
            : 'outbox.reconciled_failed',
        targetType: kind === 'email' ? 'email_delivery_outbox' : 'security_notification_outbox',
        targetId: outboxId,
        metadata: { reason },
      });
      return true;
    });
  },

  async requestSupportAccessGrant(input) {
    return db.transaction(async (tx) => {
      const [grant] = await tx
        .insert(supportAccessGrants)
        .values({
          institutionId: input.institutionId,
          requestedByUserId: input.requestedByUserId,
          recipientUserId: input.recipientUserId,
          supportCaseId: input.supportCaseId,
          purpose: input.purpose,
          status: 'pending',
        })
        .returning({ id: supportAccessGrants.id });

      if (input.resources.length > 0) {
        await tx.insert(supportAccessGrantResources).values(
          input.resources.map((r) => ({
            institutionId: input.institutionId,
            supportAccessGrantId: grant.id,
            resourceType: r.resourceType,
            resourceId: r.resourceId,
          })),
        );
      }

      await tx.insert(platformAuditEvents).values({
        actorUserId: input.requestedByUserId,
        institutionId: input.institutionId,
        supportAccessGrantId: grant.id,
        action: 'platform.support_grant.requested',
        targetType: 'support_access_grant',
        targetId: grant.id,
        metadata: { supportCaseId: input.supportCaseId, resourceCount: input.resources.length },
      });

      return { grantId: grant.id };
    });
  },

  async approveSupportAccessGrant({ grantId, approvedByOwnerUserId, durationMinutes, now }) {
    if (durationMinutes <= 0 || durationMinutes > 120) {
      return { ok: false as const, reason: 'duration_exceeded' as const };
    }
    return db.transaction(async (tx) => {
      const [grant] = await tx
        .select({
          id: supportAccessGrants.id,
          institutionId: supportAccessGrants.institutionId,
          status: supportAccessGrants.status,
          grantVersion: supportAccessGrants.grantVersion,
        })
        .from(supportAccessGrants)
        .where(eq(supportAccessGrants.id, grantId))
        .for('update')
        .limit(1);

      if (!grant) return { ok: false as const, reason: 'not_found' as const };
      if (grant.status !== 'pending')
        return { ok: false as const, reason: 'invalid_state' as const };

      const startsAt = now;
      const expiresAt = new Date(now.getTime() + durationMinutes * 60_000);

      await tx
        .update(supportAccessGrants)
        .set({
          status: 'active',
          approvedByOwnerUserId,
          approvedAt: now,
          startsAt,
          expiresAt,
          activatedAt: now,
          grantVersion: grant.grantVersion + 1,
        })
        .where(eq(supportAccessGrants.id, grant.id));

      await tx.insert(platformAuditEvents).values({
        actorUserId: approvedByOwnerUserId,
        institutionId: grant.institutionId,
        supportAccessGrantId: grant.id,
        action: 'platform.support_grant.approved',
        targetType: 'support_access_grant',
        targetId: grant.id,
        metadata: { durationMinutes, expiresAt: expiresAt.toISOString() },
      });

      return { ok: true as const, startsAt, expiresAt };
    });
  },

  async revokeSupportAccessGrant({ grantId, revokedByUserId, reason, now }) {
    return db.transaction(async (tx) => {
      const [updated] = await tx
        .update(supportAccessGrants)
        .set({ status: 'revoked', revokedAt: now })
        .where(
          and(
            eq(supportAccessGrants.id, grantId),
            sql`${supportAccessGrants.status} IN ('pending', 'approved', 'active')`,
          ),
        )
        .returning({
          id: supportAccessGrants.id,
          institutionId: supportAccessGrants.institutionId,
        });
      if (!updated) return false;

      await tx.insert(platformAuditEvents).values({
        actorUserId: revokedByUserId,
        institutionId: updated.institutionId,
        supportAccessGrantId: updated.id,
        action: 'platform.support_grant.revoked',
        targetType: 'support_access_grant',
        targetId: updated.id,
        metadata: { reason },
      });
      return true;
    });
  },

  async approveSupportWriteAction(input) {
    return db.transaction(async (tx) => {
      const [grant] = await tx
        .select({
          id: supportAccessGrants.id,
          status: supportAccessGrants.status,
          recipientUserId: supportAccessGrants.recipientUserId,
          expiresAt: supportAccessGrants.expiresAt,
          revokedAt: supportAccessGrants.revokedAt,
        })
        .from(supportAccessGrants)
        .where(
          and(
            eq(supportAccessGrants.id, input.grantId),
            eq(supportAccessGrants.institutionId, input.institutionId),
          ),
        )
        .for('share')
        .limit(1);
      if (
        !grant ||
        grant.status !== 'active' ||
        grant.revokedAt !== null ||
        !grant.expiresAt ||
        grant.expiresAt <= input.now ||
        grant.recipientUserId !== input.requestedByUserId
      ) {
        return undefined;
      }

      const [resource] = await tx
        .select({ id: supportAccessGrantResources.id })
        .from(supportAccessGrantResources)
        .where(
          and(
            eq(supportAccessGrantResources.institutionId, input.institutionId),
            eq(supportAccessGrantResources.supportAccessGrantId, input.grantId),
            eq(supportAccessGrantResources.resourceType, input.resourceType),
            eq(supportAccessGrantResources.resourceId, input.resourceId),
          ),
        )
        .limit(1);
      if (!resource) return undefined;

      const [approval] = await tx
        .insert(supportAccessActionApprovals)
        .values({
          institutionId: input.institutionId,
          supportAccessGrantId: input.grantId,
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          actionCode: input.actionCode,
          requestedByUserId: input.requestedByUserId,
          approvedByOwnerUserId: input.approvedByOwnerUserId,
          status: 'approved',
          requestReason: input.requestReason,
          decisionReason: input.decisionReason,
          approvedAt: input.now,
        })
        .returning({ id: supportAccessActionApprovals.id });

      await tx.insert(platformAuditEvents).values({
        actorUserId: input.approvedByOwnerUserId,
        institutionId: input.institutionId,
        supportAccessGrantId: input.grantId,
        action: 'platform.support_action.approved',
        targetType: input.resourceType,
        targetId: input.resourceId,
        metadata: { actionCode: input.actionCode, approvalId: approval.id },
      });

      return { approvalId: approval.id };
    });
  },

  async resolveSupportAccessContext({
    grantId,
    actorUserId,
    institutionId,
    supportCaseId,
    resourceType,
    resourceId,
    requestId,
    now,
  }) {
    const normalizedCaseId = supportCaseId.trim();
    if (!normalizedCaseId) return undefined;

    const [grant] = await db
      .select({
        id: supportAccessGrants.id,
        institutionId: supportAccessGrants.institutionId,
        recipientUserId: supportAccessGrants.recipientUserId,
        approvedByOwnerUserId: supportAccessGrants.approvedByOwnerUserId,
        supportCaseId: supportAccessGrants.supportCaseId,
        status: supportAccessGrants.status,
        grantVersion: supportAccessGrants.grantVersion,
        expiresAt: supportAccessGrants.expiresAt,
        revokedAt: supportAccessGrants.revokedAt,
      })
      .from(supportAccessGrants)
      .innerJoin(
        supportAccessGrantResources,
        and(
          eq(supportAccessGrantResources.institutionId, supportAccessGrants.institutionId),
          eq(supportAccessGrantResources.supportAccessGrantId, supportAccessGrants.id),
        ),
      )
      .where(
        and(
          eq(supportAccessGrants.id, grantId),
          eq(supportAccessGrants.institutionId, institutionId),
          eq(supportAccessGrants.recipientUserId, actorUserId),
          eq(supportAccessGrants.supportCaseId, normalizedCaseId),
          eq(supportAccessGrants.status, 'active'),
          isNull(supportAccessGrants.revokedAt),
          gt(supportAccessGrants.expiresAt, now),
          eq(supportAccessGrantResources.resourceType, resourceType),
          eq(supportAccessGrantResources.resourceId, resourceId),
        ),
      )
      .limit(1);

    if (!grant || !grant.approvedByOwnerUserId || !grant.expiresAt) return undefined;

    return Object.freeze({
      grantId: grant.id,
      institutionId: grant.institutionId,
      recipientUserId: grant.recipientUserId,
      approvedByOwnerUserId: grant.approvedByOwnerUserId,
      supportCaseId: grant.supportCaseId,
      grantVersion: grant.grantVersion,
      expiresAt: grant.expiresAt,
      resourceType,
      resourceId,
      requestId: requestId ?? randomUUID(),
    });
  },

  async consumeSupportWriteApproval(input) {
    return db.transaction(async (tx) => {
      const [consumed] = await tx
        .update(supportAccessActionApprovals)
        .set({
          status: 'consumed',
          consumedAt: input.now,
          consumedByUserId: input.actorUserId,
        })
        .where(
          and(
            eq(supportAccessActionApprovals.institutionId, input.institutionId),
            eq(supportAccessActionApprovals.supportAccessGrantId, input.grantId),
            eq(supportAccessActionApprovals.resourceType, input.resourceType),
            eq(supportAccessActionApprovals.resourceId, input.resourceId),
            eq(supportAccessActionApprovals.actionCode, input.actionCode),
            eq(supportAccessActionApprovals.status, 'approved'),
          ),
        )
        .returning({ id: supportAccessActionApprovals.id });
      if (!consumed) return undefined;

      await tx.insert(platformAuditEvents).values({
        actorUserId: input.actorUserId,
        institutionId: input.institutionId,
        supportAccessGrantId: input.grantId,
        action: 'platform.support_action.consumed',
        targetType: input.resourceType,
        targetId: input.resourceId,
        metadata: { actionCode: input.actionCode, approvalId: consumed.id },
      });
      return { approvalId: consumed.id };
    });
  },

  async readAttendanceSessionWithSupportContext({
    grantId,
    actorUserId,
    institutionId,
    supportCaseId,
    sessionId,
    requestId,
    now,
  }) {
    const normalizedCaseId = supportCaseId.trim();
    if (!normalizedCaseId) {
      return { ok: false as const, reason: 'support_access_denied' as const };
    }
    const serverRequestId = requestId || randomUUID();

    return db.transaction(async (tx) => {
      // Lock the support grant inside the read transaction so revocation and read serialize deterministically
      const [grant] = await tx
        .select({
          id: supportAccessGrants.id,
          institutionId: supportAccessGrants.institutionId,
          recipientUserId: supportAccessGrants.recipientUserId,
          approvedByOwnerUserId: supportAccessGrants.approvedByOwnerUserId,
          supportCaseId: supportAccessGrants.supportCaseId,
          status: supportAccessGrants.status,
          grantVersion: supportAccessGrants.grantVersion,
          expiresAt: supportAccessGrants.expiresAt,
          revokedAt: supportAccessGrants.revokedAt,
        })
        .from(supportAccessGrants)
        .where(
          and(
            eq(supportAccessGrants.id, grantId),
            eq(supportAccessGrants.institutionId, institutionId),
          ),
        )
        .for('update')
        .limit(1);

      if (
        !grant ||
        grant.status !== 'active' ||
        grant.revokedAt !== null ||
        !grant.expiresAt ||
        grant.expiresAt <= now ||
        grant.recipientUserId !== actorUserId ||
        grant.supportCaseId !== normalizedCaseId ||
        !grant.approvedByOwnerUserId
      ) {
        return { ok: false as const, reason: 'support_access_denied' as const };
      }

      const [resource] = await tx
        .select({ id: supportAccessGrantResources.id })
        .from(supportAccessGrantResources)
        .where(
          and(
            eq(supportAccessGrantResources.institutionId, grant.institutionId),
            eq(supportAccessGrantResources.supportAccessGrantId, grant.id),
            eq(supportAccessGrantResources.resourceType, 'attendance_session'),
            eq(supportAccessGrantResources.resourceId, sessionId),
          ),
        )
        .limit(1);
      if (!resource) {
        return { ok: false as const, reason: 'support_access_denied' as const };
      }

      const supportContext = Object.freeze({
        grantId: grant.id,
        institutionId: grant.institutionId,
        recipientUserId: grant.recipientUserId,
        approvedByOwnerUserId: grant.approvedByOwnerUserId,
        supportCaseId: grant.supportCaseId,
        grantVersion: grant.grantVersion,
        expiresAt: grant.expiresAt,
        resourceType: 'attendance_session',
        resourceId: sessionId,
        requestId: serverRequestId,
      });

      const [session] = await tx
        .select({
          id: attendanceSessions.id,
          institutionId: attendanceSessions.institutionId,
          attendanceDate: attendanceSessions.attendanceDate,
          status: attendanceSessions.status,
        })
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.institutionId, supportContext.institutionId),
            eq(attendanceSessions.id, supportContext.resourceId),
          ),
        )
        .limit(1);
      if (!session) {
        return { ok: false as const, reason: 'resource_not_found' as const };
      }

      await tx.insert(platformAuditEvents).values({
        actorUserId,
        institutionId: supportContext.institutionId,
        supportAccessGrantId: supportContext.grantId,
        action: 'platform.support_read.attendance_session',
        targetType: 'attendance_session',
        targetId: session.id,
        metadata: {
          requestId: supportContext.requestId,
          supportCaseId: supportContext.supportCaseId,
          grantVersion: supportContext.grantVersion,
        },
      });

      return { ok: true as const, supportContext, session };
    });
  },

  async updateInstitutionSettingsWithSupportContext({
    grantId,
    actorUserId,
    institutionId,
    supportCaseId,
    excusedEnabled,
    reason,
    requestId,
    now,
  }) {
    const normalizedCaseId = supportCaseId.trim();
    if (!normalizedCaseId) {
      return { ok: false as const, reason: 'support_access_denied' as const };
    }

    return db.transaction(async (tx) => {
      // Lock the support grant inside the write transaction so revocation cannot race with execution
      const [grant] = await tx
        .select({
          id: supportAccessGrants.id,
          institutionId: supportAccessGrants.institutionId,
          recipientUserId: supportAccessGrants.recipientUserId,
          approvedByOwnerUserId: supportAccessGrants.approvedByOwnerUserId,
          supportCaseId: supportAccessGrants.supportCaseId,
          status: supportAccessGrants.status,
          grantVersion: supportAccessGrants.grantVersion,
          expiresAt: supportAccessGrants.expiresAt,
          revokedAt: supportAccessGrants.revokedAt,
        })
        .from(supportAccessGrants)
        .where(
          and(
            eq(supportAccessGrants.id, grantId),
            eq(supportAccessGrants.institutionId, institutionId),
          ),
        )
        .for('update')
        .limit(1);

      if (
        !grant ||
        grant.status !== 'active' ||
        grant.revokedAt !== null ||
        !grant.expiresAt ||
        grant.expiresAt <= now ||
        grant.recipientUserId !== actorUserId ||
        grant.supportCaseId !== normalizedCaseId ||
        !grant.approvedByOwnerUserId
      ) {
        return { ok: false as const, reason: 'support_access_denied' as const };
      }

      const [resource] = await tx
        .select({ id: supportAccessGrantResources.id })
        .from(supportAccessGrantResources)
        .where(
          and(
            eq(supportAccessGrantResources.institutionId, grant.institutionId),
            eq(supportAccessGrantResources.supportAccessGrantId, grant.id),
            eq(supportAccessGrantResources.resourceType, 'institution_settings'),
            eq(supportAccessGrantResources.resourceId, institutionId),
          ),
        )
        .limit(1);
      if (!resource) {
        return { ok: false as const, reason: 'support_access_denied' as const };
      }

      const supportContext = Object.freeze({
        grantId: grant.id,
        institutionId: grant.institutionId,
        recipientUserId: grant.recipientUserId,
        approvedByOwnerUserId: grant.approvedByOwnerUserId,
        supportCaseId: grant.supportCaseId,
        grantVersion: grant.grantVersion,
        expiresAt: grant.expiresAt,
        resourceType: 'institution_settings',
        resourceId: institutionId,
        requestId: requestId || randomUUID(),
      });

      const [existing] = await tx
        .select({
          institutionId: institutionSettings.institutionId,
          attendancePolicy: institutionSettings.attendancePolicy,
        })
        .from(institutionSettings)
        .where(eq(institutionSettings.institutionId, supportContext.institutionId))
        .for('update')
        .limit(1);
      if (!existing) {
        return { ok: false as const, reason: 'resource_not_found' as const };
      }

      const [consumed] = await tx
        .update(supportAccessActionApprovals)
        .set({
          status: 'consumed',
          consumedAt: now,
          consumedByUserId: actorUserId,
        })
        .where(
          and(
            eq(supportAccessActionApprovals.institutionId, supportContext.institutionId),
            eq(supportAccessActionApprovals.supportAccessGrantId, supportContext.grantId),
            eq(supportAccessActionApprovals.resourceType, 'institution_settings'),
            eq(supportAccessActionApprovals.resourceId, supportContext.resourceId),
            eq(supportAccessActionApprovals.actionCode, 'institution.settings.support_patch'),
            eq(supportAccessActionApprovals.status, 'approved'),
          ),
        )
        .returning({ id: supportAccessActionApprovals.id });
      if (!consumed) {
        return { ok: false as const, reason: 'write_approval_required' as const };
      }

      await tx
        .update(institutionSettings)
        .set({
          attendancePolicy: { ...existing.attendancePolicy, excusedEnabled },
          updatedAt: now,
        })
        .where(eq(institutionSettings.institutionId, supportContext.institutionId));

      await tx.insert(auditEvents).values({
        institutionId: supportContext.institutionId,
        actorUserId: null,
        action: 'institution.settings.support_patch',
        resourceType: 'institution_settings',
        resourceId: supportContext.institutionId,
        metadata: {
          requestId: supportContext.requestId,
          reason,
          excusedEnabled,
          supportActorUserId: actorUserId,
          supportAccessGrantId: supportContext.grantId,
          grantVersion: supportContext.grantVersion,
          approvalId: consumed.id,
        },
      });
      await tx.insert(platformAuditEvents).values({
        actorUserId,
        institutionId: supportContext.institutionId,
        supportAccessGrantId: supportContext.grantId,
        action: 'platform.support_write.institution_settings',
        targetType: 'institution_settings',
        targetId: supportContext.institutionId,
        metadata: {
          requestId: supportContext.requestId,
          reason,
          approvalId: consumed.id,
          supportCaseId: supportContext.supportCaseId,
          grantVersion: supportContext.grantVersion,
        },
      });

      return {
        ok: true as const,
        supportContext,
        approvalId: consumed.id,
        institutionId: supportContext.institutionId,
      };
    });
  },

  async approveProductionMigration({ actorUserId, migrationName, checksum }) {
    const [event] = await db
      .insert(platformAuditEvents)
      .values({
        actorUserId,
        action: 'platform.migration.approved',
        targetType: 'database_migration',
        targetId: migrationName,
        metadata: { checksum, targetIdRef: randomUUID() },
      })
      .returning({ id: platformAuditEvents.id });
    return { approvalEventId: event.id };
  },

  async executeProductionMigration({ actorUserId, approvalEventId, migrationName, checksum }) {
    return db.transaction(async (tx) => {
      const [approval] = await tx
        .select({
          id: platformAuditEvents.id,
          actorUserId: platformAuditEvents.actorUserId,
          targetId: platformAuditEvents.targetId,
          metadata: platformAuditEvents.metadata,
        })
        .from(platformAuditEvents)
        .where(
          and(
            eq(platformAuditEvents.id, approvalEventId),
            eq(platformAuditEvents.action, 'platform.migration.approved'),
            eq(platformAuditEvents.targetId, migrationName),
          ),
        )
        .for('update')
        .limit(1);

      if (!approval) return { ok: false as const, reason: 'approval_not_found' as const };
      if (approval.actorUserId === actorUserId) {
        return { ok: false as const, reason: 'self_approval_forbidden' as const };
      }
      const meta = approval.metadata as { checksum?: string };
      if (meta.checksum !== checksum) {
        return { ok: false as const, reason: 'checksum_mismatch' as const };
      }

      const [alreadyExecuted] = await tx
        .select({ id: platformAuditEvents.id })
        .from(platformAuditEvents)
        .where(
          and(
            eq(platformAuditEvents.action, 'platform.migration.executed'),
            sql`${platformAuditEvents.metadata}->>'approvalEventId' = ${approvalEventId}`,
          ),
        )
        .limit(1);
      if (alreadyExecuted) {
        return { ok: false as const, reason: 'already_executed' as const };
      }

      const [execEvent] = await tx
        .insert(platformAuditEvents)
        .values({
          actorUserId,
          action: 'platform.migration.executed',
          targetType: 'database_migration',
          targetId: migrationName,
          metadata: { approvalEventId, checksum },
        })
        .returning({ id: platformAuditEvents.id });

      return { ok: true as const, executionEventId: execEvent.id };
    });
  },
};
