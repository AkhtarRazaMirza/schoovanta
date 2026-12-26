import { Router, type Request } from 'express';
import { z } from 'zod';
import { sendError, sendSuccess } from '../../http/responses.js';
import { env } from '../../config/env.js';
import {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  isLegacyScryptHash,
  verifyPassword,
} from './password.js';
import { authRepository } from './repository.js';
import type { AuthRepository } from './types.js';
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  createRequireSession,
  type AuthenticatedRequest,
} from './middleware.js';
import {
  buildAccountLockoutKey,
  createAccountLockoutManager,
  createInMemoryAccountLockoutStore,
  createLoginRateLimiter,
  AUTH_RATE_LIMITS,
  createPostgresAccountLockoutStore,
  type AccountLockoutStore,
} from './rate-limit.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_MS,
  signAccessToken,
  verifyAccessToken,
} from './jwt.js';
import {
  buildCsrfCookie,
  clearCsrfCookie,
  createCsrfAndOriginMiddleware,
  createCsrfToken,
} from './csrf.js';
import { sendPasswordResetEmail } from './password-reset-email.js';
import { logApplicationEvent } from '../../http/logger.js';
import { hashInvitationToken } from './invitations.js';

const loginSchema = z
  .object({
    email: z.string().trim().email().max(254),
    password: z.string().min(1).max(1024),
    institutionSlug: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i)
      .optional(),
  })
  .strict();

const activeInstitutionSchema = z
  .object({
    institutionId: z.string().uuid(),
  })
  .strict();

const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const LEGACY_COOKIE_NAME = 'schoovanta_session';

const passwordResetRequestSchema = z.object({ email: z.string().trim().email().max(254) }).strict();
const passwordResetConfirmSchema = z
  .object({
    token: z.string().min(40).max(128),
    newPassword: z.string().min(12).max(1024),
  })
  .strict();

const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1).max(1024),
    newPassword: z.string().min(12).max(1024),
  })
  .strict();

const invitationAcceptanceSchema = z
  .object({
    token: z.string().min(40).max(128),
    fullName: z.string().trim().min(1).max(160).optional(),
    newPassword: z.string().min(12).max(1024).optional(),
  })
  .strict();

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=') || undefined;
  }
  return undefined;
}

function clearAuthCookies(isProduction: boolean): string[] {
  const secure = isProduction ? '; Secure' : '';
  return [
    `${LEGACY_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`,
    `${ACCESS_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`,
    `${REFRESH_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`,
    clearCsrfCookie(isProduction),
  ];
}

function buildAuthCookies(
  accessJwt: string,
  refreshToken: string,
  csrfToken: string,
  isProduction: boolean,
): string[] {
  const secure = isProduction ? '; Secure' : '';
  const refreshMaxAge = Math.floor(REFRESH_TOKEN_TTL_MS / 1000);
  return [
    `${ACCESS_COOKIE_NAME}=${accessJwt}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ACCESS_TOKEN_TTL_SECONDS}${secure}`,
    `${REFRESH_COOKIE_NAME}=${refreshToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${refreshMaxAge}${secure}`,
    buildCsrfCookie(csrfToken, isProduction),
  ];
}

type PasswordResetMailer = (email: string, fullName: string, token: string) => Promise<void>;

