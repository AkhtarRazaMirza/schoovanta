import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { sendError, sendSuccess } from '../../http/responses.js';
import { createInvitationToken, hashInvitationToken } from '../auth/invitations.js';
import {
  createRequireInstitution,
  createRequireSession,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth/middleware.js';
import { authRepository } from '../auth/repository.js';
import type { AuthRepository } from '../auth/types.js';
import { encryptWithKeyRing } from '../platform/crypto.js';
import { platformRepository } from '../platform/repository.js';
import {
  createRequireFreshMfaChallenge,
  createRequirePlatformOwner,
  createRequirePlatformPermission,
} from '../platform/router.js';
import type { PlatformRepository } from '../platform/types.js';
import { institutionsRepository } from './repository.js';
import type { InstitutionsRepository } from './types.js';

const createInstitutionSchema = z
  .object({
    name: z.string().trim().min(2).max(180),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i),
    timezone: z.string().trim().min(2).max(64).default('Asia/Kolkata'),
    locale: z.string().trim().min(2).max(20).default('en-IN'),
    currency: z.string().trim().length(3).default('INR'),
    ownerEmails: z.array(z.string().trim().email().max(254)).min(1).max(2),
    challengeId: z.string().uuid(),
    confirmed: z.literal(true),
  })
  .strict();

const recoveryInviteSchema = z
  .object({
    invitedEmail: z.string().trim().email().max(254),
    challengeId: z.string().uuid(),
  })
  .strict();

