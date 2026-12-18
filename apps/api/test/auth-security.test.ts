import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createErrorHandler } from '../src/http/error-handler.js';
import { createServer } from '../src/config/server.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  signAccessToken,
  verifyAccessToken,
} from '../src/modules/auth/jwt.js';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  createCsrfAndOriginMiddleware,
} from '../src/modules/auth/csrf.js';
import {
  ACCOUNT_COOLDOWN_MS,
  ACCOUNT_FAILURE_WINDOW_MS,
  ACCOUNT_MAX_FAILED_ATTEMPTS,
  createAccountLockoutManager,
  createInMemoryAccountLockoutStore,
} from '../src/modules/auth/rate-limit.js';
import { createAuthRouter } from '../src/modules/auth/router.js';
import { hashPassword, hashSessionToken } from '../src/modules/auth/password.js';
import type { AuthRepository, InstitutionAuthContext } from '../src/modules/auth/types.js';

const institution: InstitutionAuthContext = {
  id: 'inst-1',
  name: 'Green Valley School',
  slug: 'green-valley',
  timezone: 'Asia/Kolkata',
  roles: ['school_owner'],
  permissions: ['student.read'],
};

describe('JWT access token lifecycle', () => {
  it('signs and verifies a 15-minute access token and rejects expired or tampered tokens', () => {
    const secret = 'test-jwt-secret-that-is-at-least-32-chars-long';
    const now = 1_700_000_000;
    const token = signAccessToken('user-1', 'sess-1', now, secret);

    const claims = verifyAccessToken(token, now + 60, secret);
    expect(claims).toMatchObject({
      sub: 'user-1',
      sid: 'sess-1',
      typ: 'access',
      exp: now + ACCESS_TOKEN_TTL_SECONDS,
    });

    expect(verifyAccessToken(token, now + ACCESS_TOKEN_TTL_SECONDS, secret)).toBeUndefined();
    expect(verifyAccessToken(`${token}tampered`, now + 60, secret)).toBeUndefined();
    expect(
      verifyAccessToken(token, now + 60, 'wrong-secret-that-is-at-least-32-chars'),
    ).toBeUndefined();
  });
});

describe('account-level lockout (20 failed attempts in 5 min -> 1h cooldown)', () => {
  it('allows 19 failed attempts, locks on the 20th for 1 hour, and resets on success', async () => {
    let clock = 1_000_000;
    const lockout = createAccountLockoutManager({ now: () => clock });

    for (let i = 1; i < ACCOUNT_MAX_FAILED_ATTEMPTS; i++) {
      const state = await lockout.recordFailure('User@School.test');
      expect(state.lockedUntil).toBeNull();
      expect((await lockout.checkLocked('user@school.test')).locked).toBe(false);
    }

    const lockedState = await lockout.recordFailure('user@school.test');
    expect(lockedState.failedCount).toBe(20);
    expect(lockedState.lockedUntil).toBe(clock + ACCOUNT_COOLDOWN_MS);

    const check = await lockout.checkLocked('user@school.test');
    expect(check.locked).toBe(true);
    expect(check.retryAfterSeconds).toBe(3600);

    clock += ACCOUNT_COOLDOWN_MS + 1;
    expect((await lockout.checkLocked('user@school.test')).locked).toBe(false);

    await lockout.recordFailure('user@school.test');
    await lockout.reset('user@school.test');
    expect((await lockout.checkLocked('user@school.test')).locked).toBe(false);
  });

  it('resets the 5-minute window when failures are spaced beyond 5 minutes', async () => {
    let clock = 2_000_000;
    const lockout = createAccountLockoutManager({ now: () => clock });

    for (let i = 0; i < 15; i++) {
      await lockout.recordFailure('window@school.test');
    }
    clock += ACCOUNT_FAILURE_WINDOW_MS + 1;

    const afterWindow = await lockout.recordFailure('window@school.test');
    expect(afterWindow.failedCount).toBe(1);
    expect(afterWindow.lockedUntil).toBeNull();
  });

  it('persists across multiple API instances sharing the same lockout store and handles concurrent failures', async () => {
    const clock = 3_000_000;
    const sharedStore = createInMemoryAccountLockoutStore();
    const instanceA = createAccountLockoutManager({ store: sharedStore, now: () => clock });
    const instanceB = createAccountLockoutManager({ store: sharedStore, now: () => clock });

    await Promise.all(
      Array.from({ length: 19 }, (_, idx) =>
        (idx % 2 === 0 ? instanceA : instanceB).recordFailure('multi@school.test'),
      ),
    );
    expect((await instanceB.checkLocked('multi@school.test')).locked).toBe(false);

    await instanceB.recordFailure('multi@school.test');
    expect((await instanceA.checkLocked('multi@school.test')).locked).toBe(true);
  });
});