export function createAuthRouter(
  repository: AuthRepository = authRepository,
  passwordResetMailer: PasswordResetMailer = sendPasswordResetEmail,
  options: { lockoutStore?: AccountLockoutStore; rateLimitStore?: AccountLockoutStore } = {},
): Router {
  const router = Router();
  const isProduction = env.NODE_ENV === 'production';
  // Render's public ingress is behind Cloudflare, which overwrites CF-Connecting-IP.
  // Do not trust the caller-controlled X-Forwarded-For chain for security limits.
  const trustedClientIpHeader = isProduction ? 'cf-connecting-ip' : undefined;
  const rateLimitStore =
    options.rateLimitStore ??
    (repository === authRepository
      ? createPostgresAccountLockoutStore()
      : createInMemoryAccountLockoutStore());
  const loginRateLimit = createLoginRateLimiter({
    ...AUTH_RATE_LIMITS.login,
    scope: 'auth:login',
    trustedClientIpHeader,
    store: rateLimitStore,
  });
  const lockoutStore =
    options.lockoutStore ??
    (repository === authRepository
      ? createPostgresAccountLockoutStore()
      : createInMemoryAccountLockoutStore());
  const accountLockout = createAccountLockoutManager({ store: lockoutStore });
  const passwordResetRateLimit = createLoginRateLimiter({
    ...AUTH_RATE_LIMITS.passwordResetRequest,
    scope: 'auth:password-reset-request',
    trustedClientIpHeader,
    store: rateLimitStore,
  });
  const csrfAndOriginGuard = createCsrfAndOriginMiddleware({ allowedOrigin: env.CLIENT_URL });
  const passwordResetConfirmRateLimit = createLoginRateLimiter({
    ...AUTH_RATE_LIMITS.passwordResetConfirm,
    scope: 'auth:password-reset-confirm',
    trustedClientIpHeader,
    store: rateLimitStore,
  });
  const invitationAcceptanceRateLimit = createLoginRateLimiter({
    ...AUTH_RATE_LIMITS.invitationAcceptance,
    scope: 'auth:invitation-acceptance',
    trustedClientIpHeader,
    store: rateLimitStore,
  });
  const passwordChangeRateLimit = createLoginRateLimiter({
    ...AUTH_RATE_LIMITS.passwordChange,
    scope: 'auth:password-change',
    trustedClientIpHeader,
    store: rateLimitStore,
  });

  router.use((_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/csrf', (request, response) => {
    const existing = readCookie(request, 'schoovanta_csrf');
    const csrfToken = existing ?? createCsrfToken();
    response.setHeader('Set-Cookie', buildCsrfCookie(csrfToken, isProduction));
    sendSuccess(response, { csrfToken });
  });

  router.post(
    '/login',
    csrfAndOriginGuard,
    loginRateLimit.middleware,
    async (request, response, next) => {
      try {
        const parsed = loginSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Invalid login details.');
          return;
        }

        const normalizedEmail = parsed.data.email.toLowerCase();
        const user = await repository.findUserByEmail(normalizedEmail);

        const lockoutKey = buildAccountLockoutKey(
          parsed.data.institutionSlug ?? 'global',
          user?.id,
          {
            type: 'email',
            value: normalizedEmail,
          },
        );
        const lockState = await accountLockout.checkLocked(lockoutKey);
        if (lockState.locked) {
          response.setHeader('Retry-After', String(lockState.retryAfterSeconds));
          sendError(response, 429, 'RATE_LIMITED', 'Too many sign-in attempts. Try again later.');
          return;
        }

        const validPassword = await verifyPassword(
          parsed.data.password,
          user?.passwordHash ?? null,
        );
        if (!user || !user.isActive || !validPassword) {
          const failure = await accountLockout.recordFailure(lockoutKey);
          if (failure.lockedUntil) {
            response.setHeader(
              'Retry-After',
              String(Math.max(1, Math.ceil((failure.lockedUntil - Date.now()) / 1000))),
            );
            sendError(response, 429, 'RATE_LIMITED', 'Too many sign-in attempts. Try again later.');
            return;
          }
          sendError(response, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
          return;
        }

        let institution = null;
        if (parsed.data.institutionSlug) {
          const found = await repository.findInstitutionContext(
            user.id,
            parsed.data.institutionSlug,
          );
          if (!found) {
            sendError(
              response,
              403,
              'INSTITUTION_ACCESS_DENIED',
              'You do not have active access to this school.',
            );
            return;
          }
          institution = found;
        }

        if (
          user.passwordHash &&
          isLegacyScryptHash(user.passwordHash) &&
          repository.upgradePasswordHashIfUnchanged
        ) {
          const nextBcryptHash = await hashPassword(parsed.data.password);
          await repository.upgradePasswordHashIfUnchanged(
            user.id,
            user.passwordHash,
            nextBcryptHash,
          );
        }

        const refreshToken = createSessionToken();
        const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
        const createdSessionId = await repository.createSession(
          user.id,
          institution?.id ?? null,
          hashSessionToken(refreshToken),
          expiresAt,
        );
        const sessionId =
          typeof createdSessionId === 'string' ? createdSessionId : 'session-active';
        const accessJwt = signAccessToken(user.id, sessionId);
        const csrfToken = createCsrfToken();

        const isPlatformOwner = repository.hasPlatformOwnerRole
          ? await repository.hasPlatformOwnerRole(user.id)
          : false;

        await accountLockout.reset(lockoutKey);
        await loginRateLimit.reset(request);

        response.setHeader(
          'Set-Cookie',
          buildAuthCookies(accessJwt, refreshToken, csrfToken, isProduction),
        );
        sendSuccess(response, {
          user: { id: user.id, email: user.email, fullName: user.fullName },
          institution,
          isPlatformOwner,
          expiresAt: expiresAt.toISOString(),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post('/refresh', csrfAndOriginGuard, async (request, response, next) => {
    try {
      const refreshToken = readCookie(request, REFRESH_COOKIE_NAME);
      if (!refreshToken) {
        sendError(response, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
        return;
      }
      if (!repository.rotateRefreshToken) {
        sendError(response, 401, 'SESSION_INVALID', 'Your session is invalid or expired.');
        return;
      }

      const nextRefreshToken = createSessionToken();
      const nextExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
      const rotation = await repository.rotateRefreshToken(
        hashSessionToken(refreshToken),
        hashSessionToken(nextRefreshToken),
        nextExpiresAt,
        new Date(),
      );

      if (rotation.status === 'reused' && rotation.sessionId && repository.revokeSessionFamily) {
        await repository.revokeSessionFamily(rotation.sessionId, new Date());
        response.setHeader('Set-Cookie', clearAuthCookies(isProduction));
        sendError(response, 401, 'SESSION_INVALID', 'Your session is invalid or expired.');
        return;
      }

      if (rotation.status !== 'rotated' || !rotation.sessionId || !rotation.userId) {
        response.setHeader('Set-Cookie', clearAuthCookies(isProduction));
        sendError(response, 401, 'SESSION_INVALID', 'Your session is invalid or expired.');
        return;
      }

      const accessJwt = signAccessToken(rotation.userId, rotation.sessionId);
      const csrfToken = createCsrfToken();
      response.setHeader(
        'Set-Cookie',
        buildAuthCookies(accessJwt, nextRefreshToken, csrfToken, isProduction),
      );
      sendSuccess(response, {
        refreshed: true,
        expiresAt: nextExpiresAt.toISOString(),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/password-reset/request',
    csrfAndOriginGuard,
    passwordResetRateLimit.middleware,
    async (request, response) => {
      const parsed = passwordResetRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Enter a valid email address.');
        return;
      }

      try {
        const user = await repository.findUserByEmail(parsed.data.email);
        if (user?.isActive) {
          const token = createSessionToken();
          await repository.createPasswordResetToken(
            user.id,
            hashSessionToken(token),
            new Date(Date.now() + PASSWORD_RESET_TTL_MS),
          );
          try {
            await passwordResetMailer(user.email, user.fullName, token);
          } catch {
            // Keep the public response identical whether the account exists or delivery fails.
            logApplicationEvent('warn', 'auth.password_reset_email_delivery_failed');
          }
        }
      } catch {
        logApplicationEvent('error', 'auth.password_reset_request_failed');
      }

      sendSuccess(response, {
        message: 'If an active account matches that email, a reset link will be sent.',
      });
    },
  );

  router.post(
    '/password-reset/confirm',
    csrfAndOriginGuard,
    passwordResetConfirmRateLimit.middleware,
    async (request, response) => {
      const parsed = passwordResetConfirmSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid reset token and a password of at least 12 characters.',
        );
        return;
      }

      const token = await repository.findPasswordResetToken(hashSessionToken(parsed.data.token));
      if (!token) {
        sendError(
          response,
          400,
          'RESET_TOKEN_INVALID',
          'This reset link is invalid or has expired.',
        );
        return;
      }

      const passwordHash = await hashPassword(parsed.data.newPassword);
      const completed = await repository.completePasswordReset(
        token.id,
        token.userId,
        passwordHash,
        new Date(),
      );
      if (!completed) {
        sendError(
          response,
          400,
          'RESET_TOKEN_INVALID',
          'This reset link is invalid or has expired.',
        );
        return;
      }

      response.setHeader('Set-Cookie', clearAuthCookies(isProduction));
      sendSuccess(response, { passwordUpdated: true, sessionsRevoked: true });
    },
  );

  router.post(
    '/invitations/accept',
    csrfAndOriginGuard,
    invitationAcceptanceRateLimit.middleware,
    async (request, response, next) => {
      try {
        const parsed = invitationAcceptanceSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(
            response,
            400,
            'VALIDATION_ERROR',
            'Provide a valid invitation token and account details.',
          );
          return;
        }

        let authenticatedUserId: string | undefined;
        const accessJwt = readCookie(request, ACCESS_COOKIE_NAME);
        if (accessJwt) {
          const claims = verifyAccessToken(accessJwt);
          if (!claims || !repository.findSessionById) {
            response.setHeader('Set-Cookie', clearAuthCookies(isProduction));
            sendError(response, 401, 'SESSION_INVALID', 'Sign in again to accept this invitation.');
            return;
          }
          const activeSession = await repository.findSessionById(claims.sid);
          if (
            !activeSession ||
            activeSession.revokedAt !== null ||
            activeSession.expiresAt <= new Date() ||
            activeSession.isActive === false
          ) {
            response.setHeader('Set-Cookie', clearAuthCookies(isProduction));
            sendError(response, 401, 'SESSION_INVALID', 'Sign in again to accept this invitation.');
            return;
          }
          authenticatedUserId = activeSession.userId;
          if (parsed.data.fullName !== undefined || parsed.data.newPassword !== undefined) {
            sendError(
              response,
              400,
              'VALIDATION_ERROR',
              'Existing accounts must accept invitations while signed in; password changes use the password-change endpoint.',
            );
            return;
          }
        }

        const newAccount =
          !authenticatedUserId && parsed.data.fullName && parsed.data.newPassword
            ? {
                fullName: parsed.data.fullName,
                passwordHash: await hashPassword(parsed.data.newPassword),
              }
            : undefined;
        if (!repository.acceptInvitation) {
          sendError(
            response,
            503,
            'INVITATION_ACCEPTANCE_UNAVAILABLE',
            'Invitation acceptance is unavailable.',
          );
          return;
        }
        const result = await repository.acceptInvitation(
          hashInvitationToken(parsed.data.token),
          new Date(),
          authenticatedUserId,
          newAccount,
        );

        if (result.status !== 'accepted') {
          const failures = {
            invalid: [400, 'INVITATION_INVALID', 'This invitation is invalid.'],
            expired: [400, 'INVITATION_EXPIRED', 'This invitation has expired.'],
            revoked: [400, 'INVITATION_REVOKED', 'This invitation has been revoked.'],
            already_used: [
              409,
              'INVITATION_ALREADY_USED',
              'This invitation has already been accepted.',
            ],
            authentication_required: [
              401,
              'AUTHENTICATION_REQUIRED',
              'Sign in with the invited email address to accept this invitation.',
            ],
            recipient_mismatch: [
              403,
              'INVITATION_RECIPIENT_MISMATCH',
              'This invitation belongs to a different email address.',
            ],
            account_inactive: [
              403,
              'ACCOUNT_INACTIVE',
              'This account is inactive. Contact your school administrator.',
            ],
            account_setup_required: [
              400,
              'ACCOUNT_SETUP_REQUIRED',
              'Provide your name and a password to activate your account.',
            ],
            owner_seat_conflict: [
              409,
              'OWNER_SEAT_CONFLICT',
              'A single user cannot occupy both School Owner seats for the same institution.',
            ],
          } as const;
          const [status, code, message] = failures[result.status];
          sendError(response, status, code, message);
          return;
        }

        sendSuccess(response, {
          invitationAccepted: true,
          accountCreated: result.accountCreated,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  const requireSession = createRequireSession(repository);

  router.post(
    '/password/change',
    csrfAndOriginGuard,
    requireSession,
    passwordChangeRateLimit.middleware,
    async (request, response, next) => {
      try {
        const parsed = passwordChangeSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(
            response,
            400,
            'VALIDATION_ERROR',
            'Provide your current password and a new password of at least 12 characters.',
          );
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        if (!repository.findPasswordChangeAccount || !repository.changeOwnPassword) {
          sendError(
            response,
            503,
            'PASSWORD_CHANGE_UNAVAILABLE',
            'Password changes are unavailable.',
          );
          return;
        }
        const account = await repository.findPasswordChangeAccount(auth.user.id);
        if (!account || !account.isActive || !account.eligible || !account.passwordHash) {
          sendError(
            response,
            403,
            'PASSWORD_CHANGE_NOT_ALLOWED',
            'This account is not permitted to change its own password.',
          );
          return;
        }
        const currentPasswordValid = await verifyPassword(
          parsed.data.currentPassword,
          account.passwordHash,
        );
        if (!currentPasswordValid) {
          sendError(
            response,
            401,
            'CURRENT_PASSWORD_INVALID',
            'Your current password is incorrect.',
          );
          return;
        }
        if (await verifyPassword(parsed.data.newPassword, account.passwordHash)) {
          sendError(
            response,
            400,
            'PASSWORD_UNCHANGED',
            'Choose a password different from your current password.',
          );
          return;
        }
        const nextPasswordHash = await hashPassword(parsed.data.newPassword);
        const changed = await repository.changeOwnPassword(
          auth.user.id,
          account.passwordHash,
          nextPasswordHash,
          new Date(),
        );
        if (!changed) {
          sendError(
            response,
            409,
            'PASSWORD_CHANGE_CONFLICT',
            'Your password changed in another request. Sign in again and retry.',
          );
          return;
        }
        response.setHeader('Set-Cookie', clearAuthCookies(isProduction));
        sendSuccess(response, { passwordUpdated: true, sessionsRevoked: true });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/active-institution',
    csrfAndOriginGuard,
    requireSession,
    async (request, response, next) => {
      try {
        const parsed = activeInstitutionSchema.safeParse(request.body);
        if (!parsed.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid institutionId.');
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        if (!repository.setSessionActiveInstitution) {
          sendError(
            response,
            503,
            'WORKSPACE_SELECTION_UNAVAILABLE',
            'Workspace selection is unavailable.',
          );
          return;
        }
        const institution = await repository.setSessionActiveInstitution(
          auth.sessionId,
          auth.user.id,
          parsed.data.institutionId,
          new Date(),
        );
        if (!institution) {
          sendError(
            response,
            403,
            'INSTITUTION_ACCESS_DENIED',
            'You do not have active access to this school.',
          );
          return;
        }
        sendSuccess(response, { institution });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get('/me', requireSession, async (request, response, next) => {
    try {
      const auth = (request as AuthenticatedRequest).auth!;
      let institution = null;
      if (auth.activeInstitutionId && repository.findInstitutionContextById) {
        institution =
          (await repository.findInstitutionContextById(auth.user.id, auth.activeInstitutionId, {
            allowNonActiveStatuses: ['onboarding_pending', 'restricted'],
          })) ?? null;
      } else {
        const slug = request.header('x-institution-slug');
        if (slug) {
          institution = (await repository.findInstitutionContext(auth.user.id, slug)) ?? null;
        }
      }
      sendSuccess(response, { user: auth.user, institution });
    } catch (error) {
      next(error);
    }
  });

  router.post('/logout', csrfAndOriginGuard, requireSession, async (request, response, next) => {
    try {
      const auth = (request as AuthenticatedRequest).auth!;
      const developmentPreview =
        env.APP_ENV === 'development' &&
        env.DEV_AUTH_BYPASS &&
        env.NEXT_PUBLIC_APP_ENV === 'development' &&
        env.NEXT_PUBLIC_DEV_PREVIEW &&
        process.env.NODE_ENV === 'development';
      if (!developmentPreview) await repository.revokeSession(auth.sessionId, new Date());
      response.setHeader('Set-Cookie', clearAuthCookies(isProduction));
      sendSuccess(response, { signedOut: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
