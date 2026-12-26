import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import { createRequireInstitution, createRequireSession } from '../src/modules/auth/middleware.js';
import { createAuthRouter } from '../src/modules/auth/router.js';
import type { AuthRepository } from '../src/modules/auth/types.js';
import {
  createInstitutionsRouter,
  createPlatformInstitutionsRouter,
} from '../src/modules/institutions/router.js';
import type { InstitutionsRepository } from '../src/modules/institutions/types.js';
import {
  computeTotpAtStep,
  decryptWithKeyRing,
  encryptWithKeyRing,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  verifyTotpCode,
} from '../src/modules/platform/crypto.js';
import { createPlatformRouter } from '../src/modules/platform/router.js';
import type { PlatformRepository } from '../src/modules/platform/types.js';

function addCsrf<T extends { set(name: string, value: string): T }>(req: T, accessJwt?: string): T {
  const cookie = accessJwt
    ? `schoovanta_csrf=csrf-tok; schoovanta_access=${accessJwt}`
    : 'schoovanta_csrf=csrf-tok';
  return req
    .set('Origin', 'http://localhost:3000')
    .set('Cookie', cookie)
    .set('x-csrf-token', 'csrf-tok');
}

function createAuthRepoMock(overrides: Partial<AuthRepository> = {}): AuthRepository {
  return {
    findUserByEmail: vi.fn(async () => ({
      id: 'user-1',
      email: 'owner@school.test',
      fullName: 'School Owner',
      passwordHash: '$2b$12$invalid',
      isActive: true,
    })),
    findInstitutionContext: vi.fn(async () => undefined),
    findInstitutionContextById: vi.fn(async () => undefined),
    setSessionActiveInstitution: vi.fn(async () => undefined),
    findSession: vi.fn(async () => undefined),
    findSessionById: vi.fn(async () => ({
      id: 'sess-1',
      userId: 'user-1',
      activeInstitutionId: null,
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: null,
      email: 'owner@school.test',
      fullName: 'School Owner',
      isActive: true,
    })),
    createSession: vi.fn(async () => 'sess-1'),
    revokeSession: vi.fn(async () => undefined),
    createPasswordResetToken: vi.fn(async () => undefined),
    findPasswordResetToken: vi.fn(async () => undefined),
    completePasswordReset: vi.fn(async () => false),
    ...overrides,
  };
}

