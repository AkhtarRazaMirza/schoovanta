import { beforeEach, describe, expect, it, vi } from 'vitest';
import express, { type Express } from 'express';
import request from 'supertest';
import { createServer } from '../src/config/server.js';
import { createErrorHandler } from '../src/http/error-handler.js';
import { hashSessionToken } from '../src/modules/auth/password.js';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import type { AuthRepository, InstitutionAuthContext } from '../src/modules/auth/types.js';
import { createSchoolRouter } from '../src/modules/school/router.js';
import type { SchoolRepository } from '../src/modules/school/types.js';

const UUID_CLASS = '11111111-1111-4111-8111-111111111111';
const UUID_SESSION = '22222222-2222-4222-8222-222222222222';
const UUID_OFFERING = '33333333-3333-4333-8333-333333333333';
const UUID_SECTION = '44444444-4444-4444-8444-444444444444';
const UUID_SECTION_OFFERING = '55555555-5555-4555-8555-555555555555';

const alphaAdminContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['school_owner'],
  permissions: [
    'institution.read',
    'academic_session.read',
    'academic_session.manage',
    'class_section.read',
    'class_section.manage',
  ],
};

const alphaTeacherContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['teacher'],
  permissions: ['academic_session.read', 'class_section.read'],
};

const alphaNoAcademicAccessContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['accountant'],
  permissions: ['report.finance.read'],
};

const betaAdminContext: InstitutionAuthContext = {
  id: 'inst-beta',
  name: 'Beta Academy',
  slug: 'school-beta',
  timezone: 'Asia/Kolkata',
  roles: ['school_owner'],
  permissions: [
    'institution.read',
    'academic_session.read',
    'academic_session.manage',
    'class_section.read',
    'class_section.manage',
  ],
};

function createMockAuthRepository(): AuthRepository {
  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async (userId: string, slug: string) => {
      if (userId === 'user-alpha-admin' && slug === 'school-alpha') return alphaAdminContext;
      if (userId === 'user-alpha-teacher' && slug === 'school-alpha') return alphaTeacherContext;
      if (userId === 'user-alpha-accountant' && slug === 'school-alpha')
        return alphaNoAcademicAccessContext;
      if (userId === 'user-beta-admin' && slug === 'school-beta') return betaAdminContext;
      return undefined;
    }),
    findSessionById: vi.fn(async (sessionId: string) => {
      const byId: Record<string, { id: string; userId: string; email: string; fullName: string }> =
        {
          'sess-alpha-admin': {
            id: 'sess-alpha-admin',
            userId: 'user-alpha-admin',
            email: 'admin@alpha.test',
            fullName: 'Alpha Admin',
          },
          'sess-alpha-teacher': {
            id: 'sess-alpha-teacher',
            userId: 'user-alpha-teacher',
            email: 'teacher@alpha.test',
            fullName: 'Alpha Teacher',
          },
          'sess-alpha-accountant': {
            id: 'sess-alpha-accountant',
            userId: 'user-alpha-accountant',
            email: 'accountant@alpha.test',
            fullName: 'Alpha Accountant',
          },
          'sess-alpha-principal': {
            id: 'sess-alpha-principal',
            userId: 'user-alpha-principal',
            email: 'principal@alpha.test',
            fullName: 'Alpha Principal',
          },
          'sess-alpha-owner': {
            id: 'sess-alpha-owner',
            userId: 'user-alpha-owner',
            email: 'owner@alpha.test',
            fullName: 'Alpha Owner',
          },
          'sess-beta-admin': {
            id: 'sess-beta-admin',
            userId: 'user-beta-admin',
            email: 'admin@beta.test',
            fullName: 'Beta Admin',
          },
          'sess-beta-principal': {
            id: 'sess-beta-principal',
            userId: 'user-beta-principal',
            email: 'principal@beta.test',
            fullName: 'Beta Principal',
          },
        };
      const match = byId[sessionId];
      return match
        ? { ...match, expiresAt: new Date(Date.now() + 60_000), revokedAt: null, isActive: true }
        : undefined;
    }),
    findSession: vi.fn(async (tokenHash: string) => {
      const sessions: Record<
        string,
        { id: string; userId: string; email: string; fullName: string }
      > = {
        [hashSessionToken('alpha-admin-token')]: {
          id: 'sess-alpha-admin',
          userId: 'user-alpha-admin',
          email: 'owner@alpha.test',
          fullName: 'Alpha Owner',
        },
        [hashSessionToken('alpha-teacher-token')]: {
          id: 'sess-alpha-teacher',
          userId: 'user-alpha-teacher',
          email: 'teacher@alpha.test',
          fullName: 'Alpha Teacher',
        },
        [hashSessionToken('alpha-accountant-token')]: {
          id: 'sess-alpha-accountant',
          userId: 'user-alpha-accountant',
          email: 'accountant@alpha.test',
          fullName: 'Alpha Accountant',
        },
        [hashSessionToken('beta-admin-token')]: {
          id: 'sess-beta-admin',
          userId: 'user-beta-admin',
          email: 'owner@beta.test',
          fullName: 'Beta Owner',
        },
      };
      const match = sessions[tokenHash];
      if (!match) return undefined;
      return {
        ...match,
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
      };
    }),
    createSession: vi.fn(async () => undefined),
    revokeSession: vi.fn(async () => undefined),
    createPasswordResetToken: vi.fn(async () => undefined),
    findPasswordResetToken: vi.fn(async () => undefined),
    completePasswordReset: vi.fn(async () => false),
  };
}

