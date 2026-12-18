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
  createRequireInstitution,
  createRequireSession,
  type AuthenticatedRequest,
} from './middleware.js';
import {
  buildAccountLockoutKey,
  createAccountLockoutManager,
  createInMemoryAccountLockoutStore,
  createLoginRateLimiter,
  createPostgresAccountLockoutStore,
  type AccountLockoutStore,
} from './rate-limit.js';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_MS, signAccessToken } from './jwt.js';
import {
  buildCsrfCookie,
  clearCsrfCookie,
  createCsrfAndOriginMiddleware,
  createCsrfToken,
} from './csrf.js';
import { sendPasswordResetEmail } from './password-reset-email.js';
import { logApplicationEvent } from '../../http/logger.js';

const loginSchema = z
  .object({
    email: z.string().trim().email().max(254),
    password: z.string().min(1).max(1024),
    institutionSlug: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i),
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
  options: { lockoutStore?: AccountLockoutStore } = {},
): Router {
  const router = Router();
  const isProduction = env.NODE_ENV === 'production';
  const loginRateLimit = createLoginRateLimiter();
  const lockoutStore =
    options.lockoutStore ??
    (repository === authRepository
      ? createPostgresAccountLockoutStore()
      : createInMemoryAccountLockoutStore());
  const accountLockout = createAccountLockoutManager({ store: lockoutStore });
  const passwordResetRateLimit = createLoginRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxPerIp: 10,
    maxPerIpAndEmail: 3,
  });
  const csrfAndOriginGuard = createCsrfAndOriginMiddleware({ allowedOrigin: env.CLIENT_URL });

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

        const lockoutKey = buildAccountLockoutKey(parsed.data.institutionSlug, user?.id, {
          type: 'email',
          value: normalizedEmail,
        });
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

        const institution = await repository.findInstitutionContext(
          user.id,
          parsed.data.institutionSlug,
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
          institution.id,
          hashSessionToken(refreshToken),
          expiresAt,
        );
        const sessionId =
          typeof createdSessionId === 'string' ? createdSessionId : 'session-active';
        const accessJwt = signAccessToken(user.id, sessionId);
        const csrfToken = createCsrfToken();

        await accountLockout.reset(lockoutKey);
        loginRateLimit.reset(request);

        response.setHeader(
          'Set-Cookie',
          buildAuthCookies(accessJwt, refreshToken, csrfToken, isProduction),
        );
        sendSuccess(response, {
          user: { id: user.id, email: user.email, fullName: user.fullName },
          institution,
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

  router.post('/password-reset/confirm', csrfAndOriginGuard, async (request, response) => {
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
      sendError(response, 400, 'RESET_TOKEN_INVALID', 'This reset link is invalid or has expired.');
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
      sendError(response, 400, 'RESET_TOKEN_INVALID', 'This reset link is invalid or has expired.');
      return;
    }

    response.setHeader('Set-Cookie', clearAuthCookies(isProduction));
    sendSuccess(response, { passwordUpdated: true, sessionsRevoked: true });
  });

  const requireSession = createRequireSession(repository);
  const requireAuth = [requireSession, createRequireInstitution(repository)];

  router.get('/me', ...requireAuth, (request, response) => {
    const auth = (request as AuthenticatedRequest).auth!;
    sendSuccess(response, { user: auth.user, institution: auth.institution });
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
