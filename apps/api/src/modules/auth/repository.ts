import { and, eq, gt, isNull, inArray, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import {
  institutions,
  institutionMemberships,
  membershipRoles,
  schoolPermissions,
  schoolRolePermissions,
  sessionRefreshTokens,
  sessions,
  users,
  auditEvents,
  passwordResetTokens,
  institutionInvitations,
  platformRoleAssignments,
  platformAuditEvents,
} from '../../db/schema.js';
import type { AuthRepository, InstitutionAuthContext } from './types.js';
import { INVITATION_TTL_MS } from './invitations.js';

export const authRepository: AuthRepository = {
  async findUserByEmail(email) {
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        passwordHash: users.passwordHash,
        isActive: users.isActive,
      })
      .from(users)
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
      .limit(1);
    return user;
  },

  async findInstitutionContext(
    userId,
    institutionSlug,
  ): Promise<InstitutionAuthContext | undefined> {
    const [membership] = await db
      .select({
        institutionId: institutions.id,
        name: institutions.name,
        slug: institutions.slug,
        timezone: institutions.timezone,
      })
      .from(institutionMemberships)
      .innerJoin(institutions, eq(institutions.id, institutionMemberships.institutionId))
      .where(
        and(
          eq(institutionMemberships.userId, userId),
          eq(institutionMemberships.status, 'active'),
          eq(institutions.status, 'active'),
          sql`lower(${institutions.slug}) = ${institutionSlug.toLowerCase()}`,
        ),
      )
      .limit(1);

    if (!membership) return undefined;

    const roleRows = await db
      .select({ role: membershipRoles.role })
      .from(institutionMemberships)
      .innerJoin(
        membershipRoles,
        and(
          eq(membershipRoles.institutionId, institutionMemberships.institutionId),
          eq(membershipRoles.membershipId, institutionMemberships.id),
        ),
      )
      .where(
        and(
          eq(institutionMemberships.userId, userId),
          eq(institutionMemberships.institutionId, membership.institutionId),
          eq(institutionMemberships.status, 'active'),
        ),
      );
    const roles = [...new Set(roleRows.map((row) => row.role))];
    if (roles.length === 0) return undefined;

    const permissionRows = await db
      .select({ code: schoolPermissions.code })
      .from(schoolRolePermissions)
      .innerJoin(schoolPermissions, eq(schoolPermissions.id, schoolRolePermissions.permissionId))
      .where(
        inArray(
          schoolRolePermissions.role,
          roles as (typeof schoolRolePermissions.$inferSelect.role)[],
        ),
      );

    return {
      id: membership.institutionId,
      name: membership.name,
      slug: membership.slug,
      timezone: membership.timezone,
      roles,
      permissions: [...new Set(permissionRows.map((row) => row.code))],
    };
  },

  async findSession(tokenHash) {
    const [session] = await db
      .select({
        id: sessions.id,
        userId: sessions.userId,
        expiresAt: sessions.expiresAt,
        revokedAt: sessions.revokedAt,
        email: users.email,
        fullName: users.fullName,
        isActive: users.isActive,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
          eq(users.isActive, true),
        ),
      )
      .limit(1);
    return session;
  },

  async findSessionById(sessionId) {
    const [session] = await db
      .select({
        id: sessions.id,
        userId: sessions.userId,
        expiresAt: sessions.expiresAt,
        revokedAt: sessions.revokedAt,
        email: users.email,
        fullName: users.fullName,
        isActive: users.isActive,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.id, sessionId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
          eq(users.isActive, true),
        ),
      )
      .limit(1);
    return session;
  },

  async createSession(userId, institutionId, tokenHash, expiresAt) {
    return db.transaction(async (transaction) => {
      const [session] = await transaction
        .insert(sessions)
        .values({ userId, tokenHash, expiresAt })
        .returning({ id: sessions.id });
      await transaction.insert(sessionRefreshTokens).values({
        sessionId: session.id,
        tokenHash,
        rotatedAt: null,
      });
      await transaction.insert(auditEvents).values({
        institutionId,
        actorUserId: userId,
        action: 'auth.login',
        resourceType: 'session',
        resourceId: session.id,
        metadata: { expiresAt: expiresAt.toISOString() },
      });
      return session.id;
    });
  },

  async rotateRefreshToken(currentTokenHash, nextTokenHash, nextExpiresAt, rotatedAt) {
    return db.transaction(async (transaction) => {
      const [tokenRow] = await transaction
        .select({
          id: sessionRefreshTokens.id,
          sessionId: sessionRefreshTokens.sessionId,
          rotatedAt: sessionRefreshTokens.rotatedAt,
        })
        .from(sessionRefreshTokens)
        .where(eq(sessionRefreshTokens.tokenHash, currentTokenHash))
        .for('update')
        .limit(1);

      if (!tokenRow) {
        return { status: 'invalid' };
      }

      const [sessionRow] = await transaction
        .select({
          id: sessions.id,
          userId: sessions.userId,
          tokenHash: sessions.tokenHash,
          expiresAt: sessions.expiresAt,
          revokedAt: sessions.revokedAt,
        })
        .from(sessions)
        .where(eq(sessions.id, tokenRow.sessionId))
        .for('update')
        .limit(1);

      if (!sessionRow) {
        return { status: 'invalid' };
      }

      if (tokenRow.rotatedAt !== null || sessionRow.tokenHash !== currentTokenHash) {
        await transaction
          .update(sessions)
          .set({ revokedAt: rotatedAt })
          .where(and(eq(sessions.id, sessionRow.id), isNull(sessions.revokedAt)));
        return { status: 'reused', sessionId: sessionRow.id };
      }

      const [userRow] = await transaction
        .select({
          email: users.email,
          fullName: users.fullName,
          isActive: users.isActive,
        })
        .from(users)
        .where(eq(users.id, sessionRow.userId))
        .limit(1);

      if (
        !userRow ||
        !userRow.isActive ||
        sessionRow.revokedAt !== null ||
        sessionRow.expiresAt <= new Date()
      ) {
        return { status: 'invalid' };
      }

      await transaction
        .update(sessionRefreshTokens)
        .set({ rotatedAt })
        .where(eq(sessionRefreshTokens.id, tokenRow.id));

      await transaction.insert(sessionRefreshTokens).values({
        sessionId: sessionRow.id,
        tokenHash: nextTokenHash,
        rotatedAt: null,
      });

      await transaction
        .update(sessions)
        .set({
          previousTokenHash: sessionRow.tokenHash,
          tokenHash: nextTokenHash,
          rotatedAt,
          expiresAt: nextExpiresAt,
        })
        .where(eq(sessions.id, sessionRow.id));

      return {
        status: 'rotated',
        sessionId: sessionRow.id,
        userId: sessionRow.userId,
        email: userRow.email,
        fullName: userRow.fullName,
      };
    });
  },

  async upgradePasswordHashIfUnchanged(userId, expectedCurrentHash, nextBcryptHash) {
    const updated = await db
      .update(users)
      .set({ passwordHash: nextBcryptHash, updatedAt: new Date() })
      .where(and(eq(users.id, userId), eq(users.passwordHash, expectedCurrentHash)))
      .returning({ id: users.id });
    return updated.length > 0;
  },

  async revokeSessionFamily(sessionId, revokedAt) {
    await db
      .update(sessions)
      .set({ revokedAt })
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
  },

  async revokeSession(sessionId, revokedAt) {
    await db
      .update(sessions)
      .set({ revokedAt })
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
  },

  async findPasswordChangeAccount(userId) {
    const [user] = await db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
        isActive: users.isActive,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user) return undefined;

    const schoolRoles = await db
      .select({ role: membershipRoles.role })
      .from(membershipRoles)
      .innerJoin(
        institutionMemberships,
        and(
          eq(institutionMemberships.id, membershipRoles.membershipId),
          eq(institutionMemberships.institutionId, membershipRoles.institutionId),
        ),
      )
      .where(
        and(eq(institutionMemberships.userId, userId), eq(institutionMemberships.status, 'active')),
      );
    const platformRoles = await db
      .select({ role: platformRoleAssignments.role })
      .from(platformRoleAssignments)
      .where(eq(platformRoleAssignments.userId, userId));

    const eligibleSchoolRoles = new Set([
      'school_owner',
      'principal',
      'school_administrator',
      'accountant',
      'teacher',
    ]);
    return {
      ...user,
      eligible:
        schoolRoles.some((row) => eligibleSchoolRoles.has(row.role)) || platformRoles.length > 0,
    };
  },

  async changeOwnPassword(userId, expectedCurrentHash, nextPasswordHash, changedAt) {
    return db.transaction(async (transaction) => {
      const [user] = await transaction
        .select({ id: users.id, passwordHash: users.passwordHash, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, userId))
        .for('update')
        .limit(1);
      if (!user || !user.isActive || user.passwordHash !== expectedCurrentHash) return false;

      await transaction
        .update(users)
        .set({ passwordHash: nextPasswordHash, updatedAt: changedAt })
        .where(eq(users.id, userId));
      await transaction
        .update(sessions)
        .set({ revokedAt: changedAt })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

      const memberships = await transaction
        .select({ institutionId: institutionMemberships.institutionId })
        .from(institutionMemberships)
        .where(
          and(
            eq(institutionMemberships.userId, userId),
            eq(institutionMemberships.status, 'active'),
          ),
        );
      if (memberships.length > 0) {
        await transaction.insert(auditEvents).values(
          memberships.map(({ institutionId }) => ({
            institutionId,
            actorUserId: userId,
            action: 'auth.password_changed',
            resourceType: 'user',
            resourceId: userId,
            metadata: { sessionRevocation: 'all_active_sessions' },
          })),
        );
      }

      const platformRoles = await transaction
        .select({ id: platformRoleAssignments.id })
        .from(platformRoleAssignments)
        .where(eq(platformRoleAssignments.userId, userId));
      if (platformRoles.length > 0) {
        await transaction.insert(platformAuditEvents).values({
          actorUserId: userId,
          action: 'auth.password_changed',
          targetType: 'user',
          targetId: userId,
          metadata: { sessionRevocation: 'all_active_sessions' },
        });
      }
      return true;
    });
  },

  async createInvitation(input) {
    const invitedEmail = input.invitedEmail.trim().toLowerCase();
    const createdAt = new Date();
    return db.transaction(async (transaction) => {
      const revokedInvitations = await transaction
        .update(institutionInvitations)
        .set({ revokedAt: createdAt })
        .where(
          and(
            eq(institutionInvitations.institutionId, input.institutionId),
            eq(institutionInvitations.invitedEmail, invitedEmail),
            eq(institutionInvitations.intendedRole, input.intendedRole),
            isNull(institutionInvitations.acceptedAt),
            isNull(institutionInvitations.revokedAt),
          ),
        )
        .returning({ id: institutionInvitations.id });
      if (revokedInvitations.length > 0) {
        await transaction.insert(auditEvents).values(
          revokedInvitations.map(({ id }) => ({
            institutionId: input.institutionId,
            actorUserId: input.createdByUserId,
            action: 'auth.invitation.revoked',
            resourceType: 'institution_invitation',
            resourceId: id,
            metadata: { reason: 'reissued' },
          })),
        );
      }
      const [invitation] = await transaction
        .insert(institutionInvitations)
        .values({
          institutionId: input.institutionId,
          invitedEmail,
          intendedRole: input.intendedRole,
          tokenHash: input.tokenHash,
          expiresAt: new Date(createdAt.getTime() + INVITATION_TTL_MS),
          createdByUserId: input.createdByUserId,
        })
        .returning({ id: institutionInvitations.id });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.createdByUserId,
        action: 'auth.invitation.created',
        resourceType: 'institution_invitation',
        resourceId: invitation.id,
        metadata: {
          invitedEmail,
          intendedRole: input.intendedRole,
          expiresAt: new Date(createdAt.getTime() + INVITATION_TTL_MS).toISOString(),
        },
      });
      return invitation.id;
    });
  },

  async revokeInvitation(institutionId, invitationId, actorUserId, revokedAt) {
    return db.transaction(async (transaction) => {
      const [invitation] = await transaction
        .update(institutionInvitations)
        .set({ revokedAt })
        .where(
          and(
            eq(institutionInvitations.id, invitationId),
            eq(institutionInvitations.institutionId, institutionId),
            isNull(institutionInvitations.acceptedAt),
            isNull(institutionInvitations.revokedAt),
          ),
        )
        .returning({ id: institutionInvitations.id });
      if (!invitation) return false;
      await transaction.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: 'auth.invitation.revoked',
        resourceType: 'institution_invitation',
        resourceId: invitation.id,
        metadata: { reason: 'revoked_by_authorized_actor' },
      });
      return true;
    });
  },

  async acceptInvitation(tokenHash, acceptedAt, authenticatedUserId, newAccount) {
    return db.transaction(async (transaction) => {
      const [invitation] = await transaction
        .select({
          id: institutionInvitations.id,
          institutionId: institutionInvitations.institutionId,
          invitedEmail: institutionInvitations.invitedEmail,
          intendedRole: institutionInvitations.intendedRole,
          expiresAt: institutionInvitations.expiresAt,
          acceptedAt: institutionInvitations.acceptedAt,
          revokedAt: institutionInvitations.revokedAt,
        })
        .from(institutionInvitations)
        .where(eq(institutionInvitations.tokenHash, tokenHash))
        .for('update')
        .limit(1);

      if (!invitation) return { status: 'invalid' as const };
      if (invitation.revokedAt) return { status: 'revoked' as const };
      if (invitation.acceptedAt) return { status: 'already_used' as const };
      if (invitation.expiresAt <= acceptedAt) return { status: 'expired' as const };

      const [existingUser] = await transaction
        .select({
          id: users.id,
          isActive: users.isActive,
        })
        .from(users)
        .where(sql`lower(${users.email}) = ${invitation.invitedEmail.toLowerCase()}`)
        .limit(1);

      let userId: string;
      let accountCreated = false;
      if (existingUser) {
        if (!authenticatedUserId) return { status: 'authentication_required' as const };
        if (existingUser.id !== authenticatedUserId) {
          return { status: 'recipient_mismatch' as const };
        }
        if (!existingUser.isActive) return { status: 'account_inactive' as const };
        userId = existingUser.id;
        await transaction
          .update(users)
          .set({ emailVerifiedAt: acceptedAt, updatedAt: acceptedAt })
          .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
      } else {
        if (authenticatedUserId) return { status: 'recipient_mismatch' as const };
        if (!newAccount) return { status: 'account_setup_required' as const };
        const [createdUser] = await transaction
          .insert(users)
          .values({
            email: invitation.invitedEmail,
            fullName: newAccount.fullName.trim(),
            passwordHash: newAccount.passwordHash,
            emailVerifiedAt: acceptedAt,
            isActive: true,
          })
          .onConflictDoNothing()
          .returning({ id: users.id });
        if (!createdUser) return { status: 'authentication_required' as const };
        userId = createdUser.id;
        accountCreated = true;
      }

      await transaction
        .update(institutionInvitations)
        .set({ acceptedAt, acceptedByUserId: userId })
        .where(
          and(
            eq(institutionInvitations.id, invitation.id),
            isNull(institutionInvitations.acceptedAt),
            isNull(institutionInvitations.revokedAt),
          ),
        );
      await transaction.insert(auditEvents).values({
        institutionId: invitation.institutionId,
        actorUserId: userId,
        action: 'auth.invitation.accepted',
        resourceType: 'institution_invitation',
        resourceId: invitation.id,
        metadata: { intendedRole: invitation.intendedRole, accountCreated },
      });

      return {
        status: 'accepted' as const,
        invitationId: invitation.id,
        institutionId: invitation.institutionId,
        userId,
        intendedRole: invitation.intendedRole,
        accountCreated,
      };
    });
  },

  async createPasswordResetToken(userId, tokenHash, expiresAt) {
    await db.transaction(async (transaction) => {
      await transaction
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));
      await transaction.insert(passwordResetTokens).values({ userId, tokenHash, expiresAt });
    });
  },

  async findPasswordResetToken(tokenHash) {
    const [token] = await db
      .select({ id: passwordResetTokens.id, userId: passwordResetTokens.userId })
      .from(passwordResetTokens)
      .innerJoin(users, eq(users.id, passwordResetTokens.userId))
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, new Date()),
          eq(users.isActive, true),
        ),
      )
      .limit(1);
    return token;
  },

  async completePasswordReset(tokenId, userId, passwordHash, usedAt) {
    return db.transaction(async (transaction) => {
      const [token] = await transaction
        .select({ id: passwordResetTokens.id })
        .from(passwordResetTokens)
        .where(
          and(
            eq(passwordResetTokens.id, tokenId),
            eq(passwordResetTokens.userId, userId),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, usedAt),
          ),
        )
        .for('update')
        .limit(1);
      if (!token) return false;

      await transaction
        .update(passwordResetTokens)
        .set({ usedAt })
        .where(eq(passwordResetTokens.id, tokenId));
      await transaction
        .update(users)
        .set({ passwordHash, updatedAt: usedAt })
        .where(eq(users.id, userId));
      await transaction
        .update(sessions)
        .set({ revokedAt: usedAt })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

      const memberships = await transaction
        .select({ institutionId: institutionMemberships.institutionId })
        .from(institutionMemberships)
        .where(
          and(
            eq(institutionMemberships.userId, userId),
            eq(institutionMemberships.status, 'active'),
          ),
        );
      if (memberships.length > 0) {
        await transaction.insert(auditEvents).values(
          memberships.map(({ institutionId }) => ({
            institutionId,
            actorUserId: userId,
            action: 'auth.password_reset',
            resourceType: 'user',
            resourceId: userId,
            metadata: { sessionRevocation: 'all_active_sessions' },
          })),
        );
      }
      return true;
    });
  },
};