describe('CSRF token and Origin validation middleware', () => {
  const allowedOrigin = 'http://localhost:3000';

  function buildApp() {
    const app = express();
    app.use(express.json());
    app.use(createCsrfAndOriginMiddleware({ allowedOrigin }));
    app.post('/mutate', (_req, res) => res.json({ ok: true }));
    app.use(createErrorHandler());
    return app;
  }

  it('allows valid CSRF token with trusted Origin and rejects missing/mismatched/untrusted requests', async () => {
    const app = buildApp();

    const valid = await request(app)
      .post('/mutate')
      .set('Origin', allowedOrigin)
      .set('Cookie', `${CSRF_COOKIE_NAME}=csrf-secret-token`)
      .set(CSRF_HEADER_NAME, 'csrf-secret-token')
      .send({});
    expect(valid.status).toBe(200);

    const missingToken = await request(app)
      .post('/mutate')
      .set('Origin', allowedOrigin)
      .set('Cookie', `${CSRF_COOKIE_NAME}=csrf-secret-token`)
      .send({});
    expect(missingToken.status).toBe(403);
    expect(missingToken.body.error.code).toBe('CSRF_TOKEN_INVALID');

    const mismatchedToken = await request(app)
      .post('/mutate')
      .set('Origin', allowedOrigin)
      .set('Cookie', `${CSRF_COOKIE_NAME}=csrf-secret-token`)
      .set(CSRF_HEADER_NAME, 'wrong-token')
      .send({});
    expect(mismatchedToken.status).toBe(403);
    expect(mismatchedToken.body.error.code).toBe('CSRF_TOKEN_INVALID');

    const untrustedOrigin = await request(app)
      .post('/mutate')
      .set('Origin', 'https://evil.example.com')
      .set('Cookie', `${CSRF_COOKIE_NAME}=csrf-secret-token`)
      .set(CSRF_HEADER_NAME, 'csrf-secret-token')
      .send({});
    expect(untrustedOrigin.status).toBe(403);
    expect(untrustedOrigin.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const missingOriginWithCookie = await request(app)
      .post('/mutate')
      .set('Cookie', `${CSRF_COOKIE_NAME}=csrf-secret-token`)
      .set(CSRF_HEADER_NAME, 'csrf-secret-token')
      .send({});
    expect(missingOriginWithCookie.status).toBe(403);
    expect(missingOriginWithCookie.body.error.code).toBe('ORIGIN_REQUIRED');
  });
});

describe('refresh token rotation, reuse detection, and inactive-account rejection', () => {
  it('rotates refresh tokens, revokes session family on reuse, and rejects inactive accounts', async () => {
    const passwordHash = await hashPassword('Strong-Pass-123!');
    const usedHashes = new Set<string>();
    let currentHash = '';
    let revoked = false;
    let userActive = true;

    const repo: AuthRepository = {
      findUserByEmail: vi.fn(async () => ({
        id: 'user-1',
        email: 'owner@example.com',
        fullName: 'Owner',
        passwordHash,
        isActive: userActive,
      })),
      findInstitutionContext: vi.fn(async () => institution),
      findSession: vi.fn(async () => undefined),
      findSessionById: vi.fn(async () =>
        revoked || !userActive
          ? undefined
          : {
              id: 'sess-1',
              userId: 'user-1',
              expiresAt: new Date(Date.now() + 60_000),
              revokedAt: null,
              email: 'owner@example.com',
              fullName: 'Owner',
              isActive: userActive,
            },
      ),
      createSession: vi.fn(async (_userId, _instId, tokenHash) => {
        currentHash = tokenHash;
        return 'sess-1';
      }),
      rotateRefreshToken: vi.fn(async (tokenHash: string, nextHash: string) => {
        if (revoked || !userActive) return { status: 'invalid' as const };
        if (usedHashes.has(tokenHash)) return { status: 'reused' as const, sessionId: 'sess-1' };
        if (tokenHash !== currentHash) return { status: 'invalid' as const };
        usedHashes.add(tokenHash);
        currentHash = nextHash;
        return {
          status: 'rotated' as const,
          sessionId: 'sess-1',
          userId: 'user-1',
          email: 'owner@example.com',
          fullName: 'Owner',
        };
      }),
      revokeSession: vi.fn(async () => {
        revoked = true;
      }),
      revokeSessionFamily: vi.fn(async () => {
        revoked = true;
      }),
      createPasswordResetToken: vi.fn(async () => undefined),
      findPasswordResetToken: vi.fn(async () => undefined),
      completePasswordReset: vi.fn(async () => false),
    };

    const app = express();
    app.use(express.json());
    app.use('/api/v1/auth', createAuthRouter(repo));

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        email: 'owner@example.com',
        password: 'Strong-Pass-123!',
        institutionSlug: 'green-valley',
      });
    expect(loginRes.status).toBe(200);

    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    const refreshCookie1 = cookies.find((c) => c.startsWith('schoovanta_refresh='))!.split(';')[0];
    const csrfCookie1 = cookies.find((c) => c.startsWith('schoovanta_csrf='))!.split(';')[0];
    const csrfToken1 = csrfCookie1.split('=')[1];

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `${refreshCookie1}; ${csrfCookie1}`)
      .set('x-csrf-token', csrfToken1);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.refreshed).toBe(true);

    const reuseRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `${refreshCookie1}; ${csrfCookie1}`)
      .set('x-csrf-token', csrfToken1);
    expect(reuseRes.status).toBe(401);
    expect(repo.revokeSessionFamily).toHaveBeenCalledWith('sess-1', expect.any(Date));

    revoked = false;
    userActive = false;
    const accessForInactive = signAccessToken('user-1', 'sess-1');
    const meInactive = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', `schoovanta_access=${accessForInactive}`)
      .set('x-institution-slug', 'green-valley');
    expect(meInactive.status).toBe(401);
    expect(meInactive.body.error.code).toBe('SESSION_INVALID');
    expect(hashSessionToken('sample')).toHaveLength(64);
  });
});

