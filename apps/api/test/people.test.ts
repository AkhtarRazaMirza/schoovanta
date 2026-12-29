import { beforeEach, describe, expect, it, vi } from 'vitest';
import express, { type Express } from 'express';
import request from 'supertest';
import { createServer } from '../src/config/server.js';
import { createErrorHandler } from '../src/http/error-handler.js';
import { hashSessionToken } from '../src/modules/auth/password.js';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import type { AuthRepository, InstitutionAuthContext } from '../src/modules/auth/types.js';
import { createPeopleRouter } from '../src/modules/people/router.js';
import type { PeopleRepository } from '../src/modules/people/types.js';

const UUID_SESSION = '11111111-1111-4111-8111-111111111111';
const UUID_CLASS_OFFERING = '22222222-2222-4222-8222-222222222222';
const UUID_SECTION_OFFERING = '33333333-3333-4333-8333-333333333333';
const UUID_STUDENT = '44444444-4444-4444-8444-444444444444';
const UUID_ENROLLMENT = '55555555-5555-4555-8555-555555555555';
const UUID_PLACEMENT = '66666666-6666-4666-8666-666666666666';
const UUID_GUARDIAN = '77777777-7777-4777-8777-777777777777';
const UUID_SESSION_NEXT = '88888888-8888-4888-8888-888888888888';
const UUID_CLASS = '99999999-9999-4999-8999-999999999999';
const UUID_CLASS_NEXT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UUID_OFFERING_NEXT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const alphaAdminContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['school_administrator'],
  permissions: [
    'student.read',
    'student.create',
    'student.update',
    'student.archive',
    'guardian.read',
    'guardian.create',
    'guardian.update',
  ],
};

const alphaNoGuardianContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['teacher'],
  permissions: ['student.read.assigned_class', 'student.transfer.request'],
};

const alphaPrincipalContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['principal'],
  permissions: ['student.read', 'student.transfer.decide'],
};

const alphaAccountantContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['accountant'],
  permissions: ['student.read.financial'],
};

const betaAdminContext: InstitutionAuthContext = {
  id: 'inst-beta',
  name: 'Beta Academy',
  slug: 'school-beta',
  timezone: 'Asia/Kolkata',
  roles: ['school_administrator'],
  permissions: ['student.read', 'student.create', 'guardian.read'],
};

function createMockAuthRepository(): AuthRepository {
  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async (userId: string, slug: string) => {
      if (userId === 'user-alpha-admin' && slug === 'school-alpha') return alphaAdminContext;
      if (userId === 'user-alpha-teacher' && slug === 'school-alpha') return alphaNoGuardianContext;
      if (userId === 'user-alpha-principal' && slug === 'school-alpha')
        return alphaPrincipalContext;
      if (userId === 'user-alpha-accountant' && slug === 'school-alpha')
        return alphaAccountantContext;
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
          email: 'admin@alpha.test',
          fullName: 'Alpha Admin',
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
          email: 'admin@beta.test',
          fullName: 'Beta Admin',
        },
      };
      const match = sessions[tokenHash];
      if (!match) return undefined;
      return { ...match, expiresAt: new Date(Date.now() + 60_000), revokedAt: null };
    }),
    createSession: vi.fn(async () => undefined),
    revokeSession: vi.fn(async () => undefined),
    createPasswordResetToken: vi.fn(async () => undefined),
    findPasswordResetToken: vi.fn(async () => undefined),
    completePasswordReset: vi.fn(async () => false),
  };
}

