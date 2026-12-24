import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import type { AuthRepository, InstitutionAuthContext } from '../src/modules/auth/types.js';
import { createInstitutionsRouter } from '../src/modules/institutions/router.js';
import type { InstitutionsRepository } from '../src/modules/institutions/types.js';

const institutionId = '11111111-1111-4111-8111-111111111111';
const membershipId = '22222222-2222-4222-8222-222222222222';

function createAuthRepo(userId: string, roles: string[], permissions: string[]): AuthRepository {
  const context: InstitutionAuthContext = {
    id: institutionId,
    name: 'Day 11 School',
    slug: 'day-11-school',
    timezone: 'Asia/Kolkata',
    status: 'active',
    roles,
    permissions,
  };
  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async () => context),
    findInstitutionContextById: vi.fn(async () => context),
    setSessionActiveInstitution: vi.fn(async () => context),
    findSession: vi.fn(async () => undefined),
    findSessionById: vi.fn(async (sessionId: string) => ({
      id: sessionId,
      userId,
      activeInstitutionId: institutionId,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      email: userId + '@school.test',
      fullName: userId,
      isActive: true,
    })),
    createSession: vi.fn(async () => 'session-1'),
    revokeSession: vi.fn(async () => undefined),
    createPasswordResetToken: vi.fn(async () => undefined),
    findPasswordResetToken: vi.fn(async () => undefined),
    completePasswordReset: vi.fn(async () => false),
  };
}

function createInstitutionsRepo(): InstitutionsRepository {
  return {
    listMemberships: vi.fn(async () => [
      {
        id: membershipId,
        userId: 'teacher-user',
        email: 'teacher@school.test',
        fullName: 'Teacher User',
        status: 'active',
        joinedAt: new Date('2026-06-01T00:00:00.000Z'),
        roles: ['teacher'],
      },
    ]),
    createOnboardingInstitution: vi.fn(),
    listMyWorkspaces: vi.fn(async () => []),
    getOnboardingStatus: vi.fn(async () => undefined),
    getRecoveryStatus: vi.fn(async () => undefined),
    createRecoveryOwnerInvitation: vi.fn(),
    updateMembershipStatus: vi.fn(async (input) => ({
      ok: true as const,
      membershipStatus:
        input.action === 'suspend' ? 'suspended' : input.action === 'revoke' ? 'revoked' : 'active',
      institutionStatus: 'active',
    })),
  };
}

describe('Day 11 membership API permission separation', () => {
  it('allows membership.read to principals but denies status changes without membership.status.manage', async () => {
    const authRepo = createAuthRepo('principal-user', ['principal'], ['membership.read']);
    const institutionsRepo = createInstitutionsRepo();
    const app = express();
    app.use(express.json());
    app.use('/api/v1/institutions', createInstitutionsRouter(institutionsRepo, authRepo));
    const cookie = `schoovanta_access=${signAccessToken('principal-user', 'principal-session')}`;

    const listed = await request(app)
      .get('/api/v1/institutions/memberships')
      .set('Cookie', cookie)
      .set('x-institution-slug', 'day-11-school');
    expect(listed.status).toBe(200);
    expect(listed.body.data[0]).toMatchObject({ id: membershipId, status: 'active' });
    expect(institutionsRepo.listMemberships).toHaveBeenCalledWith(institutionId);

    const denied = await request(app)
      .post(`/api/v1/institutions/memberships/${membershipId}/status`)
      .set('Cookie', cookie)
      .set('x-institution-slug', 'day-11-school')
      .send({ action: 'suspend', reason: 'Staff access review' });
    expect(denied.status).toBe(403);
    expect(institutionsRepo.updateMembershipStatus).not.toHaveBeenCalled();
  });

  it('requires separate owner permissions for suspension/reactivation and permanent revocation', async () => {
    const authRepo = createAuthRepo(
      'owner-user',
      ['school_owner'],
      ['membership.read', 'membership.status.manage', 'membership.revoke'],
    );
    const institutionsRepo = createInstitutionsRepo();
    const app = express();
    app.use(express.json());
    app.use('/api/v1/institutions', createInstitutionsRouter(institutionsRepo, authRepo));
    const cookie = `schoovanta_access=${signAccessToken('owner-user', 'owner-session')}`;

    const suspended = await request(app)
      .post(`/api/v1/institutions/memberships/${membershipId}/status`)
      .set('Cookie', cookie)
      .set('x-institution-slug', 'day-11-school')
      .send({ action: 'suspend', reason: 'Staff access review' });
    expect(suspended.status).toBe(200);
    expect(institutionsRepo.updateMembershipStatus).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'suspend', institutionId }),
    );

    const revoked = await request(app)
      .post(`/api/v1/institutions/memberships/${membershipId}/status`)
      .set('Cookie', cookie)
      .set('x-institution-slug', 'day-11-school')
      .send({ action: 'revoke', reason: 'Employment ended permanently' });
    expect(revoked.status).toBe(200);
    expect(institutionsRepo.updateMembershipStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'revoke', institutionId }),
    );
  });
});
