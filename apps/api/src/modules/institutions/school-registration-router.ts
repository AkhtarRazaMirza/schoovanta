import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { sendError, sendSuccess } from '../../http/responses.js';
import { createLoginRateLimiter, createPostgresAccountLockoutStore } from '../auth/rate-limit.js';
import { authRepository } from '../auth/repository.js';
import { createRequireSession, type AuthenticatedRequest } from '../auth/middleware.js';
import { createInvitationToken, hashInvitationToken } from '../auth/invitations.js';
import { encryptWithKeyRing } from '../platform/crypto.js';
import { platformRepository } from '../platform/repository.js';
import { createRequireFreshMfaChallenge, createRequirePlatformOwner } from '../platform/router.js';
import { schoolRegistrationRepository } from './school-registration-repository.js';

const publicRequestSchema = z
  .object({
    schoolName: z.string().trim().min(2).max(180),
    ownerName: z.string().trim().min(2).max(160),
    ownerEmail: z.string().trim().email().max(254),
    secondOwnerEmail: z.union([z.string().trim().email().max(254), z.literal('')]).optional(),
    phone: z.string().trim().min(7).max(32),
    location: z.string().trim().min(2).max(240),
    message: z.string().trim().max(1200).optional(),
  })
  .strict()
  .refine(
    (value) =>
      !value.secondOwnerEmail ||
      value.secondOwnerEmail.toLowerCase() !== value.ownerEmail.toLowerCase(),
    {
      message: 'Owner email addresses must be different.',
      path: ['secondOwnerEmail'],
    },
  );

const rejectSchema = z
  .object({
    challengeId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

const reviewSchema = z.object({ challengeId: z.string().uuid() }).strict();
const approveSchema = z
  .object({
    challengeId: z.string().uuid(),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i),
  })
  .strict();

function buildOwnerInvitation(email: string, institutionName: string) {
  const rawToken = createInvitationToken();
  const tokenHash = hashInvitationToken(rawToken);
  const invitationId = randomUUID();
  const outboxId = randomUUID();
  const inviteUrl = new URL('/accept-invitation', env.CLIENT_URL);
  inviteUrl.searchParams.set('token', rawToken);
  const encryptedOutbox = encryptWithKeyRing(
    JSON.stringify({ inviteUrl: inviteUrl.toString(), institutionName }),
    `outbox:${invitationId}`,
    'OUTBOX_ENCRYPTION_KEYS_JSON',
  );
  return {
    id: invitationId,
    email: email.trim().toLowerCase(),
    tokenHash,
    encryptedOutbox,
    providerIdempotencyKey: `schoovanta-school-registration-${outboxId}`,
  };
}

export function createPublicSchoolRegistrationRouter() {
  const router = Router();
  const limiter = createLoginRateLimiter({
    scope: 'public-school-registration',
    windowMs: 60 * 60 * 1000,
    maxPerIp: 5,
    store: createPostgresAccountLockoutStore(),
  });
  router.post('/', limiter.middleware, async (request, response, next) => {
    try {
      const parsed = publicRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Please provide valid school registration details.',
        );
        return;
      }
      const result = await schoolRegistrationRepository.submit({
        ...parsed.data,
        secondOwnerEmail: parsed.data.secondOwnerEmail || undefined,
      });
      sendSuccess(response, { requestId: result.id, status: 'pending' }, 201);
    } catch (error) {
      next(error);
    }
  });
  return router;
}

