import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { sendError, sendSuccess } from '../../http/responses.js';
import { authRepository } from '../auth/repository.js';
import type { AuthRepository } from '../auth/types.js';
import { createRequireSession, type AuthenticatedRequest } from '../auth/middleware.js';
import {
  createInMemoryAccountLockoutStore,
  createLoginRateLimiter,
  createPostgresAccountLockoutStore,
  type AccountLockoutStore,
} from '../auth/rate-limit.js';
import {
  buildTotpOtpauthUri,
  decryptWithKeyRing,
  encryptWithKeyRing,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  verifyTotpCode,
} from './crypto.js';
import { platformRepository } from './repository.js';
import type { PlatformRepository } from './types.js';

const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MFA_IP_WINDOW_MS = 15 * 60 * 1000;
const MFA_IP_MAX = 10;

const verifyTotpSchema = z
  .object({
    factorId: z.string().uuid(),
    code: z.string().regex(/^\d{6}$/),
  })
  .strict();

const createChallengeSchema = z
  .object({
    action: z.string().trim().min(2).max(80),
    institutionId: z.string().uuid().optional(),
    code: z.string().regex(/^\d{6}$/),
  })
  .strict();

const regenerateBackupCodesSchema = z
  .object({
    code: z.string().regex(/^\d{6}$/),
  })
  .strict();

const reconcileOutboxSchema = z
  .object({
    challengeId: z.string().uuid(),
    outcome: z.enum(['provider_accepted', 'failed_terminal']),
    providerMessageId: z.string().trim().min(1).max(128).optional(),
    reason: z.string().trim().min(5).max(500),
  })
  .strict();

export function createProgressiveMfaAccountGuard(
  store: AccountLockoutStore,
  now: () => number = Date.now,
) {
  return {
    async check(
      userId: string,
    ): Promise<{ blocked: false } | { blocked: true; retryAfterSec: number }> {
      const timestamp = now();
      const existing = await store.get(`mfa-acct:${userId}`);
      if (existing?.lockedUntil && existing.lockedUntil > timestamp) {
        return {
          blocked: true,
          retryAfterSec: Math.max(1, Math.ceil((existing.lockedUntil - timestamp) / 1000)),
        };
      }
      return { blocked: false };
    },
    async recordFailure(userId: string): Promise<void> {
      const timestamp = now();
      const existing = await store.get(`mfa-acct:${userId}`);
      const nextCount = (existing?.failedCount ?? 0) + 1;
      // Progressive cooldown: 5 failures in 15m -> 5m cooldown; 10+ -> 1h cooldown
      const cooldownMs = nextCount >= 10 ? 60 * 60 * 1000 : 5 * 60 * 1000;
      const threshold = nextCount >= 10 ? 10 : 5;
      const windowMs = nextCount >= 10 ? 30 * 60 * 1000 : 15 * 60 * 1000;
      await store.recordFailure(`mfa-acct:${userId}`, timestamp, windowMs, threshold, cooldownMs);
    },
    async reset(userId: string): Promise<void> {
      await store.reset(`mfa-acct:${userId}`);
    },
  };
}

