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
