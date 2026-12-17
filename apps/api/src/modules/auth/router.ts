import { Router } from 'express';
import { z } from 'zod';
import { sendError, sendSuccess } from '../../http/responses.js';
import { env } from '../../config/env.js';
import { createSessionToken, hashPassword, hashSessionToken, verifyPassword } from './password.js';
import { authRepository } from './repository.js';
import type { AuthRepository } from './types.js';
import {
  createRequireInstitution,
  createRequireSession,
  type AuthenticatedRequest,
} from './middleware.js';
import { createLoginRateLimiter } from './rate-limit.js';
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

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const COOKIE_NAME = 'schoovanta_session';

const passwordResetRequestSchema = z.object({ email: z.string().trim().email().max(254) }).strict();
const passwordResetConfirmSchema = z
  .object({
    token: z.string().min(40).max(128),
    newPassword: z.string().min(12).max(1024),
  })
  .strict();

function cookieOptions() {
  return [
    `${COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    'SameSite=Lax',
    ...(env.NODE_ENV === 'production' ? ['Secure'] : []),
  ].join('; ');
}

type PasswordResetMailer = (email: string, fullName: string, token: string) => Promise<void>;

export function createAuthRouter(
  repository: AuthRepository = authRepository,
  passwordResetMailer: PasswordResetMailer = sendPasswordResetEmail,
): Router {
  const router = Router();
  const loginRateLimit = createLoginRateLimiter();
  const passwordResetRateLimit = createLoginRateLimiter({ maxPerIp: 10, maxPerIpAndEmail: 3 });
  router.use((_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.post('/login', loginRateLimit.middleware, async (request, response, next) => {
    try {
      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid login details.');
        return;
      }

      const user = await repository.findUserByEmail(parsed.data.email);
      const validPassword = await verifyPassword(parsed.data.password, user?.passwordHash ?? null);
      if (!user || !user.isActive || !validPassword) {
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

      const token = createSessionToken();
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
      await repository.createSession(user.id, institution.id, hashSessionToken(token), expiresAt);
      loginRateLimit.reset(request);
      response.setHeader(
        'Set-Cookie',
        `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${env.NODE_ENV === 'production' ? '; Secure' : ''}`,
      );
      sendSuccess(response, {
        user: { id: user.id, email: user.email, fullName: user.fullName },
        institution,
        expiresAt: expiresAt.toISOString(),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/password-reset/request',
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

  router.post('/password-reset/confirm', async (request, response) => {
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

    response.setHeader('Set-Cookie', cookieOptions());
    sendSuccess(response, { passwordUpdated: true, sessionsRevoked: true });
  });

  const requireSession = createRequireSession(repository);
  const requireAuth = [requireSession, createRequireInstitution(repository)];

  router.get('/me', ...requireAuth, (request, response) => {
    const auth = (request as AuthenticatedRequest).auth!;
    sendSuccess(response, { user: auth.user, institution: auth.institution });
  });

  router.post('/logout', requireSession, async (request, response, next) => {
    try {
      const auth = (request as AuthenticatedRequest).auth!;
      const developmentPreview =
        env.APP_ENV === 'development' &&
        env.DEV_AUTH_BYPASS &&
        env.NEXT_PUBLIC_APP_ENV === 'development' &&
        env.NEXT_PUBLIC_DEV_PREVIEW &&
        process.env.NODE_ENV === 'development';
      if (!developmentPreview) await repository.revokeSession(auth.sessionId, new Date());
      response.setHeader('Set-Cookie', cookieOptions());
      sendSuccess(response, { signedOut: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