function createMockSchoolRepository(): SchoolRepository {
  return {
    getInstitutionWorkspace: vi.fn(async (institutionId: string) => ({
      institution: {
        id: institutionId,
        name: institutionId === 'inst-beta' ? 'Beta Academy' : 'Alpha Public School',
        slug: institutionId === 'inst-beta' ? 'school-beta' : 'school-alpha',
        status: 'active',
        timezone: 'Asia/Kolkata',
        locale: 'en-IN',
        currency: 'INR',
      },
      settings: { attendancePolicy: {}, calendarPolicy: {} },
    })),
    createAcademicSession: vi.fn(async (input) => ({
      id: UUID_SESSION,
      name: input.name,
      startsOn: input.startsOn,
      endsOn: input.endsOn,
      status: 'active',
    })),
    listAcademicSessions: vi.fn(async (institutionId: string) => [
      {
        id: UUID_SESSION,
        name: institutionId === 'inst-beta' ? 'Beta 2026-27' : 'Alpha 2026-27',
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
      },
    ]),
    createSchoolClass: vi.fn(async (input) => ({
      id: UUID_CLASS,
      name: input.name,
      sortOrder: input.sortOrder,
      isActive: true,
    })),
    createClassOffering: vi.fn(async (input) => ({
      id: UUID_OFFERING,
      schoolClassId: input.schoolClassId,
      academicSessionId: input.academicSessionId,
      sectionsEnabled: input.sectionsEnabled,
    })),
    createSection: vi.fn(async (input) => ({
      id: UUID_SECTION_OFFERING,
      sectionId: UUID_SECTION,
      label: input.label,
      academicSessionId: UUID_SESSION,
    })),
    listClasses: vi.fn(async (institutionId: string) => [
      {
        id: UUID_CLASS,
        name: institutionId === 'inst-beta' ? 'Beta Class 1' : 'Alpha Class 1',
        sortOrder: 1,
        isActive: true,
        offeringId: UUID_OFFERING,
        academicSessionId: UUID_SESSION,
        sectionsEnabled: true,
      },
    ]),
    listSections: vi.fn(async (institutionId: string) => [
      {
        id: UUID_SECTION_OFFERING,
        classOfferingId: UUID_OFFERING,
        label: institutionId === 'inst-beta' ? 'Beta-A' : 'Alpha-A',
        classId: UUID_CLASS,
        className: institutionId === 'inst-beta' ? 'Beta Class 1' : 'Alpha Class 1',
        academicSessionId: UUID_SESSION,
        sectionId: UUID_SECTION,
        sectionCode: 'A',
      },
    ]),
  };
}