export function createPlatformSchoolRegistrationRouter() {
  const router = Router();
  const requireSession = createRequireSession(authRepository);
  const requireOwner = createRequirePlatformOwner(platformRepository);

  router.get('/', requireSession, requireOwner, async (request, response, next) => {
    try {
      const status = typeof request.query.status === 'string' ? request.query.status : undefined;
      if (status && !['pending', 'under_review', 'approved', 'rejected'].includes(status)) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid request status filter.');
        return;
      }
      sendSuccess(response, { requests: await schoolRegistrationRepository.list(status) });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/:requestId/review',
    requireSession,
    requireOwner,
    createRequireFreshMfaChallenge(platformRepository, 'platform.school_registration.review'),
    async (request, response, next) => {
      try {
        const requestId = String(request.params.requestId ?? '');
        if (!z.string().uuid().safeParse(requestId).success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Invalid registration request ID.');
          return;
        }
        if (!reviewSchema.safeParse(request.body).success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'A fresh MFA challenge is required.');
          return;
        }
        const actor = (request as AuthenticatedRequest).auth!.user.id;
        const result = await schoolRegistrationRepository.markUnderReview(
          requestId,
          actor,
          new Date(),
        );
        if (result !== 'ok') {
          sendError(
            response,
            result === 'not_found' ? 404 : 409,
            'REQUEST_NOT_REVIEWABLE',
            'This request cannot be moved to review.',
          );
          return;
        }
        sendSuccess(response, { requestId, status: 'under_review' });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:requestId/reject',
    requireSession,
    requireOwner,
    createRequireFreshMfaChallenge(platformRepository, 'platform.school_registration.reject'),
    async (request, response, next) => {
      try {
        const requestId = String(request.params.requestId ?? '');
        if (!z.string().uuid().safeParse(requestId).success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Invalid registration request ID.');
          return;
        }
        const parsed = rejectSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(
            response,
            400,
            'VALIDATION_ERROR',
            'Provide a rejection reason and fresh MFA challenge.',
          );
          return;
        }
        const actor = (request as AuthenticatedRequest).auth!.user.id;
        const result = await schoolRegistrationRepository.reject(
          requestId,
          actor,
          parsed.data.reason,
          new Date(),
        );
        if (result !== 'ok') {
          sendError(
            response,
            result === 'not_found' ? 404 : 409,
            'REQUEST_NOT_REJECTABLE',
            'This request cannot be rejected.',
          );
          return;
        }
        sendSuccess(response, { requestId, status: 'rejected' });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:requestId/approve',
    requireSession,
    requireOwner,
    createRequireFreshMfaChallenge(platformRepository, 'platform.school_registration.approve'),
    async (request, response, next) => {
      try {
        const requestId = String(request.params.requestId ?? '');
        if (!z.string().uuid().safeParse(requestId).success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Invalid registration request ID.');
          return;
        }
        const parsed = approveSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(
            response,
            400,
            'VALIDATION_ERROR',
            'Provide a valid school slug and fresh MFA challenge.',
          );
          return;
        }
        const requests = await schoolRegistrationRepository.list();
        const registration = requests.find((item) => item.id === requestId);
        if (!registration) {
          sendError(
            response,
            404,
            'REQUEST_NOT_FOUND',
            'School registration request was not found.',
          );
          return;
        }
        const ownerEmails = [registration.ownerEmail, registration.secondOwnerEmail].filter(
          (email): email is string => Boolean(email),
        );
        const actor = (request as AuthenticatedRequest).auth!.user.id;
        const result = await schoolRegistrationRepository.approve({
          requestId,
          actorUserId: actor,
          slug: parsed.data.slug,
          invitations: ownerEmails.map((email) =>
            buildOwnerInvitation(email, registration.schoolName),
          ),
          now: new Date(),
        });
        if (!result.ok) {
          const code =
            result.reason === 'slug_exists' ? 'INSTITUTION_SLUG_EXISTS' : 'REQUEST_NOT_APPROVABLE';
          sendError(
            response,
            result.reason === 'not_found' ? 404 : 409,
            code,
            'Unable to approve this school registration request.',
          );
          return;
        }
        sendSuccess(
          response,
          {
            requestId,
            institutionId: result.institutionId,
            status: 'approved',
            invitationCount: result.invitationCount,
          },
          201,
        );
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
