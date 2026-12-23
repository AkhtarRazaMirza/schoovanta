import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import type { AuthRepository } from '../src/modules/auth/types.js';
import { isValidAcademicYearRange } from '../src/modules/school/academic-session-validation.js';
import { createSchoolRouter } from '../src/modules/school/router.js';
import type { AcademicSessionRecord, SchoolRepository } from '../src/modules/school/types.js';

function createAuthRepo(
  options: {
    institutionId?: string;
    slug?: string;
    permissions?: string[];
  } = {},
): AuthRepository {
  const institutionId = options.institutionId ?? '11111111-1111-4111-8111-111111111111';
  const slug = options.slug ?? 'school-a';
  const permissions = options.permissions ?? ['academic_session.read', 'academic_session.manage'];

  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async (_userId, requestedSlug) => {
      if (requestedSlug && requestedSlug !== slug) {
        return {
          id: institutionId,
          name: 'School A',
          slug,
          timezone: 'Asia/Kolkata',
          status: 'active' as const,
          roles: ['school_owner'],
          permissions,
        };
      }
      return {
        id: institutionId,
        name: 'School A',
        slug,
        timezone: 'Asia/Kolkata',
        status: 'active' as const,
        roles: ['school_owner'],
        permissions,
      };
    }),
    findSession: vi.fn(async () => undefined),
    findSessionById: vi.fn(async () => ({
      id: 'sess-1',
      userId: 'user-1',
      activeInstitutionId: institutionId,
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

function createStatefulSchoolRepo(): SchoolRepository {
  const instA = '11111111-1111-4111-8111-111111111111';
  const store = new Map<string, { institutionId: string; session: AcademicSessionRecord }>([
    [
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      {
        institutionId: instA,
        session: {
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          name: '2026-27',
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          status: 'planned',
        },
      },
    ],
    [
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      {
        institutionId: '22222222-2222-4222-8222-222222222222',
        session: {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          name: 'Tenant B 2026-27',
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          status: 'planned',
        },
      },
    ],
  ]);

  return {
    getInstitutionWorkspace: vi.fn(),
    createAcademicSession: vi.fn(async (input) => {
      const created: AcademicSessionRecord = {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        name: input.name,
        startsOn: input.startsOn,
        endsOn: input.endsOn,
        status: 'planned',
      };
      store.set(created.id, { institutionId: input.institutionId, session: created });
      return created;
    }),
    listAcademicSessions: vi.fn(async (institutionId) =>
      [...store.values()]
        .filter((entry) => entry.institutionId === institutionId)
        .map((entry) => ({ ...entry.session, createdAt: new Date() })),
    ),
    updateAcademicSession: vi.fn(async (input) => {
      const entry = store.get(input.sessionId);
      if (!entry || entry.institutionId !== input.institutionId) {
        return { ok: false as const, reason: 'not_found' as const };
      }
      if (entry.session.status !== 'planned') {
        return { ok: false as const, reason: 'not_planned' as const };
      }
      const nextStarts = input.startsOn ?? entry.session.startsOn;
      const nextEnds = input.endsOn ?? entry.session.endsOn;
      if (!isValidAcademicYearRange(nextStarts, nextEnds)) {
        return { ok: false as const, reason: 'invalid_date_range' as const };
      }
      entry.session = {
        ...entry.session,
        ...(input.name !== undefined ? { name: input.name } : {}),
        startsOn: nextStarts,
        endsOn: nextEnds,
      };
      return { ok: true as const, session: entry.session };
    }),
    transitionAcademicSession: vi.fn(async (input) => {
      const entry = store.get(input.sessionId);
      if (!entry || entry.institutionId !== input.institutionId) {
        return { ok: false as const, reason: 'not_found' as const };
      }
      const valid =
        (entry.session.status === 'planned' && input.targetStatus === 'active') ||
        (entry.session.status === 'active' && input.targetStatus === 'completed') ||
        (entry.session.status === 'completed' && input.targetStatus === 'archived');
      if (!valid) return { ok: false as const, reason: 'invalid_transition' as const };
      if (input.targetStatus === 'active') {
        const anotherActive = [...store.values()].some(
          (other) =>
            other.institutionId === input.institutionId &&
            other.session.id !== input.sessionId &&
            other.session.status === 'active',
        );
        if (anotherActive) return { ok: false as const, reason: 'active_session_exists' as const };
      }
      entry.session = { ...entry.session, status: input.targetStatus };
      return { ok: true as const, session: entry.session };
    }),
    listClasses: vi.fn(async () => []),
    createClass: vi.fn(),
    createClassOffering: vi.fn(),
    listSections: vi.fn(async () => []),
    createSection: vi.fn(),
  } as unknown as SchoolRepository;
}

describe('Day 9 — Academic Years April–March Validation, Lifecycle & Isolation Unit Tests', () => {
  const token = signAccessToken('user-1', 'sess-1');

  it('validates April 1 to following March 31 including leap years and rejects all invalid ranges', async () => {
    const schoolRepo = createStatefulSchoolRepo();
    const app = express();
    app.use(express.json());
    app.use('/school', createSchoolRouter(schoolRepo, createAuthRepo()));

    // Leap-year academic session 2027-04-01 -> 2028-03-31
    const leapOk = await request(app)
      .post('/school/academic-sessions')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ name: '2027-28', startsOn: '2027-04-01', endsOn: '2028-03-31' });
    expect(leapOk.status).toBe(201);

    const invalidPayloads: Array<Record<string, unknown>> = [
      { name: 'Bad Start', startsOn: '2027-04-02', endsOn: '2028-03-31' },
      { name: 'Bad End', startsOn: '2027-04-01', endsOn: '2028-03-30' },
      { name: 'Wrong Year', startsOn: '2027-04-01', endsOn: '2028-04-01' },
      { name: 'Two Years', startsOn: '2027-04-01', endsOn: '2029-03-31' },
      { name: 'Calendar Year', startsOn: '2027-01-01', endsOn: '2027-12-31' },
      { name: 'End Before Start', startsOn: '2028-04-01', endsOn: '2028-03-31' },
      { name: 'Invalid Date', startsOn: '2027-02-30', endsOn: '2028-03-31' },
      { name: '   ', startsOn: '2028-04-01', endsOn: '2029-03-31' },
      { name: 'Extra Prop', startsOn: '2028-04-01', endsOn: '2029-03-31', status: 'active' },
    ];

    for (const payload of invalidPayloads) {
      const res = await request(app)
        .post('/school/academic-sessions')
        .set('Cookie', `schoovanta_access=${token}`)
        .set('x-institution-slug', 'school-a')
        .send(payload);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('rejects empty PATCH and partial updates that make the combined April–March range invalid', async () => {
    const schoolRepo = createStatefulSchoolRepo();
    const app = express();
    app.use(express.json());
    app.use('/school', createSchoolRouter(schoolRepo, createAuthRepo()));
    const sessionA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    const emptyPatch = await request(app)
      .patch(`/school/academic-sessions/${sessionA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({});
    expect(emptyPatch.status).toBe(400);

    // Persisted is 2026-04-01 -> 2027-03-31; changing only startsOn to 2027-04-01 makes range invalid
    const partialStart = await request(app)
      .patch(`/school/academic-sessions/${sessionA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ startsOn: '2027-04-01' });
    expect(partialStart.status).toBe(400);
    expect(partialStart.body.error.code).toBe('VALIDATION_ERROR');

    // Changing only endsOn to 2028-03-31 makes range invalid
    const partialEnd = await request(app)
      .patch(`/school/academic-sessions/${sessionA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ endsOn: '2028-03-31' });
    expect(partialEnd.status).toBe(400);
    expect(partialEnd.body.error.code).toBe('VALIDATION_ERROR');

    // Changing both dates to valid 2028-29 succeeds
    const validBoth = await request(app)
      .patch(`/school/academic-sessions/${sessionA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ name: '2028-29', startsOn: '2028-04-01', endsOn: '2029-03-31' });
    expect(validBoth.status).toBe(200);
    expect(validBoth.body.data.startsOn).toBe('2028-04-01');
  });

  it('enforces lifecycle transitions, single active session, and blocks editing non-planned sessions', async () => {
    const schoolRepo = createStatefulSchoolRepo();
    const app = express();
    app.use(express.json());
    app.use('/school', createSchoolRouter(schoolRepo, createAuthRepo()));
    const sessionA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    // Cannot deactivate or archive a planned session
    expect(
      (
        await request(app)
          .post(`/school/academic-sessions/${sessionA}/deactivate`)
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-a')
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post(`/school/academic-sessions/${sessionA}/archive`)
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-a')
      ).status,
    ).toBe(409);

    // Activate planned -> active
    const activateRes = await request(app)
      .post(`/school/academic-sessions/${sessionA}/activate`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(activateRes.status).toBe(200);
    expect(activateRes.body.data.status).toBe('active');

    // Active session cannot be edited
    const editActive = await request(app)
      .patch(`/school/academic-sessions/${sessionA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ name: 'Renamed Active' });
    expect(editActive.status).toBe(409);
    expect(editActive.body.error.code).toBe('NOT_PLANNED');

    // Second active session rejected
    const secondCreated = await request(app)
      .post('/school/academic-sessions')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ name: '2029-30', startsOn: '2029-04-01', endsOn: '2030-03-31' });
    expect(secondCreated.status).toBe(201);
    const secondActivate = await request(app)
      .post(`/school/academic-sessions/${secondCreated.body.data.id}/activate`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(secondActivate.status).toBe(409);
    expect(secondActivate.body.error.code).toBe('ACTIVE_SESSION_EXISTS');

    // Deactivate active -> completed, then archive completed -> archived
    const deactivateRes = await request(app)
      .post(`/school/academic-sessions/${sessionA}/deactivate`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.data.status).toBe('completed');

    const archiveRes = await request(app)
      .post(`/school/academic-sessions/${sessionA}/archive`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.data.status).toBe('archived');
  });

  it('enforces authentication, RBAC, and cross-tenant isolation on academic-session endpoints', async () => {
    const schoolRepo = createStatefulSchoolRepo();
    const sessionB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    const unauthApp = express();
    unauthApp.use(express.json());
    unauthApp.use('/school', createSchoolRouter(schoolRepo, createAuthRepo()));
    expect((await request(unauthApp).get('/school/academic-sessions')).status).toBe(401);

    const noPermApp = express();
    noPermApp.use(express.json());
    noPermApp.use(
      '/school',
      createSchoolRouter(schoolRepo, createAuthRepo({ permissions: ['academic_session.read'] })),
    );
    expect(
      (
        await request(noPermApp)
          .post('/school/academic-sessions')
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-a')
          .send({ name: '2028-29', startsOn: '2028-04-01', endsOn: '2029-03-31' })
      ).status,
    ).toBe(403);

    // Tenant A cannot update, activate, deactivate, or archive Tenant B's session
    const ownerApp = express();
    ownerApp.use(express.json());
    ownerApp.use('/school', createSchoolRouter(schoolRepo, createAuthRepo()));
    expect(
      (
        await request(ownerApp)
          .patch(`/school/academic-sessions/${sessionB}`)
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-b')
          .send({ name: 'Cross-Tenant Edit' })
      ).status,
    ).toBe(404);
    for (const action of ['activate', 'deactivate', 'archive']) {
      expect(
        (
          await request(ownerApp)
            .post(`/school/academic-sessions/${sessionB}/${action}`)
            .set('Cookie', `schoovanta_access=${token}`)
            .set('x-institution-slug', 'school-b')
        ).status,
      ).toBe(404);
    }
  });
});
