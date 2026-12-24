import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import type { AuthRepository } from '../src/modules/auth/types.js';
import { createInstitutionsRouter } from '../src/modules/institutions/router.js';
import type { InstitutionsRepository } from '../src/modules/institutions/types.js';
import { createSchoolRouter } from '../src/modules/school/router.js';
import type { SchoolRepository } from '../src/modules/school/types.js';

function createAuthRepo(
  options: {
    roles?: string[];
    permissions?: string[];
    status?: 'active' | 'onboarding_pending' | 'restricted';
  } = {},
): AuthRepository {
  const roles = options.roles ?? ['school_owner'];
  const permissions = options.permissions ?? ['institution.read', 'institution.update'];
  const status = options.status ?? 'active';

  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async () => ({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'School A',
      slug: 'school-a',
      timezone: 'Asia/Kolkata',
      status,
      roles,
      permissions,
    })),
    findSession: vi.fn(async () => undefined),
    findSessionById: vi.fn(async () => ({
      id: 'sess-1',
      userId: 'user-1',
      activeInstitutionId: '11111111-1111-4111-8111-111111111111',
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: null,
      email: 'owner@school.test',
      fullName: 'Owner',
      isActive: true,
    })),
    createSession: vi.fn(async () => 'sess-1'),
    revokeSession: vi.fn(async () => undefined),
    createPasswordResetToken: vi.fn(async () => undefined),
    findPasswordResetToken: vi.fn(async () => undefined),
    completePasswordReset: vi.fn(async () => false),
  };
}

function createSchoolRepo(): SchoolRepository {
  return {
    getInstitutionWorkspace: vi.fn(async () => ({
      institution: {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'School A',
        slug: 'school-a',
        status: 'active',
        timezone: 'Asia/Kolkata',
        locale: 'en-IN',
        currency: 'INR',
      },
      settings: {
        attendancePolicy: {
          markingWindow: { opensAt: '08:00', closesAt: '10:30' },
          lateCutoff: '08:30',
          holidays: { weekdays: [0], dates: [] },
          leaveStatuses: ['sick', 'casual'],
          excusedEnabled: true,
          halfDayEnabled: true,
        },
        calendarPolicy: {
          workingDays: [1, 2, 3, 4, 5, 6],
          holidays: [],
        },
      },
    })),
    updateInstitutionSettings: vi.fn(async (input) => ({
      institution: {
        id: input.institutionId,
        name: input.name ?? 'School A',
        slug: 'school-a',
        status: 'active',
        timezone: input.timezone ?? 'Asia/Kolkata',
        locale: input.locale ?? 'en-IN',
        currency: input.currency ?? 'INR',
      },
      settings: {
        attendancePolicy: input.attendancePolicy ?? {},
        calendarPolicy: input.calendarPolicy ?? {},
      },
    })),
    createAcademicSession: vi.fn(),
    listAcademicSessions: vi.fn(async () => []),
    listClasses: vi.fn(async () => []),
    createClass: vi.fn(),
    createClassOffering: vi.fn(),
    listSections: vi.fn(async () => []),
    createSection: vi.fn(),
  } as unknown as SchoolRepository;
}

function createInstitutionsRepo(): InstitutionsRepository {
  return {
    listMemberships: vi.fn(async () => []),
    createOnboardingInstitution: vi.fn(),
    listMyWorkspaces: vi.fn(async () => []),
    getOnboardingStatus: vi.fn(async () => ({
      institution: {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Onboarding School',
        slug: 'onboarding-school',
        status: 'onboarding_pending',
        timezone: 'Asia/Kolkata',
        locale: 'en-IN',
        currency: 'INR',
      },
      mySeatStatus: 'active' as const,
      seats: [
        { seatNumber: 1, status: 'active' as const },
        { seatNumber: 2, status: 'pending' as const },
      ],
    })),
    getRecoveryStatus: vi.fn(async () => undefined),
    createRecoveryOwnerInvitation: vi.fn(),
    updateMembershipStatus: vi.fn(),
  };
}

