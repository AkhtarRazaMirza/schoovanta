import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createAdministratorDashboardRouter } from '../src/modules/dashboard/administrator-router.js';
import type {
  AdministratorDashboardRepository,
  AdministratorDashboardSummary,
} from '../src/modules/dashboard/administrator-types.js';
import type { AuthRepository, InstitutionAuthContext } from '../src/modules/auth/types.js';
import { signAccessToken } from '../src/modules/auth/jwt.js';

const adminContext: InstitutionAuthContext = {
  id: 'admin-tenant',
  name: 'Administrator School',
  slug: 'admin-school',
  timezone: 'Asia/Kolkata',
  status: 'active',
  roles: ['school_administrator'],
  permissions: [
    'student.read',
    'staff.read',
    'class_section.read',
    'academic_session.read',
    'attendance.read.limited',
    'fee_plan.read',
    'fee_ledger.read.limited',
    'audit.read',
  ],
};
const summary: AdministratorDashboardSummary = {
  generatedAt: '2026-12-29T10:00:00.000Z',
  academicSession: {
    id: 'session-1',
    name: '2026–2027',
    startsOn: '2026-04-01',
    endsOn: '2027-03-31',
  },
  students: { total: 50 },
  staff: { active: 20 },
  academics: { classes: 8, sections: 16 },
  attendance: {
    roster: 50,
    present: 42,
    absent: 3,
    leave: 1,
    excused: 1,
    unmarked: 3,
    registers: { total: 8, submitted: 6, draft: 2, reopened: 0 },
  },
  fees: { activePlans: 4, access: 'limited_ledger' },
  recentActivity: [],
};
function createAuthRepository(context: InstitutionAuthContext): AuthRepository {
  return {
    findSessionById: vi.fn(async (sessionId: string) =>
      sessionId === 'admin-session'
        ? {
            id: sessionId,
            userId: 'admin-user',
            email: 'admin@example.test',
            fullName: 'School Administrator',
            expiresAt: new Date(Date.now() + 60_000),
            revokedAt: null,
            isActive: true,
          }
        : undefined,
    ),
    findInstitutionContext: vi.fn(async () => context),
  } as unknown as AuthRepository;
}
function createApp(context: InstitutionAuthContext, repository: AdministratorDashboardRepository) {
  const app = express();
  app.use(
    '/api/v1/school-administrator/dashboard',
    createAdministratorDashboardRouter(repository, createAuthRepository(context)),
  );
  return app;
}

describe('School Administrator dashboard API', () => {
  const getSummary = vi.fn(async () => summary);
  const repository: AdministratorDashboardRepository = { getSummary };
  beforeEach(() => getSummary.mockClear());

  it('returns a tenant-scoped monitoring summary for the School Administrator', async () => {
    const response = await request(createApp(adminContext, repository))
      .get('/api/v1/school-administrator/dashboard/overview')
      .set('Cookie', `schoovanta_access=${signAccessToken('admin-user', 'admin-session')}`)
      .set('x-institution-slug', adminContext.slug);
    expect(response.status).toBe(200);
    expect(response.body.data.students.total).toBe(50);
    expect(response.body.data.attendance.unmarked).toBe(3);
    expect(response.body.data.fees.activePlans).toBe(4);
    expect(getSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        institutionId: adminContext.id,
        permissions: adminContext.permissions,
      }),
    );
  });

  it('does not expose the administrator overview to other school roles', async () => {
    const response = await request(createApp({ ...adminContext, roles: ['principal'] }, repository))
      .get('/api/v1/school-administrator/dashboard/overview')
      .set('Cookie', `schoovanta_access=${signAccessToken('admin-user', 'admin-session')}`)
      .set('x-institution-slug', adminContext.slug);
    expect(response.status).toBe(403);
    expect(getSummary).not.toHaveBeenCalled();
  });

  it('requires an authenticated session', async () => {
    const response = await request(createApp(adminContext, repository))
      .get('/api/v1/school-administrator/dashboard/overview')
      .set('x-institution-slug', adminContext.slug);
    expect(response.status).toBe(401);
    expect(getSummary).not.toHaveBeenCalled();
  });

  it('rejects an administrator without any overview metric permissions', async () => {
    const response = await request(createApp({ ...adminContext, permissions: [] }, repository))
      .get('/api/v1/school-administrator/dashboard/overview')
      .set('Cookie', `schoovanta_access=${signAccessToken('admin-user', 'admin-session')}`)
      .set('x-institution-slug', adminContext.slug);
    expect(response.status).toBe(403);
    expect(getSummary).not.toHaveBeenCalled();
  });
});