describe('Day 5 Platform TOTP, Key Versioning & Outbox Controls', () => {
  it('supports AES-256-GCM key versioning & rotation and RFC 6238 TOTP ±1 step skew', () => {
    process.env.TOTP_ENCRYPTION_KEYS_JSON = JSON.stringify({
      activeVersion: 'v1',
      keys: { v1: 'secret-key-material-v1-32-chars-minimum' },
    });
    const secret = generateTotpSecret();
    const blobV1 = encryptWithKeyRing(secret, 'totp:user-1', 'TOTP_ENCRYPTION_KEYS_JSON');
    expect(blobV1.keyVersion).toBe('v1');

    // Rotate active key to v2 while keeping v1 for decryption
    process.env.TOTP_ENCRYPTION_KEYS_JSON = JSON.stringify({
      activeVersion: 'v2',
      keys: {
        v1: 'secret-key-material-v1-32-chars-minimum',
        v2: 'secret-key-material-v2-32-chars-minimum',
      },
    });
    expect(decryptWithKeyRing(blobV1, 'totp:user-1', 'TOTP_ENCRYPTION_KEYS_JSON')).toBe(secret);

    const nowMs = 1_700_000_000_000;
    const step = Math.floor(nowMs / 1000 / 30);
    const prevCode = computeTotpAtStep(secret, step - 1);
    const verified = verifyTotpCode(secret, prevCode, nowMs);
    expect(verified).toEqual({ valid: true, matchedStep: step - 1 });

    const codes = generateBackupCodes();
    expect(codes).toHaveLength(10);
    expect(hashBackupCode(codes[0]!)).toHaveLength(64);
    delete process.env.TOTP_ENCRYPTION_KEYS_JSON;
  });

  it('allows Platform Owner MFA enrolment and keeps fresh-MFA operations protected', async () => {
    const authRepo = createAuthRepoMock();
    const platformRepo: PlatformRepository = {
      hasPlatformRole: vi.fn(async (_uid, role) => role === 'platform_owner'),
      findUserEmail: vi.fn(async () => 'owner@platform.test'),
      findTotpFactorByStatus: vi.fn(async () => undefined),
      createPendingTotpFactor: vi.fn(async () => ({ id: 'factor-1' })),
      activatePendingTotpFactor: vi.fn(async () => true),
      createActionMfaChallenge: vi.fn(async () => ({
        challengeId: '11111111-1111-4111-8111-111111111111',
      })),
      consumeMfaChallenge: vi.fn(async () => true),
      consumeBackupCode: vi.fn(async () => true),
      regenerateBackupCodes: vi.fn(async () => ({ ok: true as const, notificationId: 'n1' })),
      resetTotpForManualRecovery: vi.fn(async () => undefined),
      listSecurityNotifications: vi.fn(async () => []),
      requestManualNotificationRetry: vi.fn(async () => 'delivery_unknown' as const),
      reconcileOutboxDeliveryUnknown: vi.fn(async () => true),
    };

    process.env.TOTP_ENCRYPTION_KEYS_JSON = JSON.stringify({
      activeVersion: 'v1',
      keys: { v1: 'secret-key-material-v1-32-chars-minimum' },
    });
    const app = express();
    app.use(express.json());
    app.use('/platform', createPlatformRouter(platformRepo, authRepo));
    const token = signAccessToken('user-1', 'sess-1');

    const statusBeforeEnrollment = await request(app)
      .get('/platform/mfa/totp/status')
      .set('Cookie', `schoovanta_access=${token}`);
    expect(statusBeforeEnrollment.status).toBe(200);
    expect(statusBeforeEnrollment.body.data).toEqual({ enrolled: false, enrollmentPending: false });

    const enroll = await addCsrf(request(app).post('/platform/mfa/totp/enroll'), token).send({});
    expect(enroll.status).toBe(200);
    expect(enroll.body.data.factorId).toBe('factor-1');

    const challengeBeforeEnrollment = await addCsrf(
      request(app).post('/platform/mfa/challenges'),
      token,
    ).send({ action: 'platform.test', code: '123456' });
    expect(challengeBeforeEnrollment.status).toBe(403);
    expect(challengeBeforeEnrollment.body.error.code).toBe('TOTP_NOT_ENROLLED');

    // Now simulate Platform Owner attempting manual retry on a delivery_unknown notification.
    (platformRepo.hasPlatformRole as ReturnType<typeof vi.fn>).mockImplementation(
      async (_uid, role) => role === 'platform_owner',
    );
    (platformRepo.findTotpFactorByStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'factor-1',
      userId: 'user-1',
      status: 'active',
      keyVersion: 'v1',
      encryptedSecret: 'ciphertext',
      iv: 'iv',
      authTag: 'tag',
      lastVerifiedStep: 1,
    });
    const statusAfterEnrollment = await request(app)
      .get('/platform/mfa/totp/status')
      .set('Cookie', `schoovanta_access=${token}`);
    expect(statusAfterEnrollment.status).toBe(200);
    expect(statusAfterEnrollment.body.data).toEqual({ enrolled: true, enrollmentPending: true });

    const retryUnknown = await addCsrf(
      request(app).post('/platform/notifications/22222222-2222-4222-8222-222222222222/retry'),
      token,
    ).send({ challengeId: '11111111-1111-4111-8111-111111111111' });
    expect(retryUnknown.status).toBe(409);
    expect(retryUnknown.body.error.code).toBe('OUTBOX_DELIVERY_UNKNOWN_REQUIRES_RECONCILIATION');
    delete process.env.TOTP_ENCRYPTION_KEYS_JSON;
  });

  it('rejects identical owner emails and missing fresh MFA on POST /platform/institutions', async () => {
    const authRepo = createAuthRepoMock();
    const instRepo: InstitutionsRepository = {
      listMemberships: vi.fn(async () => []),
      createOnboardingInstitution: vi.fn(async () => ({
        ok: true as const,
        institutionId: 'inst-1',
        invitationIds: ['inv-1', 'inv-2'] as [string, string],
      })),
      listMyWorkspaces: vi.fn(async () => []),
      getOnboardingStatus: vi.fn(async () => undefined),
      getRecoveryStatus: vi.fn(async () => undefined),
      createRecoveryOwnerInvitation: vi.fn(async () => ({
        ok: true as const,
        invitationId: 'inv-3',
      })),
      updateMembershipStatus: vi.fn(async () => ({
        ok: true as const,
        institutionStatus: 'restricted',
        membershipStatus: 'revoked',
      })),
    };
    const platformRepo: PlatformRepository = {
      hasPlatformRole: vi.fn(async () => true),
      hasPlatformPermission: vi.fn(async () => true),
      findUserEmail: vi.fn(async () => 'owner@platform.test'),
      findTotpFactorByStatus: vi.fn(async (_userId, status) =>
        status === 'active'
          ? {
              id: 'f1',
              userId: 'user-1',
              status: 'active' as const,
              keyVersion: 'v1',
              encryptedSecret: 'ciphertext',
              iv: 'iv',
              authTag: 'tag',
              lastVerifiedStep: 1,
            }
          : undefined,
      ),
      createPendingTotpFactor: vi.fn(async () => ({ id: 'f1' })),
      activatePendingTotpFactor: vi.fn(async () => true),
      createActionMfaChallenge: vi.fn(async () => undefined),
      consumeMfaChallenge: vi.fn(async () => true),
      consumeBackupCode: vi.fn(async () => true),
      regenerateBackupCodes: vi.fn(async () => ({ ok: true as const, notificationId: 'n1' })),
      resetTotpForManualRecovery: vi.fn(async () => undefined),
      listSecurityNotifications: vi.fn(async () => []),
      requestManualNotificationRetry: vi.fn(async () => 'scheduled' as const),
      reconcileOutboxDeliveryUnknown: vi.fn(async () => true),
    };

    const app = express();
    app.use(express.json());
    app.use(
      '/platform/institutions',
      createPlatformInstitutionsRouter(instRepo, platformRepo, authRepo),
    );
    const token = signAccessToken('user-1', 'sess-1');

    // Missing challengeId -> 403 FRESH_MFA_REQUIRED
    const missingMfa = await addCsrf(request(app).post('/platform/institutions'), token).send({
      name: 'New School',
      slug: 'new-school',
      ownerEmails: ['a@school.test', 'b@school.test'],
      confirmed: true,
    });
    expect(missingMfa.status).toBe(403);
    expect(missingMfa.body.error.code).toBe('FRESH_MFA_REQUIRED');

    // Identical owner emails -> 400 IDENTICAL_OWNER_EMAILS
    const identicalEmails = await addCsrf(request(app).post('/platform/institutions'), token).send({
      name: 'New School',
      slug: 'new-school',
      ownerEmails: ['Same@School.Test', 'same@school.test'],
      challengeId: '11111111-1111-4111-8111-111111111111',
      confirmed: true,
    });
    expect(identicalEmails.status).toBe(400);
    expect(identicalEmails.body.error.code).toBe('IDENTICAL_OWNER_EMAILS');

    const singleOwner = await addCsrf(request(app).post('/platform/institutions'), token).send({
      name: 'Single Owner School',
      slug: 'single-owner-school',
      ownerEmails: ['first@school.test'],
      challengeId: '11111111-1111-4111-8111-111111111111',
      confirmed: true,
    });
    expect(singleOwner.status).toBe(201);
    expect(singleOwner.body.data.invitationCount).toBe(1);
    expect(instRepo.createOnboardingInstitution).toHaveBeenCalledWith(
      expect.objectContaining({
        invitations: [expect.objectContaining({ email: 'first@school.test' })],
      }),
    );
  });
});