describe('HTTP route integration: scrypt-to-bcrypt upgrade and 20-attempt account lockout', () => {
  it('upgrades legacy scrypt hash to bcrypt on successful login and does not upgrade on failure', async () => {
    const { scryptSync, randomBytes } = await import('node:crypto');
    const salt = randomBytes(16);
    const derived = scryptSync('Legacy-Pass-123!', salt, 64, {
      N: 16384,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    });
    const legacyHash = `scrypt$16384$8$1$${salt.toString('base64url')}$${derived.toString('base64url')}`;

    const upgradeSpy = vi.fn(async () => true);
    const repo: AuthRepository = {
      findUserByEmail: vi.fn(async () => ({
        id: 'user-1',
        email: 'owner@example.com',
        fullName: 'Owner',
        passwordHash: legacyHash,
        isActive: true,
      })),
      findInstitutionContext: vi.fn(async () => institution),
      findSession: vi.fn(async () => undefined),
      createSession: vi.fn(async () => 'sess-1'),
      revokeSession: vi.fn(async () => undefined),
      upgradePasswordHashIfUnchanged: upgradeSpy,
      createPasswordResetToken: vi.fn(async () => undefined),
      findPasswordResetToken: vi.fn(async () => undefined),
      completePasswordReset: vi.fn(async () => false),
    };

    const app = express();
    app.use(express.json());
    app.use('/api/v1/auth', createAuthRouter(repo));

    const failRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        email: 'owner@example.com',
        password: 'Wrong-Password!',
        institutionSlug: 'green-valley',
      });
    expect(failRes.status).toBe(401);
    expect(upgradeSpy).not.toHaveBeenCalled();

    const okRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        email: 'owner@example.com',
        password: 'Legacy-Pass-123!',
        institutionSlug: 'green-valley',
      });
    expect(okRes.status).toBe(200);
    expect(upgradeSpy).toHaveBeenCalledWith(
      'user-1',
      legacyHash,
      expect.stringMatching(/^\$2[aby]\$12\$/),
    );
  });

  it('enforces 20 failed attempts per account in /login without IP limiter blocking at 5', async () => {
    const account = {
      id: 'user-1',
      email: 'owner@example.com',
      fullName: 'Owner',
      // A malformed stored hash makes password verification fail quickly; this test isolates lockout counting, not bcrypt throughput.
      passwordHash: '$2b$invalid',
      isActive: true,
    };
    const repo: AuthRepository = {
      findUserByEmail: vi.fn(async () => account),
      findInstitutionContext: vi.fn(async () => institution),
      findSession: vi.fn(async () => undefined),
      createSession: vi.fn(async () => 'sess-1'),
      revokeSession: vi.fn(async () => undefined),
      createPasswordResetToken: vi.fn(async () => undefined),
      findPasswordResetToken: vi.fn(async () => undefined),
      completePasswordReset: vi.fn(async () => false),
    };

    const app = express();
    app.use(express.json());
    app.use('/api/v1/auth', createAuthRouter(repo));

    for (let i = 1; i <= 19; i++) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .set('Origin', 'http://localhost:3000')
        .set('Cookie', 'schoovanta_csrf=test-csrf-token')
        .set('x-csrf-token', 'test-csrf-token')
        .send({
          email: 'owner@example.com',
          password: 'Wrong-Password!',
          institutionSlug: 'green-valley',
        });
      expect(res.status).toBe(401);
    }

    const res20 = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        email: 'owner@example.com',
        password: 'Wrong-Password!',
        institutionSlug: 'green-valley',
      });
    expect(res20.status).toBe(429);
    expect(res20.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res20.headers['retry-after'])).toBeGreaterThan(3500);
  });
});

