import type { NextFunction, Request, Response } from 'express';
import { authRepository } from './repository.js';
import { sendError } from '../../http/responses.js';
import { hashSessionToken } from './password.js';
import { env } from '../../config/env.js';
import type { AuthRepository, AuthUser, InstitutionAuthContext } from './types.js';

export type AuthenticatedRequest = Request & {
  auth?: { user: AuthUser; sessionId: string; institution?: InstitutionAuthContext };
};

const COOKIE_NAME = 'schoovanta_session';
const DEV_PREVIEW_SESSION_ID = 'schoovanta-development-preview';
const DEV_PREVIEW_ROLE_COOKIE = 'schoovanta_dev_preview_role';
const DEV_PREVIEW_ACCOUNTS: Record<string, { email: string; label: string }> = {
  owner: { email: 'owner@demo.schoovanta.test', label: 'School Owner' },
  principal: { email: 'principal@demo.schoovanta.test', label: 'Principal' },
  administrator: { email: 'administrator@demo.schoovanta.test', label: 'School Administrator' },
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

export function createRequireSession(repository: AuthRepository = authRepository) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      if (isDevelopmentPreviewEnabled()) {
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

      const token = readCookie(request, COOKIE_NAME);
      if (!token) {
        sendError(response, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
        return;
      }
      const session = await repository.findSession(hashSessionToken(token));
      if (!session) {
        sendError(response, 401, 'SESSION_INVALID', 'Your session is invalid or expired.');
        return;
      }
      (request as AuthenticatedRequest).auth = {
        user: { id: session.userId, email: session.email, fullName: session.fullName },
        sessionId: session.id,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createRequireInstitution(repository: AuthRepository = authRepository) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      const auth = (request as AuthenticatedRequest).auth;
      const institutionSlug = request.header('x-institution-slug');
      if (!auth) {
        sendError(response, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
        return;
      }
      if (!institutionSlug) {
        sendError(
          response,
          400,
          'INSTITUTION_CONTEXT_REQUIRED',
          'Select a school workspace to continue.',
        );
        return;
      }
      const institution = await repository.findInstitutionContext(auth.user.id, institutionSlug);
      if (!institution) {
        sendError(
          response,
          403,
          'INSTITUTION_ACCESS_DENIED',
          'You do not have active access to this school.',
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