describe('Day 5 DEC-059 Global Login, Workspace Selection & DEC-042/044 Allow/Deny Matrix', () => {
  it('supports global login without institutionSlug, binds active institution, and blocks operational routes in restricted/onboarding_pending modes', async () => {
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const pwHash = await hashPassword('Strong-Global-Password-2026!');
    const authRepo = createAuthRepoMock({
      findUserByEmail: vi.fn(async () => ({
        id: 'user-1',
        email: 'owner@school.test',
        fullName: 'School Owner',
        passwordHash: pwHash,
        isActive: true,
      })),
      findSessionById: vi.fn(async () => ({
        id: 'sess-1',
        userId: 'user-1',
        activeInstitutionId: '33333333-3333-4333-8333-333333333333',
        expiresAt: new Date(Date.now() + 3600_000),
        revokedAt: null,
        email: 'owner@school.test',
        fullName: 'School Owner',
        isActive: true,
      })),
      findInstitutionContextById: vi.fn(async () => ({
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Pending School',
        slug: 'pending-school',
        timezone: 'Asia/Kolkata',
        status: 'restricted' as const,
        roles: ['school_owner'],
        permissions: ['student.read'],
      })),
      setSessionActiveInstitution: vi.fn(async () => ({
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Pending School',
        slug: 'pending-school',
        timezone: 'Asia/Kolkata',
        status: 'restricted' as const,
        roles: ['school_owner'],
        permissions: ['student.read'],
      })),
    });

    const instRepo: InstitutionsRepository = {
      listMemberships: vi.fn(async () => []),
      createOnboardingInstitution: vi.fn(async () => ({
        ok: true as const,
        institutionId: '33333333-3333-4333-8333-333333333333',
        invitationIds: ['inv-1', 'inv-2'] as [string, string],
      })),
      listMyWorkspaces: vi.fn(async () => [
        {
          id: '33333333-3333-4333-8333-333333333333',
          name: 'Pending School',
          slug: 'pending-school',
          status: 'restricted' as const,
          workspaceMode: 'restricted' as const,
        },
      ]),
      getOnboardingStatus: vi.fn(async () => undefined),
      getRecoveryStatus: vi.fn(async () => ({
        institution: {
          id: '33333333-3333-4333-8333-333333333333',
          name: 'Pending School',
          slug: 'pending-school',
          status: 'restricted',
        },
        replacementInvitationStatus: 'pending' as const,
      })),
      createRecoveryOwnerInvitation: vi.fn(async () => ({
        ok: true as const,
        invitationId: 'inv-3',
      })),
      updateMembershipStatus: vi.fn(async () => ({
        ok: true as const,
        institutionStatus: 'restricted',
        membershipStatus: 'revoked',
      })),
    };

    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter(authRepo));
    app.use('/institutions', createInstitutionsRouter(instRepo, authRepo));
    app.get(
      '/operational/students',
      createRequireSession(authRepo),
      createRequireInstitution(authRepo),
      (_req, res) => res.json({ ok: true }),
    );

    // 1. Global login succeeds without institutionSlug
    const loginRes = await addCsrf(request(app).post('/auth/login')).send({
      email: 'owner@school.test',
      password: 'Strong-Global-Password-2026!',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.institution).toBeNull();

    const token = signAccessToken('user-1', 'sess-1');

    // 2. Workspace selection binds session
    const selectRes = await addCsrf(request(app).post('/auth/active-institution'), token).send({
      institutionId: '33333333-3333-4333-8333-333333333333',
    });
    expect(selectRes.status).toBe(200);

    // 3. Operational route is DENIED (403 INSTITUTION_RESTRICTED)
    const opsRes = await request(app)
      .get('/operational/students')
      .set('Cookie', `schoovanta_access=${token}`);
    expect(opsRes.status).toBe(403);
    expect(opsRes.body.error.code).toBe('INSTITUTION_RESTRICTED');

    // 4. DEC-044 / DEC-045 recovery status route is ALLOWED
    const recoveryRes = await request(app)
      .get('/institutions/current/recovery')
      .set('Cookie', `schoovanta_access=${token}`);
    expect(recoveryRes.status).toBe(200);
    expect(recoveryRes.body.data.replacementInvitationStatus).toBe('pending');
  });
});