describe('academic setup API access controls', () => {
  const app = createServer();

  it('requires authentication before reading school workspace details', async () => {
    const response = await request(app).get('/api/v1/school/institution');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before listing academic sessions', async () => {
    const response = await request(app).get('/api/v1/school/academic-sessions');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating academic sessions', async () => {
    const response = await request(app)
      .post('/api/v1/school/academic-sessions')
      .send({ name: '2027–28', startsOn: '2027-04-01', endsOn: '2028-03-31' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before listing classes and sections', async () => {
    const [classes, sections] = await Promise.all([
      request(app).get('/api/v1/school/classes'),
      request(app).get('/api/v1/school/sections'),
    ]);
    expect(classes.status).toBe(401);
    expect(classes.body.error.code).toBe('UNAUTHENTICATED');
    expect(sections.status).toBe(401);
    expect(sections.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating classes, offerings and sections', async () => {
    const requests = await Promise.all([
      request(app).post('/api/v1/school/classes').send({ name: 'Class 1', sortOrder: 1 }),
      request(app).post('/api/v1/school/class-offerings').send({}),
      request(app).post('/api/v1/school/sections').send({}),
    ]);
    for (const response of requests) {
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    }
  });
});

describe('school router unit-level authorization and tenant context', () => {
  let authRepo: AuthRepository;
  let schoolRepo: SchoolRepository;
  let app: Express;

  beforeEach(() => {
    authRepo = createMockAuthRepository();
    schoolRepo = createMockSchoolRepository();
    app = express();
    app.use(express.json());
    app.use('/api/v1/school', createSchoolRouter(schoolRepo, authRepo));
    app.use(createErrorHandler());
  });

  it('rejects invalid or expired session tokens', async () => {
    const response = await request(app)
      .get('/api/v1/school/institution')
      .set('Cookie', `schoovanta_access=invalid-token`)
      .set('x-institution-slug', 'school-alpha');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('SESSION_INVALID');
    expect(schoolRepo.getInstitutionWorkspace).not.toHaveBeenCalled();
  });

  it('requires x-institution-slug header for authenticated requests', async () => {
    const response = await request(app)
      .get('/api/v1/school/institution')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`,
      );

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INSTITUTION_CONTEXT_REQUIRED');
    expect(schoolRepo.getInstitutionWorkspace).not.toHaveBeenCalled();
  });

  it('denies cross-tenant workspace access when user has no membership in requested institution', async () => {
    const response = await request(app)
      .get('/api/v1/school/academic-sessions')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-beta');

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('INSTITUTION_ACCESS_DENIED');
    expect(schoolRepo.listAcademicSessions).not.toHaveBeenCalled();
  });

  it('derives institutionId from server membership across two mocked tenants', async () => {
    const alphaResponse = await request(app)
      .get('/api/v1/school/academic-sessions')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha');

    const betaResponse = await request(app)
      .get('/api/v1/school/academic-sessions')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-beta-admin', 'sess-beta-admin')}`)
      .set('x-institution-slug', 'school-beta');

    expect(alphaResponse.status).toBe(200);
    expect(alphaResponse.body.data[0].name).toBe('Alpha 2026-27');
    expect(betaResponse.status).toBe(200);
    expect(betaResponse.body.data[0].name).toBe('Beta 2026-27');
    expect(schoolRepo.listAcademicSessions).toHaveBeenNthCalledWith(1, 'inst-alpha');
    expect(schoolRepo.listAcademicSessions).toHaveBeenNthCalledWith(2, 'inst-beta');
  });

  it('enforces RBAC permissions for reading institution, sessions, classes and sections', async () => {
    const deniedInstitution = await request(app)
      .get('/api/v1/school/institution')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(deniedInstitution.status).toBe(403);
    expect(deniedInstitution.body.error.code).toBe('FORBIDDEN');

    const deniedSessions = await request(app)
      .get('/api/v1/school/academic-sessions')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-accountant', 'sess-alpha-accountant')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(deniedSessions.status).toBe(403);
    expect(deniedSessions.body.error.code).toBe('FORBIDDEN');

    const deniedClasses = await request(app)
      .get('/api/v1/school/classes')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-accountant', 'sess-alpha-accountant')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(deniedClasses.status).toBe(403);

    const deniedSections = await request(app)
      .get('/api/v1/school/sections')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-accountant', 'sess-alpha-accountant')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(deniedSections.status).toBe(403);

    const allowedClasses = await request(app)
      .get(`/api/v1/school/classes?academicSessionId=${UUID_SESSION}`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(allowedClasses.status).toBe(200);
    expect(schoolRepo.listClasses).toHaveBeenCalledWith('inst-alpha', UUID_SESSION);

    const allowedSections = await request(app)
      .get(`/api/v1/school/sections?academicSessionId=${UUID_SESSION}`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(allowedSections.status).toBe(200);
    expect(schoolRepo.listSections).toHaveBeenCalledWith('inst-alpha', UUID_SESSION);
  });

  it('denies academic mutations when manage permissions are missing', async () => {
    const mutations = await Promise.all([
      request(app)
        .post('/api/v1/school/academic-sessions')
        .set(
          'Cookie',
          `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
        )
        .set('x-institution-slug', 'school-alpha')
        .send({ name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' }),
      request(app)
        .post('/api/v1/school/classes')
        .set(
          'Cookie',
          `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
        )
        .set('x-institution-slug', 'school-alpha')
        .send({ name: 'Class 1', sortOrder: 1 }),
      request(app)
        .post('/api/v1/school/class-offerings')
        .set(
          'Cookie',
          `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
        )
        .set('x-institution-slug', 'school-alpha')
        .send({
          schoolClassId: UUID_CLASS,
          academicSessionId: UUID_SESSION,
          sectionsEnabled: true,
        }),
      request(app)
        .post('/api/v1/school/sections')
        .set(
          'Cookie',
          `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
        )
        .set('x-institution-slug', 'school-alpha')
        .send({ classOfferingId: UUID_OFFERING, code: 'A', label: 'A' }),
    ]);

    for (const response of mutations) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
    }
    expect(schoolRepo.createAcademicSession).not.toHaveBeenCalled();
    expect(schoolRepo.createSchoolClass).not.toHaveBeenCalled();
    expect(schoolRepo.createClassOffering).not.toHaveBeenCalled();
    expect(schoolRepo.createSection).not.toHaveBeenCalled();
  });

  it('allows authorized school owner to read workspace and create academic entities', async () => {
    const workspace = await request(app)
      .get('/api/v1/school/institution')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha');
    expect(workspace.status).toBe(200);
    expect(workspace.body.data.institution.id).toBe('inst-alpha');

    const session = await request(app)
      .post('/api/v1/school/academic-sessions')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' });
    expect(session.status).toBe(201);
    expect(schoolRepo.createAcademicSession).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-admin',
      name: '2026-27',
      startsOn: '2026-04-01',
      endsOn: '2027-03-31',
    });

    const schoolClass = await request(app)
      .post('/api/v1/school/classes')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ name: 'Class 1', sortOrder: 1 });
    expect(schoolClass.status).toBe(201);
    expect(schoolRepo.createSchoolClass).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-admin',
      name: 'Class 1',
      sortOrder: 1,
    });

    const offering = await request(app)
      .post('/api/v1/school/class-offerings')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({
        schoolClassId: UUID_CLASS,
        academicSessionId: UUID_SESSION,
        sectionsEnabled: true,
      });
    expect(offering.status).toBe(201);
    expect(schoolRepo.createClassOffering).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-admin',
      schoolClassId: UUID_CLASS,
      academicSessionId: UUID_SESSION,
      sectionsEnabled: true,
    });

    const section = await request(app)
      .post('/api/v1/school/sections')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ classOfferingId: UUID_OFFERING, code: 'A', label: 'Section A' });
    expect(section.status).toBe(201);
    expect(schoolRepo.createSection).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-admin',
      classOfferingId: UUID_OFFERING,
      code: 'A',
      label: 'Section A',
    });
  });

  it('preserves validation and PostgreSQL conflict/reference error mappings', async () => {
    const invalidRange = await request(app)
      .post('/api/v1/school/academic-sessions')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ name: 'Invalid', startsOn: '2026-04-01', endsOn: '2026-03-31' });
    expect(invalidRange.status).toBe(400);
    expect(invalidRange.body.error.code).toBe('VALIDATION_ERROR');

    const invalidQuery = await request(app)
      .get('/api/v1/school/classes?academicSessionId=not-a-uuid')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha');
    expect(invalidQuery.status).toBe(400);
    expect(invalidQuery.body.error.code).toBe('VALIDATION_ERROR');

    vi.mocked(schoolRepo.createAcademicSession).mockRejectedValueOnce(
      Object.assign(new Error('overlap'), { code: '23P01' }),
    );
    const sessionConflict = await request(app)
      .post('/api/v1/school/academic-sessions')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31' });
    expect(sessionConflict.status).toBe(409);
    expect(sessionConflict.body.error.code).toBe('ACADEMIC_SESSION_CONFLICT');

    vi.mocked(schoolRepo.createSchoolClass).mockRejectedValueOnce(
      Object.assign(new Error('duplicate'), { code: '23505' }),
    );
    const classConflict = await request(app)
      .post('/api/v1/school/classes')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ name: 'Class 1', sortOrder: 1 });
    expect(classConflict.status).toBe(409);
    expect(classConflict.body.error.code).toBe('CLASS_ALREADY_EXISTS');

    vi.mocked(schoolRepo.createClassOffering).mockRejectedValueOnce(
      Object.assign(new Error('missing fk'), { code: '23503' }),
    );
    const offeringMissingFk = await request(app)
      .post('/api/v1/school/class-offerings')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({
        schoolClassId: UUID_CLASS,
        academicSessionId: UUID_SESSION,
        sectionsEnabled: true,
      });
    expect(offeringMissingFk.status).toBe(404);
    expect(offeringMissingFk.body.error.code).toBe('CLASS_OR_SESSION_NOT_FOUND');

    vi.mocked(schoolRepo.createSection).mockRejectedValueOnce(
      Object.assign(new Error('disabled'), { code: 'SECTIONS_DISABLED' }),
    );
    const sectionsDisabled = await request(app)
      .post('/api/v1/school/sections')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ classOfferingId: UUID_OFFERING, code: 'A', label: 'Section A' });
    expect(sectionsDisabled.status).toBe(422);
    expect(sectionsDisabled.body.error.code).toBe('SECTIONS_DISABLED');

    vi.mocked(schoolRepo.getInstitutionWorkspace).mockResolvedValueOnce(undefined);
    const missingInstitution = await request(app)
      .get('/api/v1/school/institution')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha');
    expect(missingInstitution.status).toBe(404);
    expect(missingInstitution.body.error.code).toBe('INSTITUTION_NOT_FOUND');
  });
});
