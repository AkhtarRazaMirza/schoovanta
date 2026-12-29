import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDashboardRouter } from '../src/modules/dashboard/router.js';
import type {
  PrincipalDashboardRepository,
  PrincipalDashboardSummary,
} from '../src/modules/dashboard/types.js';
import type { AuthRepository, InstitutionAuthContext } from '../src/modules/auth/types.js';
import { signAccessToken } from '../src/modules/auth/jwt.js';

const principalContext: InstitutionAuthContext = {
  id: 'principal-tenant',
  name: 'Principal School',
  slug: 'principal-school',
  timezone: 'Asia/Kolkata',
  status: 'active',
  roles: ['principal'],
  permissions: [
    'academic_session.read',
    'student.read',
    'staff.read',
    'class_section.read',
    'teacher_assignment.read',
    'attendance.read',
    'fee_ledger.read.limited',
    'audit.read',
  ],
};

const summary: PrincipalDashboardSummary = {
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
  sections: { total: 16 },
  attendanceTrend: [
    { date: '2026-12-23', present: 100, absent: 8, leave: 2, excused: 0, halfDay: 2 },
  ],
  todayRegisters: [
    { id: 'register-1', className: 'Class 1', sectionLabel: 'A', status: 'submitted' },
  ],
  classDistribution: [{ className: 'Class 1', students: 24 }],
};

function createAuthRepository(context: InstitutionAuthContext): AuthRepository {
  return {
    findSessionById: vi.fn(async (sessionId: string) =>
      sessionId === 'principal-session'
        ? {
            id: sessionId,
            userId: 'principal-user',
            email: 'principal@example.test',
            fullName: 'Principal',
            expiresAt: new Date(Date.now() + 60_000),
            revokedAt: null,
            isActive: true,
          }
        : undefined,
    ),
    findInstitutionContext: vi.fn(async () => context),
  } as unknown as AuthRepository;
}

function createApp(context: InstitutionAuthContext, repository: PrincipalDashboardRepository) {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/dashboard',
    createDashboardRouter(undefined, createAuthRepository(context), repository),
  );
  return app;
}

describe('Principal dashboard API', () => {
  const getSummary = vi.fn(async () => summary);
  const repository: PrincipalDashboardRepository = { getSummary };

  beforeEach(() => getSummary.mockClear());

  it('returns aggregate monitoring data for an authorized Principal', async () => {
    const app = createApp(principalContext, repository);
    const response = await request(app)
      .get('/api/v1/dashboard/principal')
      .set('Cookie', `schoovanta_access=${signAccessToken('principal-user', 'principal-session')}`)
      .set('x-institution-slug', principalContext.slug);

    expect(response.status).toBe(200);
    expect(response.body.data.students.total).toBe(120);
    expect(response.body.data.sections.total).toBe(16);
    expect(response.body.data.attendanceTrend).toHaveLength(1);
    expect(response.body.data.classDistribution[0].students).toBe(24);
    expect(getSummary).toHaveBeenCalledWith(
      expect.objectContaining({ institutionId: principalContext.id }),
    );
  });

  it('denies non-Principal roles before querying monitoring data', async () => {
    const ownerContext = { ...principalContext, roles: ['school_owner'] };
    const app = createApp(ownerContext, repository);
    const response = await request(app)
      .get('/api/v1/dashboard/principal')
      .set('Cookie', `schoovanta_access=${signAccessToken('principal-user', 'principal-session')}`)
      .set('x-institution-slug', ownerContext.slug);

    expect(response.status).toBe(403);
    expect(getSummary).not.toHaveBeenCalled();
  });

  it('fails closed when a Principal lacks any required overview permission', async () => {
    const restrictedContext = {
      ...principalContext,
      permissions: principalContext.permissions.filter(
        (permission) => permission !== 'fee_ledger.read.limited',
      ),
    };
    const app = createApp(restrictedContext, repository);
    const response = await request(app)
      .get('/api/v1/dashboard/principal')
      .set('Cookie', `schoovanta_access=${signAccessToken('principal-user', 'principal-session')}`)
      .set('x-institution-slug', restrictedContext.slug);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('DASHBOARD_PERMISSIONS_INCOMPLETE');
    expect(getSummary).not.toHaveBeenCalled();
  });

  it('requires an authenticated session', async () => {
    const app = createApp(principalContext, repository);
    const response = await request(app)
      .get('/api/v1/dashboard/principal')
      .set('x-institution-slug', principalContext.slug);

    expect(response.status).toBe(401);
    expect(getSummary).not.toHaveBeenCalled();
  });
});
