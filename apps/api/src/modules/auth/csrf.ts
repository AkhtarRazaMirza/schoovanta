import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { sendError } from '../../http/responses.js';

export const CSRF_COOKIE_NAME = 'schoovanta_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

export function buildCsrfCookie(token: string, isProduction: boolean): string {
  return [
    `${CSRF_COOKIE_NAME}=${token}`,
    'Path=/',
    'SameSite=Lax',
    ...(isProduction ? ['Secure'] : []),
  ].join('; ');
}

export function clearCsrfCookie(isProduction: boolean): string {
  return [
    `${CSRF_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'SameSite=Lax',
    ...(isProduction ? ['Secure'] : []),
  ].join('; ');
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

function constantTimeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export function createCsrfAndOriginMiddleware(options: {
  allowedOrigin: string;
  requireOriginOnCookieMutation?: boolean;
  onlyWhenAuthCookiePresent?: boolean;
}) {
  const requireOrigin = options.requireOriginOnCookieMutation ?? true;
  const onlyWhenAuthCookiePresent = options.onlyWhenAuthCookiePresent ?? false;

  return (request: Request, response: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(request.method)) {
      next();
      return;
    }

    if (onlyWhenAuthCookiePresent) {
      const hasAccessCookie = Boolean(readCookie(request, 'schoovanta_access'));
      const hasRefreshCookie = Boolean(readCookie(request, 'schoovanta_refresh'));
      if (!hasAccessCookie && !hasRefreshCookie) {
        next();
        return;
      }
    }

    const origin = request.header('origin');
    if (origin) {
      if (origin !== options.allowedOrigin) {
        sendError(response, 403, 'ORIGIN_NOT_ALLOWED', 'This request origin is not allowed.');
        return;
      }
    } else if (requireOrigin && request.headers.cookie) {
      sendError(response, 403, 'ORIGIN_REQUIRED', 'A trusted request origin is required.');
      return;
    }

    const cookieToken = readCookie(request, CSRF_COOKIE_NAME);
    const headerToken = request.header(CSRF_HEADER_NAME);
    if (!cookieToken || !headerToken || !constantTimeMatch(cookieToken, headerToken)) {
      sendError(response, 403, 'CSRF_TOKEN_INVALID', 'Invalid or missing CSRF token.');
      return;
    }

    next();
  };
}
