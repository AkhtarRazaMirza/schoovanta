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

const UUID_STAFF = '11111111-1111-4111-8111-111111111111';
const UUID_CLASS_OFFERING = '22222222-2222-4222-8222-222222222222';
const UUID_ASSIGNMENT = '33333333-3333-4333-8333-333333333333';
const UUID_INVITATION = '44444444-4444-4444-8444-444444444444';

const alphaPrincipalContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['principal'],
  permissions: [
    'staff.read',
    'staff.create',
    'staff.update',
    'staff.archive',
    'membership.read',
    'membership.invite',
    'teacher_assignment.read',
    'teacher_assignment.manage',
  ],
};

const alphaTeacherContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['teacher'],
  permissions: ['teacher_assignment.read'],
};

const betaPrincipalContext: InstitutionAuthContext = {
  id: 'inst-beta',
  name: 'Beta Academy',
  slug: 'school-beta',
  timezone: 'Asia/Kolkata',
  roles: ['principal'],
  permissions: ['staff.read', 'staff.create', 'teacher_assignment.read'],
};

function createMockAuthRepository(): AuthRepository {
  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async (userId: string, slug: string) => {
      if (userId === 'user-alpha-principal' && slug === 'school-alpha')
        return alphaPrincipalContext;
      if (userId === 'user-alpha-teacher' && slug === 'school-alpha') return alphaTeacherContext;
      if (userId === 'user-beta-principal' && slug === 'school-beta') return betaPrincipalContext;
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
        [hashSessionToken('alpha-principal-token')]: {
          id: 'sess-alpha-principal',
          userId: 'user-alpha-principal',
          email: 'principal@alpha.test',
          fullName: 'Alpha Principal',
        },
        [hashSessionToken('alpha-teacher-token')]: {
          id: 'sess-alpha-teacher',
          userId: 'user-alpha-teacher',
          email: 'teacher@alpha.test',
          fullName: 'Alpha Teacher',
        },
        [hashSessionToken('beta-principal-token')]: {
          id: 'sess-beta-principal',
          userId: 'user-beta-principal',
          email: 'principal@beta.test',
          fullName: 'Beta Principal',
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
    inviteStaffMember: vi.fn(async () => ({ invitationId: UUID_INVITATION })),
    listStaffInvitations: vi.fn(async () => [
      {
        id: UUID_INVITATION,
        invitedEmail: 'teacher@alpha.test',
        intendedRole: 'teacher',
        createdAt: new Date('2026-06-01T00:00:00.000Z'),
        expiresAt: new Date('2026-06-02T00:00:00.000Z'),
        acceptedAt: null,
        revokedAt: null,
        status: 'pending' as const,
      },
    ]),
    revokeStaffInvitation: vi.fn(async () => 'revoked' as const),
    reissueStaffInvitation: vi.fn(async () => ({
      ok: true as const,
      invitationId: UUID_INVITATION,
    })),
    listAvailableStaffUsers: vi.fn(async () => [
      { id: UUID_STAFF, email: 'newstaff@alpha.test', fullName: 'New Staff' },
    ]),
    listStaff: vi.fn(async (institutionId: string) => [
      {
        id: UUID_STAFF,
        userId: null,
        fullName: institutionId === 'inst-beta' ? 'Beta Staff' : 'Alpha Staff',
        designation: 'Teacher',
        department: 'Science',
        employmentStatus: 'active',
        phone: null,
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
      },
    ]),
    createStaff: vi.fn(async (input) => ({
      id: UUID_STAFF,
      userId: input.userId ?? null,
      fullName: input.fullName,
      designation: input.designation ?? null,
      department: input.department ?? null,
      employmentStatus: 'active',
      phone: input.phone ?? null,
    })),
    updateStaff: vi.fn(async (input) => ({
      id: input.staffId,
      userId: input.userId ?? null,
      fullName: input.fullName ?? 'Alpha Staff',
      designation: input.designation ?? null,
      department: input.department ?? null,
      employmentStatus: 'active',
      phone: input.phone ?? null,
    })),
    archiveStaff: vi.fn(async (input) => ({
      id: input.staffId,
      fullName: 'Alpha Staff',
      employmentStatus: 'inactive',
    })),
    listTeacherAssignments: vi.fn(async () => []),
    createTeacherAssignment: vi.fn(async (input) => ({
      id: UUID_ASSIGNMENT,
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
    createStudent: vi.fn(async () => {
      throw new Error('Not used in staff tests');
    }),
    listStudents: vi.fn(async () => ({ rows: [], total: 0 })),
    getStudentDetail: vi.fn(async () => undefined),
    canTeacherAccessStudent: vi.fn(async () => true),
    listStudentGuardians: vi.fn(async () => undefined),
    verifyGuardianRelationship: vi.fn(async (input) => ({
      relationshipId: input.relationshipId,
      verifiedAt: new Date(),
      verifiedByUserId: input.actorUserId,
      verificationMethod: input.verificationMethod,
      alreadyVerified: false,
    })),
    attachGuardian: vi.fn(async () => undefined),
    updateStudent: vi.fn(async () => undefined),
    getPromotionPreview: vi.fn(async () => undefined),
    promoteStudent: vi.fn(async () => undefined),
    requestSectionTransfer: vi.fn(async () => undefined),
    listSectionTransferRequests: vi.fn(async () => []),
    decideSectionTransfer: vi.fn(async () => undefined),
    archiveStudent: vi.fn(async () => undefined),
  };
}

describe('staff and teacher assignment API access controls', () => {
  const app = createServer();

  it('requires authentication before listing staff', async () => {
    const response = await request(app).get('/api/v1/people/staff');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating staff', async () => {
    const response = await request(app)
      .post('/api/v1/people/staff')
      .send({ fullName: 'Teacher One' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before managing teacher assignments', async () => {
    const response = await request(app).post('/api/v1/people/teacher-assignments').send({});
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('staff and teacher assignment unit-level authorization and tenant context', () => {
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

  it('denies cross-tenant staff listing and scopes queries by server institutionId', async () => {
    const denied = await request(app)
      .get('/api/v1/people/staff')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-beta');
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('INSTITUTION_ACCESS_DENIED');

    const alpha = await request(app)
      .get('/api/v1/people/staff')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    const beta = await request(app)
      .get('/api/v1/people/staff')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-beta-principal', 'sess-beta-principal')}`,
      )
      .set('x-institution-slug', 'school-beta');

    expect(alpha.status).toBe(200);
    expect(alpha.body.data[0].fullName).toBe('Alpha Staff');
    expect(beta.status).toBe(200);
    expect(beta.body.data[0].fullName).toBe('Beta Staff');
    expect(peopleRepo.listStaff).toHaveBeenNthCalledWith(1, 'inst-alpha');
    expect(peopleRepo.listStaff).toHaveBeenNthCalledWith(2, 'inst-beta');
  });

  it('enforces staff and teacher-assignment RBAC permissions', async () => {
    const deniedStaffList = await request(app)
      .get('/api/v1/people/staff')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(deniedStaffList.status).toBe(403);

    const deniedAvailableUsers = await request(app)
      .get('/api/v1/people/available-staff-users')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(deniedAvailableUsers.status).toBe(403);

    const deniedMutations = await Promise.all([
      request(app)
        .post('/api/v1/people/staff')
        .set(
          'Cookie',
          `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
        )
        .set('x-institution-slug', 'school-alpha')
        .send({ fullName: 'Teacher Two' }),
      request(app)
        .patch(`/api/v1/people/staff/${UUID_STAFF}`)
        .set(
          'Cookie',
          `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
        )
        .set('x-institution-slug', 'school-alpha')
        .send({ fullName: 'Updated' }),
      request(app)
        .post(`/api/v1/people/staff/${UUID_STAFF}/archive`)
        .set(
          'Cookie',
          `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
        )
        .set('x-institution-slug', 'school-alpha')
        .send({ effectiveDate: '2026-06-01' }),
      request(app)
        .post('/api/v1/people/teacher-assignments')
        .set(
          'Cookie',
          `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
        )
        .set('x-institution-slug', 'school-alpha')
        .send({
          staffId: UUID_STAFF,
          classOfferingId: UUID_CLASS_OFFERING,
          startsOn: '2026-04-01',
        }),
      request(app)
        .post(`/api/v1/people/teacher-assignments/${UUID_ASSIGNMENT}/end`)
        .set(
          'Cookie',
          `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
        )
        .set('x-institution-slug', 'school-alpha')
        .send({ endsOn: '2026-05-01' }),
    ]);

    for (const response of deniedMutations) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
    }

    const allowedAssignments = await request(app)
      .get('/api/v1/people/teacher-assignments')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    expect(allowedAssignments.status).toBe(200);
    expect(peopleRepo.listTeacherAssignments).toHaveBeenCalledWith('inst-alpha', undefined);
  });

  it('allows authorized principal mutations and preserves staff/assignment error mappings', async () => {
    const createdStaff = await request(app)
      .post('/api/v1/people/staff')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ fullName: 'Teacher One', designation: 'TGT' });
    expect(createdStaff.status).toBe(201);
    expect(peopleRepo.createStaff).toHaveBeenCalledWith(
      expect.objectContaining({
        institutionId: 'inst-alpha',
        actorUserId: 'user-alpha-principal',
      }),
    );

    vi.mocked(peopleRepo.createStaff).mockRejectedValueOnce(
      Object.assign(new Error('no membership'), { code: 'STAFF_USER_MEMBERSHIP_REQUIRED' }),
    );
    const missingMembership = await request(app)
      .post('/api/v1/people/staff')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ userId: UUID_STAFF, fullName: 'Teacher One' });
    expect(missingMembership.status).toBe(422);
    expect(missingMembership.body.error.code).toBe('STAFF_USER_MEMBERSHIP_REQUIRED');

    vi.mocked(peopleRepo.createTeacherAssignment).mockRejectedValueOnce(
      Object.assign(new Error('overlap'), { code: '23P01' }),
    );
    const assignmentOverlap = await request(app)
      .post('/api/v1/people/teacher-assignments')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({
        staffId: UUID_STAFF,
        classOfferingId: UUID_CLASS_OFFERING,
        startsOn: '2026-04-01',
      });
    expect(assignmentOverlap.status).toBe(409);
    expect(assignmentOverlap.body.error.code).toBe('TEACHER_ASSIGNMENT_OVERLAP');
  });

  it('cancels only upcoming teacher assignments through the authorized school route', async () => {
    const cookie = `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`;
    const cancelled = await request(app)
      .post(`/api/v1/people/teacher-assignments/${UUID_ASSIGNMENT}/cancel`)
      .set('Cookie', cookie)
      .set('x-institution-slug', 'school-alpha')
      .send({ reason: 'Teacher availability changed' });

    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({
      id: UUID_ASSIGNMENT,
      cancellationReason: 'Teacher availability changed',
    });
    expect(peopleRepo.cancelTeacherAssignment).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-principal',
      assignmentId: UUID_ASSIGNMENT,
      reason: 'Teacher availability changed',
    });

    const invalidReason = await request(app)
      .post(`/api/v1/people/teacher-assignments/${UUID_ASSIGNMENT}/cancel`)
      .set('Cookie', cookie)
      .set('x-institution-slug', 'school-alpha')
      .send({ reason: 'no' });
    expect(invalidReason.status).toBe(400);
    expect(peopleRepo.cancelTeacherAssignment).toHaveBeenCalledTimes(1);

    const teacherCookie = `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`;
    const forbidden = await request(app)
      .post(`/api/v1/people/teacher-assignments/${UUID_ASSIGNMENT}/cancel`)
      .set('Cookie', teacherCookie)
      .set('x-institution-slug', 'school-alpha')
      .send({ reason: 'Teacher unavailable' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
  });

  it('archives historical teacher assignments while preserving history access', async () => {
    const cookie = `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`;
    const archived = await request(app)
      .post(`/api/v1/people/teacher-assignments/${UUID_ASSIGNMENT}/archive`)
      .set('Cookie', cookie)
      .set('x-institution-slug', 'school-alpha');
    expect(archived.status).toBe(200);
    expect(archived.body.data).toMatchObject({ id: UUID_ASSIGNMENT });
    expect(peopleRepo.archiveTeacherAssignment).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-principal',
      assignmentId: UUID_ASSIGNMENT,
    });

    const teacherCookie = `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`;
    const forbidden = await request(app)
      .post(`/api/v1/people/teacher-assignments/${UUID_ASSIGNMENT}/archive`)
      .set('Cookie', teacherCookie)
      .set('x-institution-slug', 'school-alpha');
    expect(forbidden.status).toBe(403);
  });

  it('lists and revokes only invitations within the authenticated institution', async () => {
    const cookie = `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`;
    const listed = await request(app)
      .get('/api/v1/people/invitations')
      .set('Cookie', cookie)
      .set('x-institution-slug', 'school-alpha');
    expect(listed.status).toBe(200);
    expect(listed.body.data[0]).toMatchObject({
      id: UUID_INVITATION,
      intendedRole: 'teacher',
      status: 'pending',
    });
    expect(peopleRepo.listStaffInvitations).toHaveBeenCalledWith('inst-alpha', expect.any(Date));

    const revoked = await request(app)
      .post(`/api/v1/people/invitations/${UUID_INVITATION}/revoke`)
      .set('Cookie', cookie)
      .set('x-institution-slug', 'school-alpha');
    expect(revoked.status).toBe(200);
    expect(peopleRepo.revokeStaffInvitation).toHaveBeenCalledWith(
      expect.objectContaining({
        institutionId: 'inst-alpha',
        actorUserId: 'user-alpha-principal',
        invitationId: UUID_INVITATION,
      }),
    );
  });

  it('prevents principals from inviting or reissuing another principal invitation', async () => {
    const cookie = `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`;
    const createPrincipal = await request(app)
      .post('/api/v1/people/invitations')
      .set('Cookie', cookie)
      .set('x-institution-slug', 'school-alpha')
      .send({ invitedEmail: 'new-principal@alpha.test', intendedRole: 'principal' });
    expect(createPrincipal.status).toBe(403);
    expect(peopleRepo.inviteStaffMember).not.toHaveBeenCalled();

    const createTeacher = await request(app)
      .post('/api/v1/people/invitations')
      .set('Cookie', cookie)
      .set('x-institution-slug', 'school-alpha')
      .send({ invitedEmail: 'new-teacher@alpha.test', intendedRole: 'teacher' });
    expect(createTeacher.status).toBe(201);
    expect(peopleRepo.inviteStaffMember).toHaveBeenCalledWith(
      expect.objectContaining({
        institutionId: 'inst-alpha',
        intendedRole: 'teacher',
        actorUserId: 'user-alpha-principal',
      }),
    );

    vi.mocked(peopleRepo.listStaffInvitations!).mockResolvedValueOnce([
      {
        id: UUID_INVITATION,
        invitedEmail: 'principal@alpha.test',
        intendedRole: 'principal',
        createdAt: new Date('2026-06-01T00:00:00.000Z'),
        expiresAt: new Date('2026-06-02T00:00:00.000Z'),
        acceptedAt: null,
        revokedAt: new Date('2026-06-01T01:00:00.000Z'),
        status: 'revoked',
      },
    ]);
    const reissuePrincipal = await request(app)
      .post(`/api/v1/people/invitations/${UUID_INVITATION}/reissue`)
      .set('Cookie', cookie)
      .set('x-institution-slug', 'school-alpha');
    expect(reissuePrincipal.status).toBe(403);
    expect(peopleRepo.reissueStaffInvitation).not.toHaveBeenCalled();
  });

  it('blocks archiving a staff record linked to an active School Owner seat', async () => {
    vi.mocked(peopleRepo.archiveStaff).mockRejectedValueOnce(
      Object.assign(new Error('owner seat'), { code: 'STAFF_OWNER_SEAT_ARCHIVE_BLOCKED' }),
    );
    const response = await request(app)
      .post(`/api/v1/people/staff/${UUID_STAFF}/archive`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ effectiveDate: '2026-06-01' });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('STAFF_OWNER_SEAT_ARCHIVE_BLOCKED');
  });
});