describe('Global CSRF & Origin integration on createServer()', () => {
  it('issues CSRF cookie and token from GET /api/v1/auth/csrf', async () => {
    const app = createServer();
    const res = await request(app).get('/api/v1/auth/csrf');

    expect(res.status).toBe(200);
    expect(typeof res.body.data?.csrfToken).toBe('string');
    expect(res.body.data.csrfToken.length).toBeGreaterThan(10);
    const setCookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
    expect(setCookies.some((c) => c.startsWith(`${CSRF_COOKIE_NAME}=`))).toBe(true);
  });

  it('rejects /login, /logout, and /password-reset/request when CSRF or Origin is missing/invalid', async () => {
    const app = createServer();

    for (const endpoint of [
      '/api/v1/auth/login',
      '/api/v1/auth/logout',
      '/api/v1/auth/password-reset/request',
    ]) {
      const missingOrigin = await request(app)
        .post(endpoint)
        .set('Cookie', `${CSRF_COOKIE_NAME}=token-1`)
        .set(CSRF_HEADER_NAME, 'token-1')
        .send({});
      expect(missingOrigin.status).toBe(403);
      expect(missingOrigin.body.error.code).toBe('ORIGIN_REQUIRED');

      const untrustedOrigin = await request(app)
        .post(endpoint)
        .set('Origin', 'https://evil.example')
        .set('Cookie', `${CSRF_COOKIE_NAME}=token-1`)
        .set(CSRF_HEADER_NAME, 'token-1')
        .send({});
      expect(untrustedOrigin.status).toBe(403);
      expect(untrustedOrigin.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

      const missingCsrf = await request(app)
        .post(endpoint)
        .set('Origin', 'http://localhost:3000')
        .send({});
      expect(missingCsrf.status).toBe(403);
      expect(missingCsrf.body.error.code).toBe('CSRF_TOKEN_INVALID');

      const mismatchedCsrf = await request(app)
        .post(endpoint)
        .set('Origin', 'http://localhost:3000')
        .set('Cookie', `${CSRF_COOKIE_NAME}=token-1`)
        .set(CSRF_HEADER_NAME, 'wrong-token')
        .send({});
      expect(mismatchedCsrf.status).toBe(403);
      expect(mismatchedCsrf.body.error.code).toBe('CSRF_TOKEN_INVALID');
    }
  });

  it('enforces CSRF & Origin on cookie-authenticated mutations like POST /api/v1/school/classes', async () => {
    const app = createServer();
    const token = signAccessToken('user-1', 'sess-1');

    const missingCsrf = await request(app)
      .post('/api/v1/school/classes')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `schoovanta_access=${token}; ${CSRF_COOKIE_NAME}=csrf-1`)
      .send({ name: 'Grade 1' });
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe('CSRF_TOKEN_INVALID');

    const mismatchedCsrf = await request(app)
      .post('/api/v1/school/classes')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `schoovanta_access=${token}; ${CSRF_COOKIE_NAME}=csrf-1`)
      .set(CSRF_HEADER_NAME, 'wrong-csrf')
      .send({ name: 'Grade 1' });
    expect(mismatchedCsrf.status).toBe(403);
    expect(mismatchedCsrf.body.error.code).toBe('CSRF_TOKEN_INVALID');

    const untrustedOrigin = await request(app)
      .post('/api/v1/school/classes')
      .set('Origin', 'https://attacker.example')
      .set('Cookie', `schoovanta_access=${token}; ${CSRF_COOKIE_NAME}=csrf-1`)
      .set(CSRF_HEADER_NAME, 'csrf-1')
      .send({ name: 'Grade 1' });
    expect(untrustedOrigin.status).toBe(403);
    expect(untrustedOrigin.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const missingOrigin = await request(app)
      .post('/api/v1/school/classes')
      .set('Cookie', `schoovanta_access=${token}; ${CSRF_COOKIE_NAME}=csrf-1`)
      .set(CSRF_HEADER_NAME, 'csrf-1')
      .send({ name: 'Grade 1' });
    expect(missingOrigin.status).toBe(403);
    expect(missingOrigin.body.error.code).toBe('ORIGIN_REQUIRED');
  });

  it('enforces CSRF & Origin on cookie-authenticated /api/v1/finance mutations while preserving unauthenticated containment', async () => {
    const app = createServer();
    const token = signAccessToken('user-1', 'sess-1');

    const unauthenticated = await request(app).post('/api/v1/finance/payments').send({});
    // The finance router is mounted; unauthenticated requests must be rejected by auth middleware.
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe('UNAUTHENTICATED');

    const missingCsrf = await request(app)
      .post('/api/v1/finance/payments')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `schoovanta_access=${token}; ${CSRF_COOKIE_NAME}=csrf-1`)
      .send({});
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe('CSRF_TOKEN_INVALID');

    const untrustedOrigin = await request(app)
      .post('/api/v1/finance/payments')
      .set('Origin', 'https://attacker.example')
      .set('Cookie', `schoovanta_access=${token}; ${CSRF_COOKIE_NAME}=csrf-1`)
      .set(CSRF_HEADER_NAME, 'csrf-1')
      .send({});
    expect(untrustedOrigin.status).toBe(403);
    expect(untrustedOrigin.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const missingOrigin = await request(app)
      .post('/api/v1/finance/payments')
      .set('Cookie', `schoovanta_access=${token}; ${CSRF_COOKIE_NAME}=csrf-1`)
      .set(CSRF_HEADER_NAME, 'csrf-1')
      .send({});
    expect(missingOrigin.status).toBe(403);
    expect(missingOrigin.body.error.code).toBe('ORIGIN_REQUIRED');
  });
});

