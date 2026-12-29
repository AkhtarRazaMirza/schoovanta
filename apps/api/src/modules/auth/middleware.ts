import type { NextFunction, Request, Response } from 'express';
import { authRepository } from './repository.js';
import { sendError } from '../../http/responses.js';
import { verifyAccessToken } from './jwt.js';
import { env } from '../../config/env.js';
import type { AuthRepository, AuthUser, InstitutionAuthContext } from './types.js';

export type AuthenticatedRequest = Request & {
  auth?: {
    user: AuthUser;
    sessionId: string;
    activeInstitutionId?: string | null;
    institution?: InstitutionAuthContext;
  };
};

export const ACCESS_COOKIE_NAME = 'schoovanta_access';
export const REFRESH_COOKIE_NAME = 'schoovanta_refresh';
const DEV_PREVIEW_SESSION_ID = 'schoovanta-development-preview';
const DEV_PREVIEW_ROLE_COOKIE = 'schoovanta_dev_preview_role';
const DEV_PREVIEW_ACCOUNTS: Record<string, { email: string; label: string }> = {
  owner: { email: 'owner@demo.schoovanta.test', label: 'School Owner' },
  principal: { email: 'principal@demo.schoovanta.test', label: 'Principal' },
  administrator: {
    email: 'administrator-preview@demo.schoovanta.test',
    label: 'School Administrator',
  },
  accountant: { email: 'accountant@demo.schoovanta.test', label: 'Accountant' },
  teacher: { email: 'teacher01@demo.schoovanta.test', label: 'Teacher' },
};

function isDevelopmentPreviewEnabled() {
  // NODE_ENV is an additional hard stop: production builds can never bypass auth.
  return (
    env.APP_ENV === 'development' &&
    env.DEV_AUTH_BYPASS &&
    env.NEXT_PUBLIC_APP_ENV === 'development' &&
    env.NEXT_PUBLIC_DEV_PREVIEW &&
    process.env.NODE_ENV === 'development'
  );
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=') || undefined;
  }
  return undefined;
}

export function createRequireSession(
  repository: AuthRepository = authRepository,
  options: { allowDevelopmentPreview?: boolean } = {},
) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      // A real access cookie always takes precedence over the local demo-preview
      // selector. Otherwise a stale preview-role cookie can replace a signed-in
      // Platform Owner (or any real user) with a demo identity. If a real cookie
      // is present but invalid, continue through normal validation and fail closed.
      const accessJwt = readCookie(request, ACCESS_COOKIE_NAME);

      if (
        options.allowDevelopmentPreview !== false &&
        isDevelopmentPreviewEnabled() &&
        !accessJwt
      ) {
        const selectedRole = readCookie(request, DEV_PREVIEW_ROLE_COOKIE) ?? 'principal';
        const selectedAccount = DEV_PREVIEW_ACCOUNTS[selectedRole];
        if (!selectedAccount) {
          sendError(
            response,
            400,
            'DEV_PREVIEW_ROLE_INVALID',
            'Choose a valid development preview role from the sign-in page.',
          );
          return;
        }
        const demoUser = await repository.findUserByEmail(selectedAccount.email);
        if (!demoUser || !demoUser.isActive) {
          sendError(
            response,
            503,
            'DEV_PREVIEW_UNAVAILABLE',
            'The selected demo account is unavailable. Seed the local demo school first.',
          );
          return;
        }
        (request as AuthenticatedRequest).auth = {
          user: { id: demoUser.id, email: demoUser.email, fullName: demoUser.fullName },
          sessionId: DEV_PREVIEW_SESSION_ID,
        };
        next();
        return;
      }

      if (!accessJwt) {
        sendError(response, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
        return;
      }
      const claims = verifyAccessToken(accessJwt);
      if (!claims) {
        sendError(response, 401, 'SESSION_INVALID', 'Your session is invalid or expired.');
        return;
      }
      if (repository.findSessionById) {
        const activeSession = await repository.findSessionById(claims.sid);
        if (
          !activeSession ||
          activeSession.revokedAt !== null ||
          activeSession.expiresAt <= new Date() ||
          activeSession.isActive === false
        ) {
          sendError(response, 401, 'SESSION_INVALID', 'Your session is invalid or expired.');
          return;
        }
        (request as AuthenticatedRequest).auth = {
          user: {
            id: activeSession.userId,
            email: activeSession.email,
            fullName: activeSession.fullName,
          },
          sessionId: activeSession.id,
          activeInstitutionId: activeSession.activeInstitutionId ?? null,
        };
        next();
        return;
      }
      (request as AuthenticatedRequest).auth = {
        user: { id: claims.sub, email: '', fullName: '' },
        sessionId: claims.sid,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createRequireInstitution(
  repository: AuthRepository = authRepository,
  options: { allowNonActiveStatuses?: Array<'onboarding_pending' | 'restricted'> } = {},
) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      const auth = (request as AuthenticatedRequest).auth;
      if (!auth) {
        sendError(response, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
        return;
      }

      let institution: InstitutionAuthContext | undefined;
      if (auth.activeInstitutionId && repository.findInstitutionContextById) {
        institution = await repository.findInstitutionContextById(
          auth.user.id,
          auth.activeInstitutionId,
          { allowNonActiveStatuses: options.allowNonActiveStatuses },
        );
      } else {
        const institutionSlug = request.header('x-institution-slug');
        if (!institutionSlug) {
          sendError(
            response,
            400,
            'INSTITUTION_CONTEXT_REQUIRED',
            'Select a school workspace to continue.',
          );
          return;
        }
        institution = await repository.findInstitutionContext(auth.user.id, institutionSlug);
      }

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
        institution.status &&
        institution.status !== 'active' &&
        !(options.allowNonActiveStatuses ?? []).includes(
          institution.status as 'onboarding_pending' | 'restricted',
        )
      ) {
        const statusCodes: Record<string, string> = {
          onboarding_pending: 'INSTITUTION_ONBOARDING_PENDING',
          restricted: 'INSTITUTION_RESTRICTED',
          suspended: 'INSTITUTION_SUSPENDED',
          archived: 'INSTITUTION_ARCHIVED',
        };
        sendError(
          response,
          403,
          statusCodes[institution.status] ?? 'INSTITUTION_ACCESS_DENIED',
          'Ordinary school operations are unavailable in the institution current state.',
        );
        return;
      }

      auth.institution = institution;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireAnyPermission(permissions: string[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    const auth = (request as AuthenticatedRequest).auth;
    if (!auth) {
      sendError(response, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
      return;
    }
    if (!permissions.some((permission) => auth.institution?.permissions.includes(permission))) {
      sendError(response, 403, 'FORBIDDEN', 'You are not permitted to perform this action.');
      return;
    }
    next();
  };
}

export function requirePermission(permission: string) {
  return (request: Request, response: Response, next: NextFunction) => {
    const auth = (request as AuthenticatedRequest).auth;
    if (!auth) {
      sendError(response, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
      return;
    }
    if (!auth.institution?.permissions.includes(permission)) {
      sendError(response, 403, 'FORBIDDEN', 'You are not permitted to perform this action.');
      return;
    }
    next();
  };
}