function createMockPeopleRepository(): PeopleRepository {
  return {
    listAvailableStaffUsers: vi.fn(async () => []),
    listStaff: vi.fn(async () => []),
    createStaff: vi.fn(async (input) => ({
      id: UUID_STUDENT,
      userId: input.userId ?? null,
      fullName: input.fullName,
      designation: input.designation ?? null,
      department: input.department ?? null,
      employmentStatus: 'active',
      phone: input.phone ?? null,
    })),
    updateStaff: vi.fn(async () => ({
      id: UUID_STUDENT,
      userId: null,
      fullName: 'Updated Staff',
      designation: null,
      department: null,
      employmentStatus: 'active',
      phone: null,
    })),
    archiveStaff: vi.fn(async () => ({
      id: UUID_STUDENT,
      fullName: 'Archived Staff',
      employmentStatus: 'inactive',
    })),
    listTeacherAssignments: vi.fn(async () => []),
    createTeacherAssignment: vi.fn(async (input) => ({
      id: UUID_ENROLLMENT,
      staffId: input.staffId,
      classOfferingId: input.classOfferingId,
      sectionOfferingId: input.sectionOfferingId ?? null,
      startsOn: input.startsOn,
      endsOn: input.endsOn ?? null,
    })),
    endTeacherAssignment: vi.fn(async (input) => ({
      id: input.assignmentId,
      endsOn: input.endsOn,
    })),
    cancelTeacherAssignment: vi.fn(async (input) => ({
      id: input.assignmentId,
      cancelledAt: new Date('2026-12-29T10:00:00.000Z'),
      cancellationReason: input.reason,
    })),
    archiveTeacherAssignment: vi.fn(async (input) => ({
      id: input.assignmentId,
      archivedAt: new Date('2026-12-29T10:00:00.000Z'),
    })),
    createStudent: vi.fn(async (input) => ({
      id: UUID_STUDENT,
      admissionNumber: input.admissionNumber ?? null,
      fullName: input.fullName,
      dateOfBirth: input.dateOfBirth ?? null,
      admissionDate: input.admissionDate,
      status: 'active',
      createdAt: new Date('2026-04-01T00:00:00.000Z'),
      enrollment: { id: UUID_ENROLLMENT, status: 'active' },
      placement: { id: UUID_PLACEMENT },
      guardian: input.guardian ? { id: UUID_GUARDIAN, fullName: input.guardian.fullName } : null,
    })),
    listStudents: vi.fn(async (input) => ({
      rows: [
        {
          id: UUID_STUDENT,
          admissionNumber: 'ADM-001',
          fullName: input.institutionId === 'inst-beta' ? 'Beta Student' : 'Alpha Student',
          dateOfBirth: '2016-05-01',
          admissionDate: '2026-04-01',
          status: 'active',
          enrollmentId: UUID_ENROLLMENT,
          academicSessionId: UUID_SESSION,
          classOfferingId: UUID_CLASS_OFFERING,
          schoolClassId: UUID_CLASS_OFFERING,
          className: 'Class 1',
          enrollmentStatus: 'active',
          sectionOfferingId: UUID_SECTION_OFFERING,
          sectionLabel: 'A',
        },
      ],
      total: 1,
    })),
    canTeacherAccessStudent: vi.fn(async () => true),
    getStudentDetail: vi.fn(async (_institutionId, studentId, includeGuardians) => ({
      id: studentId,
      admissionNumber: 'ADM-001',
      fullName: 'Alpha Student',
      dateOfBirth: '2016-05-01',
      admissionDate: '2026-04-01',
      status: 'active',
      createdAt: new Date('2026-04-01T00:00:00.000Z'),
      updatedAt: new Date('2026-04-01T00:00:00.000Z'),
      enrollments: [],
      guardians: includeGuardians
        ? [
            {
              relationshipId: UUID_GUARDIAN,
              relationship: 'Mother',
              isPrimary: true,
              verifiedAt: null,
              verificationMethod: null,
              verifiedByUserId: null,
              id: UUID_GUARDIAN,
              fullName: 'Parent One',
              phone: '+919999999999',
              email: 'parent@alpha.test',
            },
          ]
        : [],
    })),
    listStudentGuardians: vi.fn(async () => []),
    verifyGuardianRelationship: vi.fn(async (input) => ({
      relationshipId: input.relationshipId,
      verifiedAt: new Date('2026-12-24T08:00:00.000Z'),
      verifiedByUserId: input.actorUserId,
      verificationMethod: input.verificationMethod,
      alreadyVerified: false,
    })),
    attachGuardian: vi.fn(async (input) => ({
      id: UUID_GUARDIAN,
      fullName: input.fullName,
      phone: input.phone ?? null,
      email: input.email ?? null,
      relationship: input.relationship,
      isPrimary: input.isPrimary,
    })),
    updateStudent: vi.fn(async (input) => ({
      id: input.studentId,
      admissionNumber: input.admissionNumber ?? 'ADM-001',
      fullName: input.fullName ?? 'Alpha Student',
      dateOfBirth: input.dateOfBirth ?? '2016-05-01',
      admissionDate: '2026-04-01',
      status: 'active',
      updatedAt: new Date('2026-04-02T00:00:00.000Z'),
    })),
    getPromotionPreview: vi.fn(async () => undefined),
    promoteStudent: vi.fn(async () => undefined),
    requestSectionTransfer: vi.fn(async () => undefined),
    listSectionTransferRequests: vi.fn(async () => []),
    decideSectionTransfer: vi.fn(async () => undefined),
    archiveStudent: vi.fn(async (input) => ({
      id: input.studentId,
      fullName: 'Alpha Student',
      status: 'withdrawn',
    })),
  };
}