const membershipTransitionSchema = z
  .object({
    action: z.enum(['suspend', 'reactivate', 'revoke']),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export function createInstitutionsRouter(
  repository: InstitutionsRepository = institutionsRepository,
  authRepo: AuthRepository = authRepository,
): Router {
  const router = Router();
  const requireSession = createRequireSession(authRepo);
  const requireInstitution = createRequireInstitution(authRepo, {
    allowNonActiveStatuses: ['onboarding_pending', 'restricted'],
  });

  router.get('/mine', requireSession, async (request, response, next) => {
    try {
      const auth = (request as AuthenticatedRequest).auth!;
      const workspaces = await repository.listMyWorkspaces(auth.user.id);
      sendSuccess(response, { workspaces });
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/current/onboarding',
    requireSession,
    requireInstitution,
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const status = await repository.getOnboardingStatus(auth.institution!.id, auth.user.id);
        if (!status) {
          sendError(
            response,
            403,
            'ONBOARDING_WORKSPACE_UNAVAILABLE',
            'Onboarding status is unavailable for this institution.',
          );
          return;
        }
        sendSuccess(response, status);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/current/recovery',
    requireSession,
    requireInstitution,
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const status = await repository.getRecoveryStatus(auth.institution!.id, auth.user.id);
        if (!status) {
          sendError(
            response,
            403,
            'RECOVERY_WORKSPACE_UNAVAILABLE',
            'Recovery status is unavailable for this institution.',
          );
          return;
        }
        sendSuccess(response, {
          ...status,
          recoveryInstructions:
            'This institution is in restricted mode because fewer than two active School Owners remain. Contact the Platform Owner to issue a replacement School Owner invitation.',
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/memberships',
    requireSession,
    createRequireInstitution(authRepo),
    requirePermission('membership.read'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const memberships = await repository.listMemberships(auth.institution!.id);
        sendSuccess(response, memberships);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/memberships/:membershipId/status',
    requireSession,
    createRequireInstitution(authRepo),
    async (request, response, next) => {
      try {
        const membershipId = String(request.params.membershipId ?? '');
        if (!z.string().uuid().safeParse(membershipId).success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Invalid membershipId.');
          return;
        }
        const parsed = membershipTransitionSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid action and reason.');
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        const requiredPermission =
          parsed.data.action === 'revoke' ? 'membership.revoke' : 'membership.status.manage';
        if (!auth.institution!.permissions.includes(requiredPermission)) {
          sendError(
            response,
            403,
            'FORBIDDEN',
            'You do not have permission for this membership action.',
          );
          return;
        }
        const result = await repository.updateMembershipStatus({
          actorUserId: auth.user.id,
          institutionId: auth.institution!.id,
          membershipId,
          action: parsed.data.action,
          reason: parsed.data.reason,
          now: new Date(),
        });
        if (!result.ok) {
          sendError(
            response,
            result.reason === 'not_found' ? 404 : 409,
            result.reason === 'not_found'
              ? 'MEMBERSHIP_NOT_FOUND'
              : 'INVALID_MEMBERSHIP_TRANSITION',
            'Unable to update membership status.',
          );
          return;
        }
        sendSuccess(response, result);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export function createPlatformInstitutionsRouter(
  repository: InstitutionsRepository = institutionsRepository,
  platformRepo: PlatformRepository = platformRepository,
  authRepo: AuthRepository = authRepository,
): Router {
  const router = Router();
  const requireSession = createRequireSession(authRepo);
  const requirePlatformOwner = createRequirePlatformOwner(platformRepo);
  const requirePlatformOnboarding = createRequirePlatformPermission(
    platformRepo,
    'platform.institution.onboard',
  );

  router.post(
    '/',
    requireSession,
    requirePlatformOnboarding,
    createRequireFreshMfaChallenge(platformRepo, 'platform.institution.create'),
    async (request, response, next) => {
      try {
        const parsed = createInstitutionSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Invalid institution onboarding details.');
          return;
        }

        const ownerEmails = parsed.data.ownerEmails.map((email) => email.toLowerCase());
        if (new Set(ownerEmails).size !== ownerEmails.length) {
          sendError(
            response,
            400,
            'IDENTICAL_OWNER_EMAILS',
            'Initial School Owner invitations must use distinct email addresses.',
          );
          return;
        }

        const auth = (request as AuthenticatedRequest).auth!;
        const buildInvite = (email: string) => {
          const rawToken = createInvitationToken();
          const tokenHash = hashInvitationToken(rawToken);
          const inviteUrl = new URL('/accept-invitation', env.CLIENT_URL);
          inviteUrl.searchParams.set('token', rawToken);
          const invitationId = randomUUID();
          const outboxId = randomUUID();
          const encryptedOutbox = encryptWithKeyRing(
            JSON.stringify({
              inviteUrl: inviteUrl.toString(),
              institutionName: parsed.data.name,
            }),
            `outbox:${invitationId}`,
            'OUTBOX_ENCRYPTION_KEYS_JSON',
          );
          return {
            id: invitationId,
            email,
            tokenHash,
            encryptedOutbox,
            providerIdempotencyKey: `schoovanta-invite-${outboxId}`,
          };
        };

        const result = await repository.createOnboardingInstitution({
          actorUserId: auth.user.id,
          name: parsed.data.name,
          slug: parsed.data.slug,
          timezone: parsed.data.timezone,
          locale: parsed.data.locale,
          currency: parsed.data.currency,
          invitations: ownerEmails.map(buildInvite),
          now: new Date(),
        });

        if (!result.ok) {
          sendError(response, 409, 'INSTITUTION_SLUG_EXISTS', 'Institution slug already exists.');
          return;
        }

        sendSuccess(
          response,
          {
            institutionId: result.institutionId,
            status: 'onboarding_pending',
            invitationCount: ownerEmails.length,
          },
          201,
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:institutionId/recovery-invitations',
    requireSession,
    requirePlatformOwner,
    createRequireFreshMfaChallenge(
      platformRepo,
      'platform.institution.recovery_invite',
      (req) => String(req.params.institutionId ?? '') || null,
    ),
    async (request, response, next) => {
      try {
        const institutionId = String(request.params.institutionId ?? '');
        if (!z.string().uuid().safeParse(institutionId).success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Invalid institutionId.');
          return;
        }
        const parsed = recoveryInviteSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid invitedEmail.');
          return;
        }

        const auth = (request as AuthenticatedRequest).auth!;
        const rawToken = createInvitationToken();
        const tokenHash = hashInvitationToken(rawToken);
        const inviteUrl = new URL('/accept-invitation', env.CLIENT_URL);
        inviteUrl.searchParams.set('token', rawToken);
        const invitationId = randomUUID();
        const outboxId = randomUUID();
        const encryptedOutbox = encryptWithKeyRing(
          JSON.stringify({
            inviteUrl: inviteUrl.toString(),
            institutionName: 'Schoovanta School',
          }),
          `outbox:${invitationId}`,
          'OUTBOX_ENCRYPTION_KEYS_JSON',
        );

        const result = await repository.createRecoveryOwnerInvitation({
          actorUserId: auth.user.id,
          institutionId,
          invitationId,
          invitedEmail: parsed.data.invitedEmail,
          tokenHash,
          encryptedOutbox,
          providerIdempotencyKey: `schoovanta-recovery-${outboxId}`,
          now: new Date(),
        });
        if (!result.ok) {
          sendError(
            response,
            result.reason === 'not_found' ? 404 : 409,
            'RECOVERY_INVITATION_REJECTED',
            'Unable to issue a recovery School Owner invitation for this institution.',
          );
          return;
        }

        sendSuccess(response, { invitationId: result.invitationId }, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
