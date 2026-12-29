import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDashboardRouter } from '../src/modules/dashboard/router.js';
import type {
  SchoolOwnerDashboardRepository,
  SchoolOwnerDashboardSummary,
} from '../src/modules/dashboard/types.js';
import type { AuthRepository, InstitutionAuthContext } from '../src/modules/auth/types.js';
import { signAccessToken } from '../src/modules/auth/jwt.js';

const ownerContext: InstitutionAuthContext = {
  id: 'school-owner-tenant',
  name: 'Owner School',
  slug: 'owner-school',
  timezone: 'Asia/Kolkata',
  status: 'active',
  roles: ['school_owner'],
  permissions: ['student.read', 'staff.read', 'attendance.read', 'fee_ledger.read'],
};

const principalContext: InstitutionAuthContext = {
  ...ownerContext,
  roles: ['principal'],
};

const summary: SchoolOwnerDashboardSummary = {
  academicSession: {
    id: 'active-session',
    name: '2026–2027',
    startsOn: '2026-04-01',
    endsOn: '2027-03-31',
  },
  students: { total: 120 },
  staff: { active: 14 },
  academics: { classes: 8 },
  attendance: {
    roster: 120,
    present: 104,
    absent: 8,
    leave: 3,
    excused: 1,
    unmarked: 4,
    registers: { total: 8, submitted: 6, draft: 2, reopened: 0 },
  },
  fees: {
    totalChargedPaise: 12_000_000,
    totalCollectedPaise: 8_500_000,
    outstandingPaise: 3_500_000,
  },
  recentActivity: [],
};

function createAuthRepository(context: InstitutionAuthContext): AuthRepository {
  return {
    findSessionById: vi.fn(async (sessionId: string) =>
      sessionId === 'owner-session'
        ? {
            id: sessionId,
            userId: 'owner-user',
            email: 'owner@example.test',
            fullName: 'School Owner',
            expiresAt: new Date(Date.now() + 60_000),
            revokedAt: null,
            isActive: true,
          }
        : undefined,
    ),
    findInstitutionContext: vi.fn(async () => context),
  } as unknown as AuthRepository;
}

function createApp(context: InstitutionAuthContext, repository: SchoolOwnerDashboardRepository) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/dashboard', createDashboardRouter(repository, createAuthRepository(context)));
  return app;
}

describe('School Owner dashboard API', () => {
  const getSummary = vi.fn(async () => summary);
  const repository: SchoolOwnerDashboardRepository = { getSummary };

  beforeEach(() => getSummary.mockClear());

  it('returns the tenant-scoped summary for an authenticated School Owner', async () => {
    const app = createApp(ownerContext, repository);
    const response = await request(app)
      .get('/api/v1/dashboard/school-owner')
      .set('Cookie', `schoovanta_access=${signAccessToken('owner-user', 'owner-session')}`)
      .set('x-institution-slug', ownerContext.slug);

    expect(response.status).toBe(200);
    expect(response.body.data.students.total).toBe(120);
    expect(response.body.data.attendance.unmarked).toBe(4);
    expect(response.body.data.fees.outstandingPaise).toBe(3_500_000);
    expect(getSummary).toHaveBeenCalledWith(
      expect.objectContaining({ institutionId: ownerContext.id }),
    );
  });

  it('denies non-owner school roles', async () => {
    const app = createApp(principalContext, repository);
    const response = await request(app)
      .get('/api/v1/dashboard/school-owner')
      .set('Cookie', `schoovanta_access=${signAccessToken('owner-user', 'owner-session')}`)
      .set('x-institution-slug', principalContext.slug);

    expect(response.status).toBe(403);
    expect(getSummary).not.toHaveBeenCalled();
  });

  it('denies an owner whose required overview permissions are incomplete', async () => {
    const incompleteContext = {
      ...ownerContext,
      permissions: ['student.read', 'staff.read'],
    };
    const app = createApp(incompleteContext, repository);
    const response = await request(app)
      .get('/api/v1/dashboard/school-owner')
      .set('Cookie', `schoovanta_access=${signAccessToken('owner-user', 'owner-session')}`)
      .set('x-institution-slug', incompleteContext.slug);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('DASHBOARD_PERMISSIONS_INCOMPLETE');
    expect(getSummary).not.toHaveBeenCalled();
  });

  it('requires an authenticated session', async () => {
    const app = createApp(ownerContext, repository);
    const response = await request(app)
      .get('/api/v1/dashboard/school-owner')
      .set('x-institution-slug', ownerContext.slug);

    expect(response.status).toBe(401);
    expect(getSummary).not.toHaveBeenCalled();
  });
});