describe('student and guardian API access controls', () => {
  const app = createServer();

  it('requires authentication before listing students', async () => {
    const response = await request(app).get('/api/v1/people/students');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before admitting a student', async () => {
    const response = await request(app)
      .post('/api/v1/people/students')
      .send({ fullName: 'Test Student' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before verifying a guardian relationship', async () => {
    const response = await request(app)
      .post(
        '/api/v1/people/students/44444444-4444-4444-8444-444444444444/guardians/77777777-7777-4777-8777-777777777777/verify',
      )
      .send({ verificationMethod: 'in_person' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before reading guardian contacts', async () => {
    const response = await request(app).get(
      '/api/v1/people/students/11111111-1111-4111-8111-111111111111/guardians',
    );
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before archiving a student', async () => {
    const response = await request(app)
      .post('/api/v1/people/students/11111111-1111-4111-8111-111111111111/archive')
      .send({ effectiveDate: '2026-12-16' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('student and guardian unit-level authorization and tenant context', () => {
  let authRepo: AuthRepository;
  let peopleRepo: PeopleRepository;
  let app: Express;

  beforeEach(() => {
    authRepo = createMockAuthRepository();
    peopleRepo = createMockPeopleRepository();
    app = express();
    app.use(express.json());
    app.use('/api/v1/people', createPeopleRouter(peopleRepo, authRepo));
    app.use(createErrorHandler());
  });

  it('denies cross-tenant student listing and derives institutionId per tenant', async () => {
    const denied = await request(app)
      .get('/api/v1/people/students')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-beta');
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('INSTITUTION_ACCESS_DENIED');
    expect(peopleRepo.listStudents).not.toHaveBeenCalled();

    const alpha = await request(app)
      .get('/api/v1/people/students')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha');
    const beta = await request(app)
      .get('/api/v1/people/students')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-beta-admin', 'sess-beta-admin')}`)
      .set('x-institution-slug', 'school-beta');

    expect(alpha.status).toBe(200);
    expect(alpha.body.data[0].fullName).toBe('Alpha Student');
    expect(beta.status).toBe(200);
    expect(beta.body.data[0].fullName).toBe('Beta Student');
    expect(peopleRepo.listStudents).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ institutionId: 'inst-alpha' }),
    );
    expect(peopleRepo.listStudents).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ institutionId: 'inst-beta' }),
    );
  });

  it('forwards all allow-listed directory filters and rejects invalid pagination', async () => {
    const response = await request(app)
      .get(
        `/api/v1/people/students?q=alpha&academicSessionId=${UUID_SESSION}&classOfferingId=${UUID_CLASS_OFFERING}&status=inactive&page=2&pageSize=10`,
      )
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha');

    expect(response.status).toBe(200);
    expect(peopleRepo.listStudents).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      q: 'alpha',
      academicSessionId: UUID_SESSION,
      classOfferingId: UUID_CLASS_OFFERING,
      status: 'inactive',
      page: 2,
      pageSize: 10,
    });

    const invalid = await request(app)
      .get('/api/v1/people/students?page=0&pageSize=101')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha');
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('allows a Teacher to submit a transfer request but denies transfer decisions to non-Principals', async () => {
    const created = {
      id: UUID_GUARDIAN,
      studentId: UUID_STUDENT,
      studentName: 'Alpha Student',
      currentPlacementId: UUID_PLACEMENT,
      currentSectionOfferingId: UUID_SECTION_OFFERING,
      currentSectionLabel: 'A',
      requestedSectionOfferingId: UUID_ENROLLMENT,
      requestedSectionLabel: 'B',
      status: 'pending',
      requestReason: 'Timetable accommodation',
      requestedByUserId: 'user-alpha-teacher',
      createdAt: new Date('2026-12-24T08:00:00.000Z'),
      decisionByUserId: null,
      decisionReason: null,
      approvedEffectiveDate: null,
      decidedAt: null,
      resultingPlacementId: null,
    };
    vi.mocked(peopleRepo.requestSectionTransfer).mockResolvedValueOnce(created);
    const response = await request(app)
      .post(`/api/v1/people/students/${UUID_STUDENT}/transfer-requests`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({
        requestedSectionOfferingId: UUID_ENROLLMENT,
        requestReason: 'Timetable accommodation',
      });

    expect(response.status).toBe(201);
    expect(peopleRepo.requestSectionTransfer).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-teacher',
      studentId: UUID_STUDENT,
      requestedSectionOfferingId: UUID_ENROLLMENT,
      requestReason: 'Timetable accommodation',
      requestedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });

    const teacherDecisionQueue = await request(app)
      .get('/api/v1/people/transfer-requests')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(teacherDecisionQueue.status).toBe(403);
    expect(peopleRepo.listSectionTransferRequests).not.toHaveBeenCalled();
  });

  it('provides a promotion preview and confirms promotion only with student.create permission', async () => {
    vi.mocked(peopleRepo.getPromotionPreview).mockResolvedValueOnce({
      studentId: UUID_STUDENT,
      currentEnrollment: {
        id: UUID_ENROLLMENT,
        academicSessionId: UUID_SESSION,
        academicSessionName: '2026-27',
        academicSessionEndsOn: '2027-03-31',
        schoolClassId: UUID_CLASS,
        className: 'Class 1',
        classSortOrder: 1,
      },
      nextAcademicSession: {
        id: UUID_SESSION_NEXT,
        name: '2027-28',
        startsOn: '2027-04-01',
        endsOn: '2028-03-31',
      },
      nextClass: { id: UUID_CLASS_NEXT, name: 'Class 2', sortOrder: 2 },
      targetClassOffering: { id: UUID_OFFERING_NEXT, sectionsEnabled: false },
      availableSections: [],
    });
    const preview = await request(app)
      .get(`/api/v1/people/students/${UUID_STUDENT}/promotion-preview`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha');
    expect(preview.status).toBe(200);
    expect(peopleRepo.getPromotionPreview).toHaveBeenCalledWith('inst-alpha', UUID_STUDENT);

    vi.mocked(peopleRepo.promoteStudent).mockResolvedValueOnce({
      studentId: UUID_STUDENT,
      enrollmentId: UUID_ENROLLMENT,
      placementId: UUID_PLACEMENT,
      academicSessionId: UUID_SESSION_NEXT,
      schoolClassId: UUID_CLASS_NEXT,
      sectionOfferingId: null,
      startsOn: '2027-04-01',
    });
    const promoted = await request(app)
      .post(`/api/v1/people/students/${UUID_STUDENT}/promote`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ targetClassOfferingId: UUID_OFFERING_NEXT });
    expect(promoted.status).toBe(201);
    expect(peopleRepo.promoteStudent).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-admin',
      studentId: UUID_STUDENT,
      targetClassOfferingId: UUID_OFFERING_NEXT,
    });

    const teacherDenied = await request(app)
      .post(`/api/v1/people/students/${UUID_STUDENT}/promote`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ targetClassOfferingId: UUID_OFFERING_NEXT });
    expect(teacherDenied.status).toBe(403);
  });

  it('allows only the Principal to approve a transfer with an explicit effective date', async () => {
    const decided = {
      id: UUID_GUARDIAN,
      studentId: UUID_STUDENT,
      studentName: 'Alpha Student',
      currentPlacementId: UUID_PLACEMENT,
      currentSectionOfferingId: UUID_SECTION_OFFERING,
      currentSectionLabel: 'A',
      requestedSectionOfferingId: UUID_ENROLLMENT,
      requestedSectionLabel: 'B',
      status: 'approved',
      requestReason: null,
      requestedByUserId: 'user-alpha-teacher',
      createdAt: new Date('2026-12-24T08:00:00.000Z'),
      decisionByUserId: 'user-alpha-principal',
      decisionReason: 'Approved',
      approvedEffectiveDate: '2027-01-01',
      decidedAt: new Date('2026-12-24T08:00:00.000Z'),
      resultingPlacementId: UUID_PLACEMENT,
    };
    vi.mocked(peopleRepo.decideSectionTransfer).mockResolvedValueOnce(decided);
    const response = await request(app)
      .post(`/api/v1/people/transfer-requests/${UUID_GUARDIAN}/approve`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ effectiveDate: '2027-01-01', decisionReason: 'Approved' });
    expect(response.status).toBe(200);
    expect(peopleRepo.decideSectionTransfer).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-principal',
      requestId: UUID_GUARDIAN,
      decision: 'approved',
      effectiveDate: '2027-01-01',
      decisionReason: 'Approved',
      decidedOn: expect.any(String),
    });
  });

  it('restricts the transfer decision queue to the Principal role', async () => {
    const allowed = await request(app)
      .get('/api/v1/people/transfer-requests?status=pending')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(allowed.status).toBe(200);
    expect(peopleRepo.listSectionTransferRequests).toHaveBeenCalledWith('inst-alpha', 'pending');
  });

  it('requires a withdrawal reason and an explanation for the other reason', async () => {
    const missingReason = await request(app)
      .post(`/api/v1/people/students/${UUID_STUDENT}/archive`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ effectiveDate: '2026-12-24' });
    expect(missingReason.status).toBe(400);
    expect(peopleRepo.archiveStudent).not.toHaveBeenCalled();

    const missingOtherExplanation = await request(app)
      .post(`/api/v1/people/students/${UUID_STUDENT}/archive`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ effectiveDate: '2026-12-24', reason: 'other' });
    expect(missingOtherExplanation.status).toBe(400);
    expect(peopleRepo.archiveStudent).not.toHaveBeenCalled();

    const withdrawn = await request(app)
      .post(`/api/v1/people/students/${UUID_STUDENT}/archive`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ effectiveDate: '2026-12-24', reason: 'family_relocation' });
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.data.status).toBe('withdrawn');
    expect(peopleRepo.archiveStudent).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-admin',
      studentId: UUID_STUDENT,
      effectiveDate: '2026-12-24',
      reason: 'family_relocation',
    });
  });

  it('enforces student.read, guardian.read, student.update, and student.archive RBAC', async () => {
    const deniedList = await request(app)
      .get('/api/v1/people/students')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-accountant', 'sess-alpha-accountant')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(deniedList.status).toBe(403);
    expect(deniedList.body.error.code).toBe('FORBIDDEN');

    const deniedGuardians = await request(app)
      .get(`/api/v1/people/students/${UUID_STUDENT}/guardians`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(deniedGuardians.status).toBe(403);
    expect(deniedGuardians.body.error.code).toBe('FORBIDDEN');

    const detailWithoutGuardianPerm = await request(app)
      .get(`/api/v1/people/students/${UUID_STUDENT}`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(detailWithoutGuardianPerm.status).toBe(200);
    expect(detailWithoutGuardianPerm.body.data.guardians).toEqual([]);
    expect(peopleRepo.canTeacherAccessStudent).toHaveBeenCalledWith(
      'inst-alpha',
      'user-alpha-teacher',
      UUID_STUDENT,
      expect.any(String),
    );
    expect(peopleRepo.getStudentDetail).toHaveBeenCalledWith('inst-alpha', UUID_STUDENT, false);

    vi.mocked(peopleRepo.canTeacherAccessStudent).mockResolvedValueOnce(false);
    const unassignedStudent = await request(app)
      .get(`/api/v1/people/students/${UUID_STUDENT}`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(unassignedStudent.status).toBe(404);

    const deniedUpdate = await request(app)
      .patch(`/api/v1/people/students/${UUID_STUDENT}`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ fullName: 'Changed Name' });
    expect(deniedUpdate.status).toBe(403);

    const deniedArchive = await request(app)
      .post(`/api/v1/people/students/${UUID_STUDENT}/archive`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ effectiveDate: '2026-06-01' });
    expect(deniedArchive.status).toBe(403);
  });

  it('enforces guardian.update, validates categories, and scopes verification to the active school', async () => {
    const path =
      '/api/v1/people/students/' + UUID_STUDENT + '/guardians/' + UUID_GUARDIAN + '/verify';
    const teacherDenied = await request(app)
      .post(path)
      .set(
        'Cookie',
        'schoovanta_access=' + signAccessToken('user-alpha-teacher', 'sess-alpha-teacher'),
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ verificationMethod: 'in_person' });
    expect(teacherDenied.status).toBe(403);
    expect(peopleRepo.verifyGuardianRelationship).not.toHaveBeenCalled();

    const accountantDenied = await request(app)
      .post(path)
      .set(
        'Cookie',
        'schoovanta_access=' + signAccessToken('user-alpha-accountant', 'sess-alpha-accountant'),
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ verificationMethod: 'in_person' });
    expect(accountantDenied.status).toBe(403);

    const invalidMethod = await request(app)
      .post(path)
      .set('Cookie', 'schoovanta_access=' + signAccessToken('user-alpha-admin', 'sess-alpha-admin'))
      .set('x-institution-slug', 'school-alpha')
      .send({ verificationMethod: 'whatsapp_photo', institutionId: 'inst-beta' });
    expect(invalidMethod.status).toBe(400);
    expect(invalidMethod.body.error.code).toBe('VALIDATION_ERROR');
    expect(peopleRepo.verifyGuardianRelationship).not.toHaveBeenCalled();

    const verified = await request(app)
      .post(path)
      .set('Cookie', 'schoovanta_access=' + signAccessToken('user-alpha-admin', 'sess-alpha-admin'))
      .set('x-institution-slug', 'school-alpha')
      .send({ verificationMethod: 'document_sighted' });
    expect(verified.status).toBe(200);
    expect(verified.body.data.verificationMethod).toBe('document_sighted');
    expect(peopleRepo.verifyGuardianRelationship).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-admin',
      studentId: UUID_STUDENT,
      relationshipId: UUID_GUARDIAN,
      verificationMethod: 'document_sighted',
    });

    vi.mocked(peopleRepo.verifyGuardianRelationship).mockResolvedValueOnce(undefined);
    const crossTenant = await request(app)
      .post(path)
      .set('Cookie', 'schoovanta_access=' + signAccessToken('user-alpha-admin', 'sess-alpha-admin'))
      .set('x-institution-slug', 'school-alpha')
      .send({ verificationMethod: 'in_person' });
    expect(crossTenant.status).toBe(404);
    expect(crossTenant.body.error.code).toBe('GUARDIAN_RELATIONSHIP_NOT_FOUND');
  });

  it('requires guardian.create permission when admitting a student with guardian details', async () => {
    const denied = await request(app)
      .post('/api/v1/people/students')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({
        fullName: 'Aarav Sharma',
        admissionDate: '2026-04-01',
        academicSessionId: UUID_SESSION,
        classOfferingId: UUID_CLASS_OFFERING,
        placementStartsOn: '2026-04-01',
        guardian: { fullName: 'Meera Sharma', relationship: 'Mother' },
      });

    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
    expect(peopleRepo.createStudent).not.toHaveBeenCalled();

    const allowed = await request(app)
      .post('/api/v1/people/students')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({
        fullName: 'Aarav Sharma',
        admissionDate: '2026-04-01',
        academicSessionId: UUID_SESSION,
        classOfferingId: UUID_CLASS_OFFERING,
        placementStartsOn: '2026-04-01',
        guardian: { fullName: 'Meera Sharma', relationship: 'Mother' },
      });

    expect(allowed.status).toBe(201);
    expect(peopleRepo.createStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        institutionId: 'inst-alpha',
        actorUserId: 'user-alpha-admin',
      }),
    );
  });

  it('preserves student and guardian error mappings and validation checks', async () => {
    const invalidDates = await request(app)
      .post('/api/v1/people/students')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({
        fullName: 'Aarav Sharma',
        admissionDate: '2026-04-10',
        academicSessionId: UUID_SESSION,
        classOfferingId: UUID_CLASS_OFFERING,
        placementStartsOn: '2026-04-01',
      });
    expect(invalidDates.status).toBe(400);
    expect(invalidDates.body.error.code).toBe('VALIDATION_ERROR');

    vi.mocked(peopleRepo.archiveStudent).mockRejectedValueOnce(
      Object.assign(new Error('before start'), { code: 'ARCHIVE_DATE_BEFORE_ENROLLMENT' }),
    );
    const archiveBeforeEnrollment = await request(app)
      .post(`/api/v1/people/students/${UUID_STUDENT}/archive`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ effectiveDate: '2026-03-01', reason: 'family_decision' });
    expect(archiveBeforeEnrollment.status).toBe(422);
    expect(archiveBeforeEnrollment.body.error.code).toBe('ARCHIVE_DATE_BEFORE_ENROLLMENT');

    vi.mocked(peopleRepo.updateStudent).mockRejectedValueOnce(
      Object.assign(new Error('dup'), { code: '23505' }),
    );
    const duplicateAdmissionNumber = await request(app)
      .patch(`/api/v1/people/students/${UUID_STUDENT}`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ admissionNumber: 'ADM-001' });
    expect(duplicateAdmissionNumber.status).toBe(409);
    expect(duplicateAdmissionNumber.body.error.code).toBe('ADMISSION_NUMBER_CONFLICT');

    vi.mocked(peopleRepo.updateStudent).mockRejectedValueOnce(
      Object.assign(new Error('stale write'), { code: 'STUDENT_UPDATE_CONFLICT' }),
    );
    const staleUpdate = await request(app)
      .patch(`/api/v1/people/students/${UUID_STUDENT}`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({
        fullName: 'Updated Student',
        expectedUpdatedAt: '2026-04-01T00:00:00.000Z',
      });
    expect(staleUpdate.status).toBe(409);
    expect(staleUpdate.body.error.code).toBe('STUDENT_UPDATE_CONFLICT');

    const invalidPrecondition = await request(app)
      .patch(`/api/v1/people/students/${UUID_STUDENT}`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-admin', 'sess-alpha-admin')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ fullName: 'Updated Student', expectedUpdatedAt: 'not-a-date' });
    expect(invalidPrecondition.status).toBe(400);
  });
});