export function createRequirePlatformAccount(repository: PlatformRepository) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      const auth = (request as AuthenticatedRequest).auth;
      if (!auth) {
        sendError(response, 401, 'AUTHENTICATION_REQUIRED', 'Sign in to continue.');
        return;
      }
      const isOwner = await repository.hasPlatformRole(auth.user.id, 'platform_owner');
      if (!isOwner) {
        sendError(
          response,
          403,
          'PLATFORM_OWNER_REQUIRED',
          'A Platform Owner account is required.',
        );
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createRequirePlatformMfa(repository: PlatformRepository) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      const auth = (request as AuthenticatedRequest).auth;
      if (!auth) {
        sendError(response, 401, 'AUTHENTICATION_REQUIRED', 'Sign in to continue.');
        return;
      }
      const activeFactor = await repository.findTotpFactorByStatus(auth.user.id, 'active');
      if (!activeFactor) {
        sendError(
          response,
          403,
          'TOTP_NOT_ENROLLED',
          'Enroll an authenticator-app TOTP factor before using platform privileges.',
        );
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createRequirePlatformPermission(
  repository: PlatformRepository,
  permissionCode: string,
) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      const auth = (request as AuthenticatedRequest).auth;
      if (!auth) {
        sendError(response, 401, 'AUTHENTICATION_REQUIRED', 'Sign in to continue.');
        return;
      }
      if (!repository.hasPlatformPermission) {
        sendError(
          response,
          503,
          'PLATFORM_AUTHORIZATION_UNAVAILABLE',
          'Platform permission checks are unavailable.',
        );
        return;
      }
      const allowed = await repository.hasPlatformPermission(auth.user.id, permissionCode);
      if (!allowed) {
        sendError(
          response,
          403,
          'PLATFORM_PERMISSION_DENIED',
          'You do not have permission to perform this platform action.',
        );
        return;
      }
      const activeFactor = await repository.findTotpFactorByStatus(auth.user.id, 'active');
      if (!activeFactor) {
        sendError(
          response,
          403,
          'TOTP_NOT_ENROLLED',
          'Enroll an authenticator-app TOTP factor before using platform privileges.',
        );
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createRequirePlatformOwner(repository: PlatformRepository) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      const auth = (request as AuthenticatedRequest).auth;
      if (!auth) {
        sendError(response, 401, 'AUTHENTICATION_REQUIRED', 'Sign in to continue.');
        return;
      }
      const isOwner = await repository.hasPlatformRole(auth.user.id, 'platform_owner');
      if (!isOwner) {
        sendError(
          response,
          403,
          'PLATFORM_OWNER_REQUIRED',
          'Only the Platform Owner may perform this action.',
        );
        return;
      }
      const activeFactor = await repository.findTotpFactorByStatus(auth.user.id, 'active');
      if (!activeFactor) {
        sendError(
          response,
          403,
          'TOTP_NOT_ENROLLED',
          'Enroll an authenticator-app TOTP factor before using platform privileges.',
        );
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createRequireFreshMfaChallenge(
  repository: PlatformRepository,
  action: string,
  getInstitutionId?: (request: Request) => string | null,
) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      const auth = (request as AuthenticatedRequest).auth;
      if (!auth) {
        sendError(response, 401, 'AUTHENTICATION_REQUIRED', 'Sign in to continue.');
        return;
      }
      const challengeId =
        typeof request.body?.challengeId === 'string' ? request.body.challengeId : '';
      if (!z.string().uuid().safeParse(challengeId).success) {
        sendError(
          response,
          403,
          'FRESH_MFA_REQUIRED',
          'A fresh authenticator-app TOTP challenge is required for this action.',
        );
        return;
      }
      const institutionId = getInstitutionId ? getInstitutionId(request) : null;
      const consumed = await repository.consumeMfaChallenge({
        challengeId,
        userId: auth.user.id,
        action,
        institutionId,
        now: new Date(),
      });
      if (!consumed) {
        sendError(
          response,
          403,
          'MFA_CHALLENGE_INVALID',
          'This MFA challenge is invalid, expired, mismatched, or already used.',
        );
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createPlatformRouter(
  repository: PlatformRepository = platformRepository,
  authRepo: AuthRepository = authRepository,
  options: { rateLimitStore?: AccountLockoutStore } = {},
): Router {
  const router = Router();
  const isProduction = env.NODE_ENV === 'production';
  const trustedClientIpHeader =
    isProduction && process.env.TRUSTED_PROXY_PROVIDER === 'cloudflare'
      ? 'cf-connecting-ip'
      : undefined;
  const store =
    options.rateLimitStore ??
    (repository === platformRepository
      ? createPostgresAccountLockoutStore()
      : createInMemoryAccountLockoutStore());

  const mfaIpLimiter = createLoginRateLimiter({
    windowMs: MFA_IP_WINDOW_MS,
    maxPerIp: MFA_IP_MAX,
    scope: 'platform:mfa',
    trustedClientIpHeader,
    store,
  });
  const mfaAccountGuard = createProgressiveMfaAccountGuard(store);

  // Platform privileges must always use a real authenticated account; the school
  // development-preview identity must never satisfy platform authorization.
  const requireSession = createRequireSession(authRepo, { allowDevelopmentPreview: false });
  const requirePlatformOwner = createRequirePlatformOwner(repository);
  const requirePlatformAccount = createRequirePlatformAccount(repository);
  const requirePlatformMfa = createRequirePlatformMfa(repository);

  router.get(
    '/overview',
    requireSession,
    createRequirePlatformPermission(repository, 'platform.maintenance.read'),
    async (_request, response, next) => {
      try {
        if (!repository.getPlatformOverview) {
          sendError(
            response,
            503,
            'PLATFORM_OVERVIEW_UNAVAILABLE',
            'Platform overview is unavailable.',
          );
          return;
        }
        sendSuccess(response, await repository.getPlatformOverview());
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/mfa/totp/status',
    requireSession,
    requirePlatformAccount,
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const [active, pending] = await Promise.all([
          repository.findTotpFactorByStatus(auth.user.id, 'active'),
          repository.findTotpFactorByStatus(auth.user.id, 'pending'),
        ]);
        sendSuccess(response, { enrolled: Boolean(active), enrollmentPending: Boolean(pending) });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/mfa/totp/enroll',
    requireSession,
    requirePlatformAccount,
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const secret = generateTotpSecret();
        const factorId = randomUUID();
        const encrypted = encryptWithKeyRing(
          secret,
          `totp:${auth.user.id}`,
          'TOTP_ENCRYPTION_KEYS_JSON',
        );
        const created = await repository.createPendingTotpFactor(
          auth.user.id,
          encrypted,
          new Date(),
        );
        void factorId;
        sendSuccess(response, {
          factorId: created.id,
          secret,
          otpauthUri: buildTotpOtpauthUri(auth.user.email, secret),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/mfa/totp/verify',
    requireSession,
    requirePlatformAccount,
    mfaIpLimiter.middleware,
    async (request, response, next) => {
      try {
        const parsed = verifyTotpSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(
            response,
            400,
            'VALIDATION_ERROR',
            'Provide a valid factorId and 6-digit code.',
          );
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        const guard = await mfaAccountGuard.check(auth.user.id);
        if (guard.blocked) {
          response.setHeader('Retry-After', String(guard.retryAfterSec));
          sendError(response, 429, 'MFA_RATE_LIMITED', 'Too many MFA attempts. Try again later.');
          return;
        }

        const pending = await repository.findTotpFactorByStatus(auth.user.id, 'pending');
        if (!pending || pending.id !== parsed.data.factorId) {
          await mfaAccountGuard.recordFailure(auth.user.id);
          sendError(response, 404, 'TOTP_PENDING_NOT_FOUND', 'Pending TOTP enrollment not found.');
          return;
        }

        const secret = decryptWithKeyRing(
          {
            keyVersion: pending.keyVersion,
            ciphertext: pending.encryptedSecret,
            iv: pending.iv,
            authTag: pending.authTag,
          },
          `totp:${auth.user.id}`,
          'TOTP_ENCRYPTION_KEYS_JSON',
        );
        const verified = verifyTotpCode(secret, parsed.data.code);
        if (!verified.valid) {
          await mfaAccountGuard.recordFailure(auth.user.id);
          sendError(response, 401, 'MFA_CODE_INVALID', 'Invalid TOTP verification code.');
          return;
        }

        const backupCodes = generateBackupCodes();
        const activated = await repository.activatePendingTotpFactor({
          userId: auth.user.id,
          factorId: pending.id,
          matchedStep: verified.matchedStep,
          batchId: randomUUID(),
          backupCodeHashes: backupCodes.map(hashBackupCode),
          now: new Date(),
        });
        if (!activated) {
          sendError(
            response,
            409,
            'MFA_FACTOR_ALREADY_ACTIVE',
            'This TOTP factor was already activated or superseded.',
          );
          return;
        }

        await mfaAccountGuard.reset(auth.user.id);
        sendSuccess(response, { enrolled: true, factorId: pending.id, backupCodes });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/mfa/challenges',
    requireSession,
    requirePlatformAccount,
    mfaIpLimiter.middleware,
    async (request, response, next) => {
      try {
        const parsed = createChallengeSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Provide action and a valid 6-digit code.');
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        const guard = await mfaAccountGuard.check(auth.user.id);
        if (guard.blocked) {
          response.setHeader('Retry-After', String(guard.retryAfterSec));
          sendError(response, 429, 'MFA_RATE_LIMITED', 'Too many MFA attempts. Try again later.');
          return;
        }

        const active = await repository.findTotpFactorByStatus(auth.user.id, 'active');
        if (!active) {
          sendError(
            response,
            403,
            'TOTP_NOT_ENROLLED',
            'Enroll an authenticator-app TOTP factor before performing privileged actions.',
          );
          return;
        }

        const secret = decryptWithKeyRing(
          {
            keyVersion: active.keyVersion,
            ciphertext: active.encryptedSecret,
            iv: active.iv,
            authTag: active.authTag,
          },
          `totp:${auth.user.id}`,
          'TOTP_ENCRYPTION_KEYS_JSON',
        );
        const verified = verifyTotpCode(secret, parsed.data.code);
        if (!verified.valid) {
          await mfaAccountGuard.recordFailure(auth.user.id);
          sendError(response, 401, 'MFA_CODE_INVALID', 'Invalid TOTP verification code.');
          return;
        }

        const now = new Date();
        const challenge = await repository.createActionMfaChallenge({
          userId: auth.user.id,
          factorId: active.id,
          matchedStep: verified.matchedStep,
          action: parsed.data.action,
          institutionId: parsed.data.institutionId ?? null,
          expiresAt: new Date(now.getTime() + MFA_CHALLENGE_TTL_MS),
          now,
        });
        if (!challenge) {
          await mfaAccountGuard.recordFailure(auth.user.id);
          sendError(
            response,
            409,
            'MFA_CODE_REPLAYED',
            'Wait for the next 30-second TOTP window before verifying again.',
          );
          return;
        }

        await mfaAccountGuard.reset(auth.user.id);
        sendSuccess(response, { challengeId: challenge.challengeId });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/mfa/backup-codes/regenerate',
    requireSession,
    requirePlatformAccount,
    mfaIpLimiter.middleware,
    async (request, response, next) => {
      try {
        const parsed = regenerateBackupCodesSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Provide your current 6-digit TOTP code.');
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        const guard = await mfaAccountGuard.check(auth.user.id);
        if (guard.blocked) {
          response.setHeader('Retry-After', String(guard.retryAfterSec));
          sendError(response, 429, 'MFA_RATE_LIMITED', 'Too many MFA attempts. Try again later.');
          return;
        }

        const active = await repository.findTotpFactorByStatus(auth.user.id, 'active');
        if (!active) {
          sendError(response, 403, 'TOTP_NOT_ENROLLED', 'Enroll TOTP before regenerating codes.');
          return;
        }
        const secret = decryptWithKeyRing(
          {
            keyVersion: active.keyVersion,
            ciphertext: active.encryptedSecret,
            iv: active.iv,
            authTag: active.authTag,
          },
          `totp:${auth.user.id}`,
          'TOTP_ENCRYPTION_KEYS_JSON',
        );
        const verified = verifyTotpCode(secret, parsed.data.code);
        if (!verified.valid) {
          await mfaAccountGuard.recordFailure(auth.user.id);
          sendError(response, 401, 'MFA_CODE_INVALID', 'Invalid TOTP verification code.');
          return;
        }

        const recipientEmail = await repository.findUserEmail(auth.user.id);
        if (!recipientEmail) {
          sendError(response, 403, 'ACCOUNT_INACTIVE', 'Account is inactive.');
          return;
        }

        const backupCodes = generateBackupCodes();
        const batchId = randomUUID();
        const result = await repository.regenerateBackupCodes({
          userId: auth.user.id,
          factorId: active.id,
          matchedStep: verified.matchedStep,
          batchId,
          backupCodeHashes: backupCodes.map(hashBackupCode),
          recipientEmail,
          providerIdempotencyKey: `schoovanta-sec-alert-${batchId}`,
          now: new Date(),
        });
        if (!result.ok) {
          sendError(
            response,
            409,
            'MFA_CODE_REPLAYED',
            'Wait for the next 30-second TOTP window before regenerating backup codes.',
          );
          return;
        }

        await mfaAccountGuard.reset(auth.user.id);
        sendSuccess(response, {
          regenerated: true,
          backupCodes,
          notificationId: result.notificationId,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/notifications',
    requireSession,
    requirePlatformAccount,
    requirePlatformMfa,
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const notifications = await repository.listSecurityNotifications(auth.user.id);
        sendSuccess(response, { notifications });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/notifications/:notificationId/retry',
    requireSession,
    requirePlatformOwner,
    createRequireFreshMfaChallenge(repository, 'platform.notification.manual_retry'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const notificationId = String(request.params.notificationId ?? '');
        if (!z.string().uuid().safeParse(notificationId).success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Invalid notificationId.');
          return;
        }
        const status = await repository.requestManualNotificationRetry({
          notificationId,
          userId: auth.user.id,
          now: new Date(),
        });
        if (status === 'not_found') {
          sendError(response, 404, 'NOTIFICATION_NOT_FOUND', 'Security notification not found.');
          return;
        }
        if (status === 'delivery_unknown') {
          sendError(
            response,
            409,
            'OUTBOX_DELIVERY_UNKNOWN_REQUIRES_RECONCILIATION',
            'Provider outcome is uncertain; reconcile with Resend before retrying.',
          );
          return;
        }
        if (status === 'not_terminal') {
          sendError(
            response,
            409,
            'NOTIFICATION_NOT_TERMINAL',
            'Only permanently failed notifications can be manually retried.',
          );
          return;
        }
        if (status === 'cap_reached') {
          sendError(
            response,
            409,
            'MANUAL_RETRY_CAP_REACHED',
            'Maximum of 3 manual retries reached for this security notification.',
          );
          return;
        }
        sendSuccess(response, { scheduled: true });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/outbox/:kind/:outboxId/reconcile',
    requireSession,
    requirePlatformOwner,
    createRequireFreshMfaChallenge(repository, 'platform.outbox.reconcile'),
    async (request, response, next) => {
      try {
        const kind = request.params.kind;
        const outboxId = String(request.params.outboxId ?? '');
        if (
          (kind !== 'email' && kind !== 'security') ||
          !z.string().uuid().safeParse(outboxId).success
        ) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Invalid outbox kind or ID.');
          return;
        }
        const parsed = reconcileOutboxSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(
            response,
            400,
            'VALIDATION_ERROR',
            'Provide outcome and reconciliation reason.',
          );
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        const ok = await repository.reconcileOutboxDeliveryUnknown({
          kind,
          outboxId,
          actorUserId: auth.user.id,
          outcome: parsed.data.outcome,
          providerMessageId: parsed.data.providerMessageId,
          reason: parsed.data.reason,
          now: new Date(),
        });
        if (!ok) {
          sendError(
            response,
            409,
            'OUTBOX_NOT_IN_DELIVERY_UNKNOWN',
            'Outbox item not found or not in delivery_unknown state.',
          );
          return;
        }
        sendSuccess(response, { reconciled: true, outcome: parsed.data.outcome });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/institutions/:institutionId/suspend',
    requireSession,
    createRequirePlatformPermission(repository, 'platform.school.suspend'),
    async (request, response, next) => {
      try {
        const institutionId = String(request.params.institutionId ?? '');
        const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim() : '';
        const incidentRef =
          typeof request.body?.incidentRef === 'string'
            ? request.body.incidentRef.trim()
            : undefined;
        if (!z.string().uuid().safeParse(institutionId).success || reason.length < 5) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid institutionId and reason.');
          return;
        }
        if (!repository.suspendInstitution) {
          sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Suspension unavailable.');
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        const res = await repository.suspendInstitution({
          actorUserId: auth.user.id,
          institutionId,
          reason,
          incidentRef,
          now: new Date(),
        });
        if (res === 'not_found') {
          sendError(response, 404, 'INSTITUTION_NOT_FOUND', 'Institution not found.');
          return;
        }
        if (res === 'already_archived') {
          sendError(response, 409, 'INSTITUTION_ARCHIVED', 'Archived institutions cannot change.');
          return;
        }
        sendSuccess(response, { suspended: true });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/institutions/:institutionId/restore',
    requireSession,
    requirePlatformOwner,
    createRequireFreshMfaChallenge(
      repository,
      'platform.institution.restore',
      (req) => String(req.params.institutionId ?? '') || null,
    ),
    async (request, response, next) => {
      try {
        const institutionId = String(request.params.institutionId ?? '');
        const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim() : '';
        if (!z.string().uuid().safeParse(institutionId).success || reason.length < 5) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid institutionId and reason.');
          return;
        }
        if (!repository.restoreInstitution) {
          sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Restoration unavailable.');
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        const res = await repository.restoreInstitution({
          actorUserId: auth.user.id,
          institutionId,
          reason,
          now: new Date(),
        });
        if (!res.ok) {
          sendError(
            response,
            res.reason === 'not_found' ? 404 : 409,
            res.reason === 'not_found' ? 'INSTITUTION_NOT_FOUND' : 'INSTITUTION_NOT_SUSPENDED',
            'Unable to restore institution.',
          );
          return;
        }
        sendSuccess(response, { restored: true, status: res.status });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/support-grants/history',
    requireSession,
    createRequirePlatformPermission(repository, 'platform.support.history.read'),
    async (request, response, next) => {
      const parsedPagination = z
        .object({
          page: z.coerce.number().int().min(1).max(1_000_000).default(1),
          pageSize: z.coerce.number().int().min(1).max(100).default(50),
        })
        .safeParse(request.query);
      if (!parsedPagination.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'page must be positive and pageSize must be from 1 to 100.',
        );
        return;
      }
      const { page, pageSize } = parsedPagination.data;
      const offset = (page - 1) * pageSize;
      if (!repository.listSupportAccessHistory) {
        sendError(
          response,
          503,
          'SUPPORT_HISTORY_UNAVAILABLE',
          'Support-access history is unavailable.',
        );
        return;
      }
      try {
        const grants = await repository.listSupportAccessHistory(pageSize, offset);
        sendSuccess(response, { grants, page, pageSize });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/audit',
    requireSession,
    createRequirePlatformPermission(repository, 'platform.audit.read'),
    async (request, response, next) => {
      const parsedPagination = z
        .object({
          page: z.coerce.number().int().min(1).max(1_000_000).default(1),
          pageSize: z.coerce.number().int().min(1).max(100).default(50),
        })
        .safeParse(request.query);
      if (!parsedPagination.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'page must be positive and pageSize must be from 1 to 100.',
        );
        return;
      }
      const { page, pageSize } = parsedPagination.data;
      const offset = (page - 1) * pageSize;
      if (!repository.listPlatformAuditEvents) {
        sendError(
          response,
          503,
          'PLATFORM_AUDIT_UNAVAILABLE',
          'Platform audit history is unavailable.',
        );
        return;
      }
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const includeSensitiveDetails = repository.hasPlatformPermission
          ? await repository.hasPlatformPermission(
              auth.user.id,
              'platform.recovery.inspect_sensitive',
            )
          : false;
        const events = await repository.listPlatformAuditEvents(
          pageSize,
          offset,
          includeSensitiveDetails,
        );
        sendSuccess(response, { events, page, pageSize });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/support-grants',
    requireSession,
    createRequirePlatformPermission(repository, 'platform.support.request'),
    async (request, response, next) => {
      const schema = z
        .object({
          institutionId: z.string().uuid(),
          recipientUserId: z.string().uuid(),
          supportCaseId: z.string().trim().min(3).max(120),
          purpose: z.string().trim().min(5).max(500),
          resources: z
            .array(
              z
                .object({
                  resourceType: z
                    .string()
                    .trim()
                    .min(2)
                    .max(100)
                    .refine((v) => v !== '*', 'Wildcard not allowed'),
                  resourceId: z
                    .string()
                    .trim()
                    .min(1)
                    .max(128)
                    .refine((v) => v !== '*', 'Wildcard not allowed'),
                })
                .strict(),
            )
            .min(1)
            .max(25),
        })
        .strict();
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide valid support grant details.');
        return;
      }
      if (!repository.requestSupportAccessGrant) {
        sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Support grant workflow unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await repository.requestSupportAccessGrant({
          ...parsed.data,
          requestedByUserId: auth.user.id,
        });
        sendSuccess(response, created, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/support-grants/:grantId/approve',
    requireSession,
    requirePlatformOwner,
    createRequireFreshMfaChallenge(repository, 'platform.support_grant.approve', () => null),
    async (request, response, next) => {
      const grantId = String(request.params.grantId ?? '');
      const durationMinutes = Number(request.body?.durationMinutes ?? 60);
      if (
        !z.string().uuid().safeParse(grantId).success ||
        !Number.isInteger(durationMinutes) ||
        durationMinutes < 1 ||
        durationMinutes > 120
      ) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid grantId and durationMinutes (1..120).',
        );
        return;
      }
      if (!repository.approveSupportAccessGrant) {
        sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Support grant approval unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.approveSupportAccessGrant({
          grantId,
          approvedByOwnerUserId: auth.user.id,
          durationMinutes,
          now: new Date(),
        });
        if (!res.ok) {
          sendError(
            response,
            res.reason === 'not_found' ? 404 : 409,
            res.reason.toUpperCase(),
            'Unable to approve support grant.',
          );
          return;
        }
        sendSuccess(response, { approved: true, startsAt: res.startsAt, expiresAt: res.expiresAt });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/support-grants/:grantId/revoke',
    requireSession,
    createRequirePlatformPermission(repository, 'platform.support.revoke'),
    createRequireFreshMfaChallenge(repository, 'platform.support_grant.revoke', () => null),
    async (request, response, next) => {
      const grantId = String(request.params.grantId ?? '');
      const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim() : '';
      if (!z.string().uuid().safeParse(grantId).success || reason.length < 5) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid grantId and reason.');
        return;
      }
      if (!repository.revokeSupportAccessGrant) {
        sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Support grant revocation unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const ok = await repository.revokeSupportAccessGrant({
          grantId,
          revokedByUserId: auth.user.id,
          reason,
          now: new Date(),
        });
        if (!ok) {
          sendError(response, 404, 'SUPPORT_GRANT_NOT_FOUND', 'Support grant not found.');
          return;
        }
        sendSuccess(response, { revoked: true });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/support-grants/:grantId/actions/approve',
    requireSession,
    requirePlatformOwner,
    createRequireFreshMfaChallenge(repository, 'platform.support_action.approve', () => null),
    async (request, response, next) => {
      const grantId = String(request.params.grantId ?? '');
      const schema = z
        .object({
          institutionId: z.string().uuid(),
          resourceType: z.string().trim().min(2).max(100),
          resourceId: z.string().trim().min(1).max(128),
          actionCode: z.string().trim().min(3).max(120),
          requestedByUserId: z.string().uuid(),
          requestReason: z.string().trim().min(5).max(500),
          decisionReason: z.string().trim().min(5).max(500),
          challengeId: z.string().uuid().optional(),
        })
        .strict();
      const parsed = schema.safeParse(request.body);
      if (!z.string().uuid().safeParse(grantId).success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide valid grantId and support action approval details.',
        );
        return;
      }
      if (!repository.approveSupportWriteAction) {
        sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Support action approval unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.approveSupportWriteAction({
          grantId,
          institutionId: parsed.data.institutionId,
          resourceType: parsed.data.resourceType,
          resourceId: parsed.data.resourceId,
          actionCode: parsed.data.actionCode,
          requestedByUserId: parsed.data.requestedByUserId,
          approvedByOwnerUserId: auth.user.id,
          requestReason: parsed.data.requestReason,
          decisionReason: parsed.data.decisionReason,
          now: new Date(),
        });
        if (!res) {
          sendError(
            response,
            409,
            'SUPPORT_ACTION_APPROVAL_INVALID',
            'Support grant is not active, recipient mismatch, or resource is outside grant scope.',
          );
          return;
        }
        sendSuccess(response, res, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/support-grants/:grantId/read-attendance-session',
    requireSession,
    createRequirePlatformPermission(repository, 'platform.support.access'),
    async (request, response, next) => {
      const grantId = String(request.params.grantId ?? '');
      const schema = z
        .object({
          institutionId: z.string().uuid(),
          supportCaseId: z.string().trim().min(3).max(120),
          sessionId: z.string().uuid(),
        })
        .strict();
      const parsed = schema.safeParse(request.body);
      if (!z.string().uuid().safeParse(grantId).success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide valid grantId, institutionId, supportCaseId, and sessionId.',
        );
        return;
      }
      if (!repository.readAttendanceSessionWithSupportContext) {
        sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Support service unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.readAttendanceSessionWithSupportContext({
          grantId,
          actorUserId: auth.user.id,
          institutionId: parsed.data.institutionId,
          supportCaseId: parsed.data.supportCaseId,
          sessionId: parsed.data.sessionId,
          requestId:
            typeof response.locals?.requestId === 'string'
              ? response.locals.requestId
              : randomUUID(),
          now: new Date(),
        });
        if (!res.ok) {
          sendError(
            response,
            res.reason === 'resource_not_found' ? 404 : 403,
            res.reason.toUpperCase(),
            'Support access denied or resource not found.',
          );
          return;
        }
        sendSuccess(response, res.session);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/support-grants/:grantId/update-institution-settings',
    requireSession,
    createRequirePlatformPermission(repository, 'platform.support.access'),
    async (request, response, next) => {
      const grantId = String(request.params.grantId ?? '');
      const schema = z
        .object({
          institutionId: z.string().uuid(),
          supportCaseId: z.string().trim().min(3).max(120),
          excusedEnabled: z.boolean(),
          reason: z.string().trim().min(5).max(500),
        })
        .strict();
      const parsed = schema.safeParse(request.body);
      if (!z.string().uuid().safeParse(grantId).success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide valid grantId, institutionId, supportCaseId, excusedEnabled, and reason.',
        );
        return;
      }
      if (!repository.updateInstitutionSettingsWithSupportContext) {
        sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Support service unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.updateInstitutionSettingsWithSupportContext({
          grantId,
          actorUserId: auth.user.id,
          institutionId: parsed.data.institutionId,
          supportCaseId: parsed.data.supportCaseId,
          excusedEnabled: parsed.data.excusedEnabled,
          reason: parsed.data.reason,
          requestId:
            typeof response.locals?.requestId === 'string'
              ? response.locals.requestId
              : randomUUID(),
          now: new Date(),
        });
        if (!res.ok) {
          sendError(
            response,
            res.reason === 'resource_not_found' ? 404 : 403,
            res.reason.toUpperCase(),
            'Support write action denied or resource not found.',
          );
          return;
        }
        sendSuccess(response, { institutionId: res.institutionId, approvalId: res.approvalId });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/migrations/approve',
    requireSession,
    requirePlatformOwner,
    createRequireFreshMfaChallenge(repository, 'platform.migration.approve', () => null),
    async (request, response, next) => {
      const schema = z
        .object({
          migrationName: z.string().trim().min(3).max(160),
          checksum: z.string().trim().min(8).max(128),
          challengeId: z.string().uuid().optional(),
        })
        .strict();
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide migrationName and checksum.');
        return;
      }
      if (!repository.approveProductionMigration) {
        sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Migration approval unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.approveProductionMigration({
          actorUserId: auth.user.id,
          ...parsed.data,
          now: new Date(),
        });
        sendSuccess(response, res, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/migrations/execute',
    requireSession,
    createRequirePlatformPermission(repository, 'platform.migration.execute_approved'),
    async (request, response, next) => {
      const schema = z
        .object({
          approvalEventId: z.string().uuid(),
          migrationName: z.string().trim().min(3).max(160),
          checksum: z.string().trim().min(8).max(128),
        })
        .strict();
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide approvalEventId, migrationName, and checksum.',
        );
        return;
      }
      if (!repository.executeProductionMigration) {
        sendError(response, 503, 'PLATFORM_UNAVAILABLE', 'Migration execution unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.executeProductionMigration({
          actorUserId: auth.user.id,
          ...parsed.data,
          now: new Date(),
        });
        if (!res.ok) {
          sendError(
            response,
            res.reason === 'self_approval_forbidden' ? 403 : 409,
            res.reason.toUpperCase(),
            'Migration execution denied.',
          );
          return;
        }
        sendSuccess(response, res, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