describe('Day 8 — Institution Settings & Onboarding Unit Tests', () => {
  const token = signAccessToken('user-1', 'sess-1');

  it('rejects unauthenticated requests to GET /school/institution and PATCH /school/settings', async () => {
    const app = express();
    app.use(express.json());
    app.use('/school', createSchoolRouter(createSchoolRepo(), createAuthRepo()));

    const getRes = await request(app).get('/school/institution');
    expect(getRes.status).toBe(401);

    const patchRes = await request(app).patch('/school/settings').send({ name: 'New Name' });
    expect(patchRes.status).toBe(401);
  });

  it('rejects roles without institution.read or institution.update (e.g. teacher / accountant)', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/school',
      createSchoolRouter(
        createSchoolRepo(),
        createAuthRepo({ roles: ['teacher'], permissions: [] }),
      ),
    );

    const getRes = await request(app)
      .get('/school/institution')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(getRes.status).toBe(403);

    const patchRes = await request(app)
      .patch('/school/settings')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ attendancePolicy: { excusedEnabled: false } });
    expect(patchRes.status).toBe(403);
  });

  it('enforces limited settings authority for principal and school_administrator vs full authority for school_owner', async () => {
    const schoolRepo = createSchoolRepo();

    const principalApp = express();
    principalApp.use(express.json());
    principalApp.use(
      '/school',
      createSchoolRouter(
        schoolRepo,
        createAuthRepo({
          roles: ['principal'],
          permissions: ['institution.read', 'institution.update'],
        }),
      ),
    );

    // Principal cannot change institution identity or regional settings
    const deniedName = await request(principalApp)
      .patch('/school/settings')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ name: 'Hijacked Name' });
    expect(deniedName.status).toBe(403);
    expect(deniedName.body.error.code).toBe('INSUFFICIENT_ROLE_AUTHORITY');

    const deniedCurrency = await request(principalApp)
      .patch('/school/settings')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ currency: 'USD' });
    expect(deniedCurrency.status).toBe(403);
    expect(deniedCurrency.body.error.code).toBe('INSUFFICIENT_ROLE_AUTHORITY');

    // Principal CAN update attendancePolicy and calendarPolicy
    const allowedPolicy = await request(principalApp)
      .patch('/school/settings')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({
        attendancePolicy: { excusedEnabled: false },
        calendarPolicy: { workingDays: [1, 2, 3, 4, 5] },
      });
    expect(allowedPolicy.status).toBe(200);

    // School Administrator has the same limited authority as Principal.
    const administratorApp = express();
    administratorApp.use(express.json());
    administratorApp.use(
      '/school',
      createSchoolRouter(
        schoolRepo,
        createAuthRepo({
          roles: ['school_administrator'],
          permissions: ['institution.read', 'institution.update'],
        }),
      ),
    );

    const administratorDenied = await request(administratorApp)
      .patch('/school/settings')
      .set('Cookie', 'schoovanta_access=' + token)
      .set('x-institution-slug', 'school-a')
      .send({ timezone: 'Europe/London' });
    expect(administratorDenied.status).toBe(403);
    expect(administratorDenied.body.error.code).toBe('INSUFFICIENT_ROLE_AUTHORITY');

    const administratorAllowed = await request(administratorApp)
      .patch('/school/settings')
      .set('Cookie', 'schoovanta_access=' + token)
      .set('x-institution-slug', 'school-a')
      .send({ attendancePolicy: { halfDayEnabled: false } });
    expect(administratorAllowed.status).toBe(200);

    // School Owner can update all fields
    const ownerApp = express();
    ownerApp.use(express.json());
    ownerApp.use('/school', createSchoolRouter(schoolRepo, createAuthRepo()));

    const ownerPatch = await request(ownerApp)
      .patch('/school/settings')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({
        name: 'Updated School',
        timezone: 'Asia/Kolkata',
        locale: 'en-IN',
        currency: 'USD',
      });
    expect(ownerPatch.status).toBe(200);
    expect(ownerPatch.body.data.institution.currency).toBe('USD');
  });

  it('rejects invalid timezone, locale, currency, attendancePolicy, unsupported fields, and empty bodies with field-level details', async () => {
    const schoolRepo = createSchoolRepo();
    const app = express();
    app.use(express.json());
    app.use('/school', createSchoolRouter(schoolRepo, createAuthRepo()));

    const badPayloads: Array<{ body: Record<string, unknown>; expectedField?: string }> = [
      { body: {}, expectedField: undefined },
      { body: { timezone: 'Mars/Olympus_Mons' }, expectedField: 'timezone' },
      { body: { locale: 'xx_YY_123' }, expectedField: 'locale' },
      { body: { currency: 'inr' }, expectedField: 'currency' },
      { body: { currency: 'ZZZ' }, expectedField: 'currency' },
      { body: { slug: 'cannot-change-slug' } },
      {
        body: { attendancePolicy: { markingWindow: { opensAt: '99:99', closesAt: '10:00' } } },
      },
      {
        body: { attendancePolicy: { markingWindow: { opensAt: '11:00', closesAt: '09:00' } } },
      },
      {
        body: { attendancePolicy: { holidays: { weekdays: [0, 0] } } },
      },
      {
        body: { calendarPolicy: { workingDays: [1, 1, 2] } },
      },
    ];

    for (const item of badPayloads) {
      const res = await request(app)
        .patch('/school/settings')
        .set('Cookie', `schoovanta_access=${token}`)
        .set('x-institution-slug', 'school-a')
        .send(item.body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
      expect(res.body.error.details.length).toBeGreaterThan(0);
    }

    expect(schoolRepo.updateInstitutionSettings).not.toHaveBeenCalled();
  });

  it('allows read-only onboarding status and rejects onboarding profile mutations', async () => {
    const instRepo = createInstitutionsRepo();
    const app = express();
    app.use(express.json());
    app.use(
      '/institutions',
      createInstitutionsRouter(
        instRepo,
        createAuthRepo({ status: 'onboarding_pending', permissions: [] }),
      ),
    );

    const getRes = await request(app)
      .get('/institutions/current/onboarding')
      .set('Cookie', 'schoovanta_access=' + token)
      .set('x-institution-slug', 'onboarding-school');
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.institution.timezone).toBe('Asia/Kolkata');
    expect(getRes.body.data.institution.locale).toBe('en-IN');
    expect(getRes.body.data.institution.currency).toBe('INR');
    expect(getRes.body.data.seats).toHaveLength(2);

    const patchRes = await request(app)
      .patch('/institutions/current/onboarding')
      .set('Cookie', 'schoovanta_access=' + token)
      .set('x-institution-slug', 'onboarding-school')
      .send({ name: 'Attempted Change' });
    expect(patchRes.status).toBe(404);
  });
});