describe('Frontend apiFetch CSRF & single-flight refresh client', () => {
  it('attaches x-csrf-token on mutations and performs single-flight refresh on concurrent 401s', async () => {
    const { apiFetch } = await import('../../web/src/app/lib/api-client.js');

    const origDocument = (globalThis as { document?: unknown }).document;
    const origFetch = globalThis.fetch;

    (globalThis as { document?: { cookie: string } }).document = {
      cookie: `${CSRF_COOKIE_NAME}=browser-csrf-token`,
    };

    let refreshCalls = 0;
    let protectedAttempt = 0;
    const capturedHeaders: Array<{ url: string; csrf: string | null }> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      capturedHeaders.push({ url, csrf: headers.get(CSRF_HEADER_NAME) });

      if (url.endsWith('/api/v1/auth/refresh')) {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
      }

      protectedAttempt += 1;
      // First two concurrent calls return 401; retried calls return 200
      if (protectedAttempt <= 2) {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 });
      }
      return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
    }) as typeof fetch;

    try {
      const [res1, res2] = await Promise.all([
        apiFetch('people/students', { method: 'POST', body: '{}' }),
        apiFetch('people/students', { method: 'POST', body: '{}' }),
      ]);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      expect(refreshCalls).toBe(1);
      expect(capturedHeaders.every((entry) => entry.csrf === 'browser-csrf-token')).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
      if (origDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = origDocument;
      }
    }
  });
});
