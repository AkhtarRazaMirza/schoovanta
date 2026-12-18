import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const DEV_FALLBACK_JWT_SECRET = 'schoovanta-development-only-jwt-secret-change-in-production';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  typ: 'access';
  iat: number;
  exp: number;
}

function getJwtSecret(): string {
  if (env.AUTH_JWT_SECRET) {
    return env.AUTH_JWT_SECRET;
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('AUTH_JWT_SECRET is required in production.');
  }
  return DEV_FALLBACK_JWT_SECRET;
}

function base64UrlEncode(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function base64UrlDecode(value: string): string {
  return Buffer.from(value, 'base64url').toString('utf8');
}

export function signAccessToken(
  userId: string,
  sessionId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  secret = getJwtSecret(),
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: AccessTokenClaims = {
    sub: userId,
    sid: sessionId,
    typ: 'access',
    iat: nowSeconds,
    exp: nowSeconds + ACCESS_TOKEN_TTL_SECONDS,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const signature = createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${signature}`;
}

export function verifyAccessToken(
  token: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  secret = getJwtSecret(),
): AccessTokenClaims | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) return undefined;

  try {
    const header = JSON.parse(base64UrlDecode(headerPart)) as { alg?: string; typ?: string };
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return undefined;

    const expectedSig = createHmac('sha256', secret)
      .update(`${headerPart}.${payloadPart}`)
      .digest();
    const actualSig = Buffer.from(signaturePart, 'base64url');
    if (expectedSig.length !== actualSig.length || !timingSafeEqual(expectedSig, actualSig)) {
      return undefined;
    }

    const claims = JSON.parse(base64UrlDecode(payloadPart)) as Partial<AccessTokenClaims>;
    if (
      claims.typ !== 'access' ||
      typeof claims.sub !== 'string' ||
      claims.sub.length === 0 ||
      typeof claims.sid !== 'string' ||
      claims.sid.length === 0 ||
      typeof claims.iat !== 'number' ||
      typeof claims.exp !== 'number'
    ) {
      return undefined;
    }
    if (claims.exp <= nowSeconds) {
      return undefined;
    }
    return claims as AccessTokenClaims;
  } catch {
    return undefined;
  }
}
