import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';
import { createServer } from '../src/config/server.js';
import { createAuthRouter } from '../src/modules/auth/router.js';
import {
  createRequireInstitution,
  createRequireSession,
  requirePermission,
} from '../src/modules/auth/middleware.js';
import { hashPassword, hashSessionToken, verifyPassword } from '../src/modules/auth/password.js';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import {
  createInvitationToken,
  hashInvitationToken,
  INVITATION_TTL_MS,
} from '../src/modules/auth/invitations.js';
import type { AuthRepository, InstitutionAuthContext } from '../src/modules/auth/types.js';

const institution: InstitutionAuthContext = {
  id: 'institution-1',
  name: 'Green Valley School',
  slug: 'green-valley',
  timezone: 'Asia/Kolkata',
  roles: ['school_owner'],
  permissions: ['student.read', 'student.create'],
};

function createRepository(): AuthRepository {
  const passwordHash = '$2b$invalid';
  return {
    findUserByEmail: vi.fn(async (email: string) =>
      email === 'owner@example.com'
        ? { id: 'user-1', email, fullName: 'School Owner', passwordHash, isActive: true }
        : undefined,
    ),
    findInstitutionContext: vi.fn(async (userId: string, slug: string) =>
      userId === 'user-1' && slug === 'green-valley' ? institution : undefined,
    ),
    findSession: vi.fn(async (tokenHash: string) =>
      tokenHash === hashSessionToken('valid-session-token')
        ? {
            id: 'session-1',
            userId: 'user-1',
            expiresAt: new Date(Date.now() + 60_000),
            revokedAt: null,
            email: 'owner@example.com',
            fullName: 'School Owner',
          }
        : undefined,
    ),
    findSessionById: vi.fn(async (sessionId: string) =>
      sessionId === 'session-1'
        ? {
            id: 'session-1',
            userId: 'user-1',
            expiresAt: new Date(Date.now() + 60_000),
            revokedAt: null,
            email: 'owner@example.com',
            fullName: 'School Owner',
            isActive: true,
          }
        : undefined,
    ),
    upgradePasswordHashIfUnchanged: vi.fn(async () => true),
    createSession: vi.fn(async () => 'session-1'),
    revokeSession: vi.fn(async () => undefined),
    createPasswordResetToken: vi.fn(async () => undefined),
    findPasswordResetToken: vi.fn(async (tokenHash: string) =>
      tokenHash === hashSessionToken('valid-reset-token-abcdefghijklmnopqrstuvwxyz123456')
        ? { id: 'reset-1', userId: 'user-1' }
        : undefined,
    ),
    completePasswordReset: vi.fn(async () => true),
  };
}

describe('password and session primitives', () => {
  it('hashes passwords with bcrypt and verifies only the correct password', async () => {
    const encoded = await hashPassword('Strong-password-123!');
    expect(encoded).toMatch(/^\$2[aby]\$12\$/);
    expect(encoded).not.toContain('Strong-password-123!');
    await expect(verifyPassword('Strong-password-123!', encoded)).resolves.toBe(true);
    await expect(verifyPassword('wrong-password', encoded)).resolves.toBe(false);
  });

  it('verifies legacy scrypt hashes and rejects malformed hashes safely', async () => {
    const { scryptSync, randomBytes } = await import('node:crypto');
    const salt = randomBytes(16);
    const derived = scryptSync('Legacy-Pass-123!', salt, 64, {
      N: 16384,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    });
    const legacyHash = `scrypt$16384$8$1$${salt.toString('base64url')}$${derived.toString('base64url')}`;
    await expect(verifyPassword('Legacy-Pass-123!', legacyHash)).resolves.toBe(true);
    await expect(verifyPassword('wrong-password', legacyHash)).resolves.toBe(false);
    await expect(verifyPassword('password', '$2b$invalid')).resolves.toBe(false);
    await expect(verifyPassword('password', null)).resolves.toBe(false);
  });

  it('stores a one-way hash of opaque session tokens', () => {
    expect(hashSessionToken('opaque-token')).not.toBe('opaque-token');
    expect(hashSessionToken('opaque-token')).toBe(hashSessionToken('opaque-token'));
  });

  it('creates high-entropy invitation tokens and stores only a one-way hash', () => {
    const token = createInvitationToken();
    expect(token).toHaveLength(43);
    expect(hashInvitationToken(token)).not.toBe(token);
    expect(hashInvitationToken(token)).toHaveLength(64);
    expect(INVITATION_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe('authentication routes', () => {
  let repository: AuthRepository;
  let app: Express;
  let passwordHash: string;

  beforeEach(async () => {
    repository = createRepository();
    passwordHash = await hashPassword('Correct-password-123!');
    vi.mocked(repository.findUserByEmail).mockImplementation(async (email) =>
      email === 'owner@example.com'
        ? { id: 'user-1', email, fullName: 'School Owner', passwordHash, isActive: true }
        : undefined,
    );
    app = express();
    app.use(express.json());
    app.use('/test-auth', createAuthRouter(repository));
  });

  it('creates a session only after valid credentials and active school membership', async () => {
    const response = await request(app)
      .post('/test-auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        email: 'owner@example.com',
        password: 'Correct-password-123!',
        institutionSlug: 'green-valley',
      });

    expect(response.status).toBe(200);
    expect(response.body.data.user).toEqual({
      id: 'user-1',
      email: 'owner@example.com',
      fullName: 'School Owner',
    });
    expect(response.body.data.institution).toEqual(institution);
    expect(response.headers['set-cookie'][0]).toContain('HttpOnly');
    expect(response.headers['set-cookie'][0]).toContain('SameSite=Lax');
    expect(repository.createSession).toHaveBeenCalledOnce();
    expect(repository.createSession).toHaveBeenCalledWith(
      'user-1',
      'institution-1',
      expect.any(String),
      expect.any(Date),
    );
  });

  it('returns the same credential error for unknown users and wrong passwords', async () => {
    const wrongPassword = await request(app)
      .post('/test-auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        email: 'owner@example.com',
        password: 'wrong-password',
        institutionSlug: 'green-valley',
      });
    const unknownUser = await request(app)
      .post('/test-auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        email: 'missing@example.com',
        password: 'wrong-password',
        institutionSlug: 'green-valley',
      });

    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(wrongPassword.body.error.code).toBe(unknownUser.body.error.code);
  });

  it('does not create a session for a user without active membership', async () => {
    vi.mocked(repository.findInstitutionContext).mockResolvedValueOnce(undefined);
    const response = await request(app)
      .post('/test-auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        email: 'owner@example.com',
        password: 'Correct-password-123!',
        institutionSlug: 'other-school',
      });

    expect(response.status).toBe(403);
    expect(repository.createSession).not.toHaveBeenCalled();
  });

  it('rejects malformed login payloads', async () => {
    const response = await request(app)
      .post('/test-auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({ email: 'not-an-email', password: '', institutionSlug: 'bad slug' });
    expect(response.status).toBe(400);
    expect(repository.findUserByEmail).not.toHaveBeenCalled();
  });

  it('rechecks active membership on every authenticated request', async () => {
    const accessToken = signAccessToken('user-1', 'session-1');
    const response = await request(app)
      .get('/test-auth/me')
      .set('Cookie', `schoovanta_access=${accessToken}`)
      .set('x-institution-slug', 'green-valley');

    expect(response.status).toBe(200);
    expect(response.body.data.institution.id).toBe('institution-1');
    expect(repository.findSessionById).toHaveBeenCalledWith('session-1');
    expect(repository.findInstitutionContext).toHaveBeenCalledWith('user-1', 'green-valley');
  });

  it('rejects legacy schoovanta_session cookies and unknown access tokens', async () => {
    const legacy = await request(app)
      .get('/test-auth/me')
      .set('Cookie', 'schoovanta_session=valid-session-token')
      .set('x-institution-slug', 'green-valley');
    expect(legacy.status).toBe(401);
    expect(legacy.body.error.code).toBe('UNAUTHENTICATED');

    const unknown = await request(app)
      .get('/test-auth/me')
      .set('Cookie', 'schoovanta_access=unknown-token')
      .set('x-institution-slug', 'green-valley');
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('SESSION_INVALID');
  });

  it('revokes the current session on logout', async () => {
    const accessToken = signAccessToken('user-1', 'session-1');
    const response = await request(app)
      .post('/test-auth/logout')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `schoovanta_access=${accessToken}; schoovanta_csrf=test-csrf-token`)
      .set('x-csrf-token', 'test-csrf-token')
      .set('x-institution-slug', 'green-valley');
    expect(response.status).toBe(200);
    expect(repository.revokeSession).toHaveBeenCalledWith('session-1', expect.any(Date));
    expect(response.headers['set-cookie'][0]).toContain('Max-Age=0');
  });
});

describe('development preview authentication', () => {
  const original = {
    appEnv: process.env.APP_ENV,
    nodeEnv: process.env.NODE_ENV,
    bypass: process.env.DEV_AUTH_BYPASS,
  };

  beforeEach(() => {
    process.env.APP_ENV = 'development';
    process.env.NODE_ENV = 'development';
    process.env.DEV_AUTH_BYPASS = 'true';
  });

  afterEach(() => {
    if (original.appEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = original.appEnv;
    if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original.nodeEnv;
    if (original.bypass === undefined) delete process.env.DEV_AUTH_BYPASS;
    else process.env.DEV_AUTH_BYPASS = original.bypass;
  });

  it('loads only the seeded demo Principal identity without a session cookie', async () => {
    const repository = createRepository();
    vi.mocked(repository.findUserByEmail).mockResolvedValue({
      id: 'demo-principal',
      email: 'principal@demo.schoovanta.test',
      fullName: 'Demo Principal',
      passwordHash: null,
      isActive: true,
    });
    vi.mocked(repository.findInstitutionContext).mockResolvedValue(institution);
    const app = express();
    app.get(
      '/preview',
      createRequireSession(repository),
      createRequireInstitution(repository),
      (request, response) => {
        const auth = (request as import('../src/modules/auth/middleware.js').AuthenticatedRequest)
          .auth!;
        response.json({ user: auth.user, institution: auth.institution });
      },
    );
    const response = await request(app).get('/preview').set('x-institution-slug', 'green-valley');
    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe('principal@demo.schoovanta.test');
    expect(repository.findUserByEmail).toHaveBeenCalledWith('principal@demo.schoovanta.test');
    expect(repository.findInstitutionContext).toHaveBeenCalledWith(
      'demo-principal',
      'green-valley',
    );
  });

  it('rejects development preview identities when preview authentication is explicitly disabled', async () => {
    const repository = createRepository();
    const app = express();
    app.get(
      '/platform',
      createRequireSession(repository, { allowDevelopmentPreview: false }),
      (_request, response) => response.sendStatus(200),
    );

    const response = await request(app)
      .get('/platform')
      .set('Cookie', 'schoovanta_dev_preview_role=principal');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(repository.findUserByEmail).not.toHaveBeenCalled();
  });

  it('uses the selected demo role cookie to load the matching seeded account', async () => {
    const repository = createRepository();
    vi.mocked(repository.findUserByEmail).mockResolvedValue({
      id: 'demo-accountant',
      email: 'accountant@demo.schoovanta.test',
      fullName: 'Demo Accountant',
      passwordHash: null,
      isActive: true,
    });
    vi.mocked(repository.findInstitutionContext).mockResolvedValue({
      ...institution,
      roles: ['accountant'],
      permissions: ['fee_plan.read'],
    });
    const app = express();
    app.get(
      '/preview',
      createRequireSession(repository),
      createRequireInstitution(repository),
      (request, response) => {
        const auth = (request as import('../src/modules/auth/middleware.js').AuthenticatedRequest)
          .auth!;
        response.json({ user: auth.user, institution: auth.institution });
      },
    );
    const response = await request(app)
      .get('/preview')
      .set('Cookie', 'schoovanta_dev_preview_role=accountant')
      .set('x-institution-slug', 'green-valley');

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe('accountant@demo.schoovanta.test');
    expect(response.body.institution.roles).toEqual(['accountant']);
    expect(repository.findUserByEmail).toHaveBeenCalledWith('accountant@demo.schoovanta.test');
  });

  it('uses a separate active demo identity for the School Administrator preview', async () => {
    const repository = createRepository();
    vi.mocked(repository.findUserByEmail).mockResolvedValue({
      id: 'demo-administrator-preview',
      email: 'administrator-preview@demo.schoovanta.test',
      fullName: 'Demo Administrator',
      passwordHash: null,
      isActive: true,
    });
    const app = express();
    app.get('/preview', createRequireSession(repository), (request, response) => {
      const auth = (request as import('../src/modules/auth/middleware.js').AuthenticatedRequest)
        .auth!;
      response.json({ user: auth.user });
    });

    const response = await request(app)
      .get('/preview')
      .set('Cookie', 'schoovanta_dev_preview_role=administrator');

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe('administrator-preview@demo.schoovanta.test');
    expect(repository.findUserByEmail).toHaveBeenCalledWith(
      'administrator-preview@demo.schoovanta.test',
    );
  });

  it('prefers a valid real session over a stale development preview role cookie', async () => {
    const repository = createRepository();
    const app = express();
    app.get('/preview', createRequireSession(repository), (request, response) => {
      const auth = (request as import('../src/modules/auth/middleware.js').AuthenticatedRequest)
        .auth!;
      response.json({ user: auth.user, sessionId: auth.sessionId });
    });

    const response = await request(app)
      .get('/preview')
      .set('Cookie', [
        `schoovanta_access=${signAccessToken('user-1', 'session-1')}`,
        'schoovanta_dev_preview_role=principal',
      ]);

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe('owner@example.com');
    expect(response.body.sessionId).toBe('session-1');
    expect(repository.findSessionById).toHaveBeenCalledWith('session-1');
    expect(repository.findUserByEmail).not.toHaveBeenCalled();
  });

  it('rejects unknown development preview roles instead of falling back to an account', async () => {
    const repository = createRepository();
    const app = express();
    app.get('/preview', createRequireSession(repository), (_request, response) =>
      response.sendStatus(200),
    );
    const response = await request(app)
      .get('/preview')
      .set('Cookie', 'schoovanta_dev_preview_role=superuser');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('DEV_PREVIEW_ROLE_INVALID');
    expect(repository.findUserByEmail).not.toHaveBeenCalled();
  });

  it('never bypasses authentication in a production process', async () => {
    process.env.NODE_ENV = 'production';
    const repository = createRepository();
    const app = express();
    app.get('/preview', createRequireSession(repository), (_request, response) =>
      response.sendStatus(200),
    );
    const response = await request(app).get('/preview');
    expect(response.status).toBe(401);
    expect(repository.findUserByEmail).not.toHaveBeenCalled();
  });

  it('fails closed when the seeded demo principal is missing', async () => {
    const repository = createRepository();
    const app = express();
    app.get('/preview', createRequireSession(repository), (_request, response) =>
      response.sendStatus(200),
    );
    const response = await request(app).get('/preview');
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DEV_PREVIEW_UNAVAILABLE');
  });
});

describe('authentication middleware', () => {
  it('rejects a mutation from an untrusted browser origin', async () => {
    const response = await request(createServer())
      .post('/api/v1/auth/login')
      .set('Origin', 'https://attacker.example')
      .send({ email: 'owner@example.com', password: 'password', institutionSlug: 'green-valley' });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('returns a safe structured error for malformed JSON', async () => {
    const response = await request(createServer())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{invalid-json');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('MALFORMED_JSON');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(response.text).not.toContain('SyntaxError');
  });
});

describe('tenant and permission guards', () => {
  it('allows a permission granted to the active school membership', async () => {
    const repository = createRepository();
    const app = express();
    app.get(
      '/test-guard',
      createRequireSession(repository),
      createRequireInstitution(repository),
      requirePermission('student.read'),
      (_request, response) => {
        response.status(200).json({ allowed: true });
      },
    );
    const response = await request(app)
      .get('/test-guard')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-1', 'session-1')}`)
      .set('x-institution-slug', 'green-valley');
    expect(response.status).toBe(200);
    expect(response.body.allowed).toBe(true);
  });

  it('denies a permission not granted to the active school membership', async () => {
    const repository = createRepository();
    const app = express();
    app.get(
      '/test-guard',
      createRequireSession(repository),
      createRequireInstitution(repository),
      requirePermission('payment.record'),
      (_request, response) => {
        response.status(200).json({ allowed: true });
      },
    );
    const response = await request(app)
      .get('/test-guard')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-1', 'session-1')}`)
      .set('x-institution-slug', 'green-valley');
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('fails closed when an authenticated request has no institution context', async () => {
    const repository = createRepository();
    const app = express();
    app.get(
      '/test-guard',
      createRequireSession(repository),
      createRequireInstitution(repository),
      (_request, response) => {
        response.status(200).json({ allowed: true });
      },
    );
    const response = await request(app)
      .get('/test-guard')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-1', 'session-1')}`);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INSTITUTION_CONTEXT_REQUIRED');
  });
});

describe('login rate limiter', () => {
  it('uses the configured trusted client-IP header and ignores caller-supplied X-Forwarded-For', async () => {
    const { createLoginRateLimiter } = await import('../src/modules/auth/rate-limit.js');
    const limiter = createLoginRateLimiter({
      maxPerIp: 2,
      trustedClientIpHeader: 'cf-connecting-ip',
    });
    const app = express();
    app.use(express.json());
    app.post('/login', limiter.middleware, (_request, response) =>
      response.status(200).json({ ok: true }),
    );

    const first = await request(app)
      .post('/login')
      .set('cf-connecting-ip', '203.0.113.10')
      .set('x-forwarded-for', '198.51.100.1')
      .send({ email: 'one@example.com' });
    const otherVisitor = await request(app)
      .post('/login')
      .set('cf-connecting-ip', '203.0.113.11')
      .set('x-forwarded-for', '198.51.100.1')
      .send({ email: 'two@example.com' });
    const secondFromFirstVisitor = await request(app)
      .post('/login')
      .set('cf-connecting-ip', '203.0.113.10')
      .set('x-forwarded-for', '198.51.100.2')
      .send({ email: 'three@example.com' });
    const blockedFirstVisitor = await request(app)
      .post('/login')
      .set('cf-connecting-ip', '203.0.113.10')
      .set('x-forwarded-for', '198.51.100.3')
      .send({ email: 'four@example.com' });

    expect(first.status).toBe(200);
    expect(otherVisitor.status).toBe(200);
    expect(secondFromFirstVisitor.status).toBe(200);
    expect(blockedFirstVisitor.status).toBe(429);
  });

  it('ignores malformed trusted client-IP values and does not fall back to X-Forwarded-For', async () => {
    const { createLoginRateLimiter } = await import('../src/modules/auth/rate-limit.js');
    const limiter = createLoginRateLimiter({
      maxPerIp: 1,
      trustedClientIpHeader: 'cf-connecting-ip',
    });
    const app = express();
    app.use(express.json());
    app.post('/login', limiter.middleware, (_request, response) =>
      response.status(200).json({ ok: true }),
    );

    const first = await request(app)
      .post('/login')
      .set('cf-connecting-ip', 'not-an-ip')
      .set('x-forwarded-for', '203.0.113.10')
      .send({ email: 'one@example.com' });
    const second = await request(app)
      .post('/login')
      .set('cf-connecting-ip', 'also-not-an-ip')
      .set('x-forwarded-for', '203.0.113.11')
      .send({ email: 'two@example.com' });

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(Number(second.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('rejects comma-separated trusted header lists and falls back conservatively when header is missing', async () => {
    const { createLoginRateLimiter } = await import('../src/modules/auth/rate-limit.js');
    const limiter = createLoginRateLimiter({
      maxPerIp: 1,
      trustedClientIpHeader: 'cf-connecting-ip',
    });
    const app = express();
    app.use(express.json());
    app.post('/login', limiter.middleware, (_request, response) =>
      response.status(200).json({ ok: true }),
    );

    const missing = await request(app)
      .post('/login')
      .set('x-forwarded-for', '198.51.100.1')
      .send({ email: 'one@example.com' });
    const listHeader = await request(app)
      .post('/login')
      .set('cf-connecting-ip', '198.51.100.2, 198.51.100.3')
      .set('x-forwarded-for', '198.51.100.4')
      .send({ email: 'two@example.com' });

    expect(missing.status).toBe(200);
    expect(listHeader.status).toBe(429);
  });

  it('enforces exact limit under concurrent requests across two limiter instances sharing one store', async () => {
    const { createInMemoryAccountLockoutStore, createLoginRateLimiter } =
      await import('../src/modules/auth/rate-limit.js');
    const sharedStore = createInMemoryAccountLockoutStore();
    const firstLimiter = createLoginRateLimiter({
      maxPerIp: 3,
      windowMs: 60_000,
      store: sharedStore,
    });
    const secondLimiter = createLoginRateLimiter({
      maxPerIp: 3,
      windowMs: 60_000,
      store: sharedStore,
    });
    const app1 = express();
    const app2 = express();
    app1.use(express.json());
    app2.use(express.json());
    app1.post('/login', firstLimiter.middleware, (_req, res) => res.status(200).json({ ok: true }));
    app2.post('/login', secondLimiter.middleware, (_req, res) =>
      res.status(200).json({ ok: true }),
    );

    const results = await Promise.all([
      request(app1).post('/login').send({}),
      request(app2).post('/login').send({}),
      request(app1).post('/login').send({}),
      request(app2).post('/login').send({}),
      request(app1).post('/login').send({}),
    ]);

    const okCount = results.filter((r) => r.status === 200).length;
    const limitedCount = results.filter((r) => r.status === 429).length;
    expect(okCount).toBe(3);
    expect(limitedCount).toBe(2);
  });

  it('shares rate-limit counters across separate API limiter instances', async () => {
    const { createInMemoryAccountLockoutStore, createLoginRateLimiter } =
      await import('../src/modules/auth/rate-limit.js');
    const sharedStore = createInMemoryAccountLockoutStore();
    const firstLimiter = createLoginRateLimiter({ maxPerIp: 2, store: sharedStore });
    const secondLimiter = createLoginRateLimiter({ maxPerIp: 2, store: sharedStore });
    const firstApp = express();
    const secondApp = express();
    firstApp.use(express.json());
    secondApp.use(express.json());
    firstApp.post('/login', firstLimiter.middleware, (_request, response) =>
      response.status(200).json({ ok: true }),
    );
    secondApp.post('/login', secondLimiter.middleware, (_request, response) =>
      response.status(200).json({ ok: true }),
    );

    const first = await request(firstApp).post('/login').send({ email: 'one@example.com' });
    const second = await request(secondApp).post('/login').send({ email: 'two@example.com' });
    const blocked = await request(firstApp).post('/login').send({ email: 'three@example.com' });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(blocked.status).toBe(429);
  });

  it('uses the exact DEC-041 per-IP thresholds and preserves the one-hour reset window', async () => {
    const { AUTH_RATE_LIMITS, MAX_AUTH_RATE_LIMIT_WINDOW_MS } =
      await import('../src/modules/auth/rate-limit.js');

    expect(AUTH_RATE_LIMITS.login).toEqual({
      windowMs: 15 * 60 * 1000,
      maxPerIp: 10,
    });
    expect(AUTH_RATE_LIMITS.passwordResetRequest).toEqual({
      windowMs: 60 * 60 * 1000,
      maxPerIp: 5,
    });
    expect(AUTH_RATE_LIMITS.invitationAcceptance).toEqual({
      windowMs: 15 * 60 * 1000,
      maxPerIp: 10,
    });
    expect(MAX_AUTH_RATE_LIMIT_WINDOW_MS).toBe(60 * 60 * 1000);
  });

  it('isolates per-route IP buckets while sharing the backing store', async () => {
    const { createInMemoryAccountLockoutStore, createLoginRateLimiter } =
      await import('../src/modules/auth/rate-limit.js');
    const sharedStore = createInMemoryAccountLockoutStore();
    const login = createLoginRateLimiter({
      maxPerIp: 1,
      scope: 'auth:login',
      store: sharedStore,
    });
    const reset = createLoginRateLimiter({
      maxPerIp: 1,
      scope: 'auth:password-reset-request',
      store: sharedStore,
    });
    const loginApp = express();
    const resetApp = express();
    loginApp.use(express.json());
    resetApp.use(express.json());
    loginApp.post('/route', login.middleware, (_request, response) => response.sendStatus(200));
    resetApp.post('/route', reset.middleware, (_request, response) => response.sendStatus(200));

    expect((await request(loginApp).post('/route')).status).toBe(200);
    expect((await request(resetApp).post('/route')).status).toBe(200);
    expect((await request(loginApp).post('/route')).status).toBe(429);
    expect((await request(resetApp).post('/route')).status).toBe(429);
  });

  it('blocks repeated attempts by IP and email, then expires the bucket', async () => {
    const { createLoginRateLimiter } = await import('../src/modules/auth/rate-limit.js');
    let now = 1_000;
    const limiter = createLoginRateLimiter({
      maxPerIp: 10,
      maxPerIpAndEmail: 2,
      windowMs: 5_000,
      now: () => now,
    });
    const app = express();
    app.use(express.json());
    app.post('/login', limiter.middleware, (_request, response) =>
      response.status(200).json({ ok: true }),
    );

    const first = await request(app).post('/login').send({ email: 'owner@example.com' });
    const second = await request(app).post('/login').send({ email: 'owner@example.com' });
    const blocked = await request(app).post('/login').send({ email: 'owner@example.com' });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    now += 5_001;
    const afterWindow = await request(app).post('/login').send({ email: 'owner@example.com' });
    expect(afterWindow.status).toBe(200);
  });
});

describe('invitation acceptance and own-password change', () => {
  function addCsrfHeaders<T extends { set(name: string, value: string): T }>(testRequest: T): T {
    return testRequest
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token');
  }

  it('accepts a new-user invitation without exposing the raw token or assigning membership', async () => {
    const repository = createRepository();
    const token = createInvitationToken();
    repository.acceptInvitation = vi.fn(
      async (
        tokenHash: string,
        _acceptedAt: Date,
        authenticatedUserId?: string,
        newAccount?: { fullName: string; passwordHash: string },
      ) => {
        expect(tokenHash).toBe(hashInvitationToken(token));
        expect(authenticatedUserId).toBeUndefined();
        expect(newAccount?.fullName).toBe('Invited Staff Member');
        expect(newAccount?.passwordHash).toMatch(/^\$2[aby]\$12\$/);
        return {
          status: 'accepted' as const,
          invitationId: 'invitation-1',
          institutionId: 'institution-1',
          userId: 'new-user-1',
          intendedRole: 'teacher',
          accountCreated: true,
        };
      },
    );
    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(repository));

    const response = await addCsrfHeaders(request(app).post('/auth/invitations/accept')).send({
      token,
      fullName: 'Invited Staff Member',
      newPassword: 'A-strong-invitation-password-2026!',
    });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ invitationAccepted: true, accountCreated: true });
    expect(response.text).not.toContain(token);
    expect(repository.acceptInvitation).toHaveBeenCalledOnce();
  });

  it('requires an existing account to be signed in before accepting an invitation', async () => {
    const repository = createRepository();
    const token = createInvitationToken();
    repository.acceptInvitation = vi.fn(async () => ({
      status: 'authentication_required' as const,
    }));
    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(repository));

    const response = await addCsrfHeaders(request(app).post('/auth/invitations/accept')).send({
      token,
    });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('AUTHENTICATION_REQUIRED');
    expect(repository.acceptInvitation).toHaveBeenCalledWith(
      hashInvitationToken(token),
      expect.any(Date),
      undefined,
      undefined,
    );
  });

  it('rejects a replayed invitation token', async () => {
    const repository = createRepository();
    const token = createInvitationToken();
    repository.acceptInvitation = vi.fn(async () => ({
      status: 'already_used' as const,
    }));
    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(repository));

    const response = await addCsrfHeaders(request(app).post('/auth/invitations/accept')).send({
      token,
      fullName: 'Invited Staff Member',
      newPassword: 'A-strong-invitation-password-2026!',
    });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('INVITATION_ALREADY_USED');
    expect(response.text).not.toContain(token);
  });

  it('accepts an existing-user invitation only through that user session', async () => {
    const repository = createRepository();
    const token = createInvitationToken();
    repository.acceptInvitation = vi.fn(
      async (_hash: string, _acceptedAt: Date, userId?: string) => ({
        status: 'accepted' as const,
        invitationId: 'invitation-3',
        institutionId: 'institution-1',
        userId: userId ?? 'user-1',
        intendedRole: 'accountant',
        accountCreated: false,
      }),
    );
    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(repository));
    const accessToken = signAccessToken('user-1', 'session-1');

    const response = await addCsrfHeaders(request(app).post('/auth/invitations/accept'))
      .set('Cookie', 'schoovanta_csrf=test-csrf-token; schoovanta_access=' + accessToken)
      .send({ token });

    expect(response.status).toBe(200);
    expect(repository.acceptInvitation).toHaveBeenCalledWith(
      hashInvitationToken(token),
      expect.any(Date),
      'user-1',
      undefined,
    );
  });

  it('allows a permitted staff account to change its password and revokes sessions', async () => {
    const repository = createRepository();
    repository.findPasswordChangeAccount = vi.fn(async () => ({
      id: 'user-1',
      passwordHash: await hashPassword('Correct-password-123!'),
      isActive: true,
      eligible: true,
    }));
    repository.changeOwnPassword = vi.fn(async () => true);
    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(repository));
    const accessToken = signAccessToken('user-1', 'session-1');

    const response = await addCsrfHeaders(request(app).post('/auth/password/change'))
      .set('Cookie', 'schoovanta_csrf=test-csrf-token; schoovanta_access=' + accessToken)
      .send({
        currentPassword: 'Correct-password-123!',
        newPassword: 'A-different-strong-password-2026!',
      });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ passwordUpdated: true, sessionsRevoked: true });
    expect(response.headers['set-cookie'][0]).toContain('Max-Age=0');
    expect(repository.changeOwnPassword).toHaveBeenCalledWith(
      'user-1',
      expect.stringMatching(/^\$2[aby]\$12\$/),
      expect.stringMatching(/^\$2[aby]\$12\$/),
      expect.any(Date),
    );
  });

  it('blocks accounts that are not eligible to change their own password', async () => {
    const repository = createRepository();
    repository.findPasswordChangeAccount = vi.fn(async () => ({
      id: 'user-1',
      passwordHash: await hashPassword('Correct-password-123!'),
      isActive: true,
      eligible: false,
    }));
    repository.changeOwnPassword = vi.fn(async () => true);
    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(repository));
    const accessToken = signAccessToken('user-1', 'session-1');

    const response = await addCsrfHeaders(request(app).post('/auth/password/change'))
      .set('Cookie', 'schoovanta_csrf=test-csrf-token; schoovanta_access=' + accessToken)
      .send({
        currentPassword: 'Correct-password-123!',
        newPassword: 'A-different-strong-password-2026!',
      });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('PASSWORD_CHANGE_NOT_ALLOWED');
    expect(repository.changeOwnPassword).not.toHaveBeenCalled();
  });

  it('rejects an incorrect current password without changing credentials', async () => {
    const repository = createRepository();
    repository.findPasswordChangeAccount = vi.fn(async () => ({
      id: 'user-1',
      passwordHash: await hashPassword('Correct-password-123!'),
      isActive: true,
      eligible: true,
    }));
    repository.changeOwnPassword = vi.fn(async () => true);
    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(repository));
    const accessToken = signAccessToken('user-1', 'session-1');

    const response = await addCsrfHeaders(request(app).post('/auth/password/change'))
      .set('Cookie', 'schoovanta_csrf=test-csrf-token; schoovanta_access=' + accessToken)
      .send({
        currentPassword: 'incorrect-current-password',
        newPassword: 'A-different-strong-password-2026!',
      });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('CURRENT_PASSWORD_INVALID');
    expect(repository.changeOwnPassword).not.toHaveBeenCalled();
  });

  it('rejects invalid, expired, revoked, recipient-mismatched, inactive, and missing-setup invitations', async () => {
    const cases = [
      { status: 'invalid' as const, http: 400, code: 'INVITATION_INVALID' },
      { status: 'expired' as const, http: 400, code: 'INVITATION_EXPIRED' },
      { status: 'revoked' as const, http: 400, code: 'INVITATION_REVOKED' },
      { status: 'recipient_mismatch' as const, http: 403, code: 'INVITATION_RECIPIENT_MISMATCH' },
      { status: 'account_inactive' as const, http: 403, code: 'ACCOUNT_INACTIVE' },
      { status: 'account_setup_required' as const, http: 400, code: 'ACCOUNT_SETUP_REQUIRED' },
    ];

    for (const testCase of cases) {
      const repository = createRepository();
      const token = createInvitationToken();
      repository.acceptInvitation = vi.fn(async () => ({ status: testCase.status }));
      const app = express();
      app.use(express.json());
      app.use('/auth', createAuthRouter(repository));

      const response = await addCsrfHeaders(request(app).post('/auth/invitations/accept')).send({
        token,
      });

      expect(response.status).toBe(testCase.http);
      expect(response.body.error.code).toBe(testCase.code);
      expect(response.text).not.toContain(token);
    }
  });

  it('enforces single-use invitation acceptance under concurrent attempts', async () => {
    const repository = createRepository();
    const token = createInvitationToken();
    let accepted = false;
    let createdUsers = 0;

    repository.acceptInvitation = vi.fn(async () => {
      if (accepted) {
        return { status: 'already_used' as const };
      }
      accepted = true;
      createdUsers += 1;
      return {
        status: 'accepted' as const,
        invitationId: 'invitation-concurrent-1',
        institutionId: 'institution-1',
        userId: 'new-user-concurrent-1',
        intendedRole: 'teacher',
        accountCreated: true,
      };
    });

    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(repository));

    const [r1, r2] = await Promise.all([
      addCsrfHeaders(request(app).post('/auth/invitations/accept')).send({
        token,
        fullName: 'Concurrent User',
        newPassword: 'A-strong-invitation-password-2026!',
      }),
      addCsrfHeaders(request(app).post('/auth/invitations/accept')).send({
        token,
        fullName: 'Concurrent User',
        newPassword: 'A-strong-invitation-password-2026!',
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    expect(createdUsers).toBe(1);
  });

  it('rejects unchanged password, inactive account, CAS conflict, and revoked session on password change', async () => {
    const currentHash = await hashPassword('Correct-password-123!');

    // Unchanged password
    {
      const repository = createRepository();
      repository.findPasswordChangeAccount = vi.fn(async () => ({
        id: 'user-1',
        passwordHash: currentHash,
        isActive: true,
        eligible: true,
      }));
      repository.changeOwnPassword = vi.fn(async () => true);
      const app = express();
      app.use(express.json());
      app.use('/auth', createAuthRouter(repository));
      const accessToken = signAccessToken('user-1', 'session-1');

      const response = await addCsrfHeaders(request(app).post('/auth/password/change'))
        .set('Cookie', 'schoovanta_csrf=test-csrf-token; schoovanta_access=' + accessToken)
        .send({
          currentPassword: 'Correct-password-123!',
          newPassword: 'Correct-password-123!',
        });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('PASSWORD_UNCHANGED');
      expect(repository.changeOwnPassword).not.toHaveBeenCalled();
    }

    // Inactive account
    {
      const repository = createRepository();
      repository.findPasswordChangeAccount = vi.fn(async () => ({
        id: 'user-1',
        passwordHash: currentHash,
        isActive: false,
        eligible: true,
      }));
      repository.changeOwnPassword = vi.fn(async () => true);
      const app = express();
      app.use(express.json());
      app.use('/auth', createAuthRouter(repository));
      const accessToken = signAccessToken('user-1', 'session-1');

      const response = await addCsrfHeaders(request(app).post('/auth/password/change'))
        .set('Cookie', 'schoovanta_csrf=test-csrf-token; schoovanta_access=' + accessToken)
        .send({
          currentPassword: 'Correct-password-123!',
          newPassword: 'A-different-strong-password-2026!',
        });

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('PASSWORD_CHANGE_NOT_ALLOWED');
      expect(repository.changeOwnPassword).not.toHaveBeenCalled();
    }

    // Concurrent CAS conflict
    {
      const repository = createRepository();
      repository.findPasswordChangeAccount = vi.fn(async () => ({
        id: 'user-1',
        passwordHash: currentHash,
        isActive: true,
        eligible: true,
      }));
      repository.changeOwnPassword = vi.fn(async () => false);
      const app = express();
      app.use(express.json());
      app.use('/auth', createAuthRouter(repository));
      const accessToken = signAccessToken('user-1', 'session-1');

      const response = await addCsrfHeaders(request(app).post('/auth/password/change'))
        .set('Cookie', 'schoovanta_csrf=test-csrf-token; schoovanta_access=' + accessToken)
        .send({
          currentPassword: 'Correct-password-123!',
          newPassword: 'A-different-strong-password-2026!',
        });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('PASSWORD_CHANGE_CONFLICT');
    }

    // Revoked session
    {
      const repository = createRepository();
      repository.findSessionById = vi.fn(async () => undefined);
      const app = express();
      app.use(express.json());
      app.use('/auth', createAuthRouter(repository));
      const accessToken = signAccessToken('user-1', 'session-revoked');

      const response = await addCsrfHeaders(request(app).post('/auth/password/change'))
        .set('Cookie', 'schoovanta_csrf=test-csrf-token; schoovanta_access=' + accessToken)
        .send({
          currentPassword: 'Correct-password-123!',
          newPassword: 'A-different-strong-password-2026!',
        });

      expect(response.status).toBe(401);
    }
  });
});

describe('password reset lifecycle', () => {
  it('returns the same public response for known and unknown accounts', async () => {
    const repository = createRepository();
    const sent: Array<{ email: string; name: string; token: string }> = [];
    const mailer = vi.fn(async (email: string, name: string, token: string) => {
      sent.push({ email, name, token });
    });
    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(repository, mailer));

    const known = await request(app)
      .post('/auth/password-reset/request')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({ email: 'owner@example.com' });
    const unknown = await request(app)
      .post('/auth/password-reset/request')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({ email: 'missing@example.com' });

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body).toEqual(unknown.body);
    expect(known.body.data.message).toContain('If an active account matches');
    expect(repository.createPasswordResetToken).toHaveBeenCalledOnce();
    expect(sent).toHaveLength(1);
    expect(sent[0].email).toBe('owner@example.com');
    expect(repository.createPasswordResetToken).toHaveBeenCalledWith(
      'user-1',
      expect.any(String),
      expect.any(Date),
    );
    expect(known.text).not.toContain(sent[0].token);
  });

  it('accepts a valid one-time reset token, changes the password and revokes sessions', async () => {
    const repository = createRepository();
    const app = express();
    app.use(express.json());
    app.use(
      '/auth',
      createAuthRouter(
        repository,
        vi.fn(async () => undefined),
      ),
    );

    const response = await request(app)
      .post('/auth/password-reset/confirm')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        token: 'valid-reset-token-abcdefghijklmnopqrstuvwxyz123456',
        newPassword: 'A-new-strong-password-2026!',
      });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ passwordUpdated: true, sessionsRevoked: true });
    expect(response.headers['set-cookie'][0]).toContain('Max-Age=0');
    expect(repository.completePasswordReset).toHaveBeenCalledWith(
      'reset-1',
      'user-1',
      expect.stringMatching(/^\$2[aby]\$12\$/),
      expect.any(Date),
    );
  });

  it('rejects invalid, expired or already-used reset tokens', async () => {
    const repository = createRepository();
    const app = express();
    app.use(express.json());
    app.use(
      '/auth',
      createAuthRouter(
        repository,
        vi.fn(async () => undefined),
      ),
    );

    const response = await request(app)
      .post('/auth/password-reset/confirm')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        token:
          'invalid-reset-token-abcdefghijklmnopqrstuvwxyz123456-abcdefghijklmnopqrstuvwxyz123456',
        newPassword: 'A-new-strong-password-2026!',
      });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('RESET_TOKEN_INVALID');
    expect(repository.completePasswordReset).not.toHaveBeenCalled();
  });

  it('enforces a minimum password length on reset', async () => {
    const repository = createRepository();
    const app = express();
    app.use(express.json());
    app.use(
      '/auth',
      createAuthRouter(
        repository,
        vi.fn(async () => undefined),
      ),
    );
    const response = await request(app)
      .post('/auth/password-reset/confirm')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'schoovanta_csrf=test-csrf-token')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        token: 'valid-reset-token-abcdefghijklmnopqrstuvwxyz123456',
        newPassword: 'short',
      });
    expect(response.status).toBe(400);
    expect(repository.findPasswordResetToken).not.toHaveBeenCalled();
  });
});
