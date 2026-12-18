import { beforeEach, describe, expect, it, vi } from 'vitest';
import express, { type Express } from 'express';
import request from 'supertest';
import { createServer } from '../src/config/server.js';
import { createErrorHandler } from '../src/http/error-handler.js';
import { hashSessionToken } from '../src/modules/auth/password.js';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import type { AuthRepository, InstitutionAuthContext } from '../src/modules/auth/types.js';
import { createAttendanceRouter } from '../src/modules/attendance/router.js';
import type { AttendanceRepository } from '../src/modules/attendance/types.js';

const UUID_SESSION = '11111111-1111-4111-8111-111111111111';
const UUID_CLASS_OFFERING = '22222222-2222-4222-8222-222222222222';
const UUID_ATTENDANCE_SESSION = '33333333-3333-4333-8333-333333333333';
const UUID_PLACEMENT = '44444444-4444-4444-8444-444444444444';
const UUID_RECORD = '55555555-5555-4555-8555-555555555555';

const alphaPrincipalContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['principal'],
  permissions: [
    'attendance.read',
    'attendance.mark.school',
    'attendance.submit.school',
    'attendance.reopen',
    'attendance.correct.school',
  ],
};

const alphaTeacherContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['teacher'],
  permissions: [
    'attendance.read.assigned_class',
    'attendance.mark.assigned_class',
    'attendance.submit.assigned_class',
    'attendance.correct.assigned_class',
  ],
};

const alphaOwnerContext: InstitutionAuthContext = {
  id: 'inst-alpha',
  name: 'Alpha Public School',
  slug: 'school-alpha',
  timezone: 'Asia/Kolkata',
  roles: ['school_owner'],
  permissions: ['attendance.read.limited'],
};

const betaPrincipalContext: InstitutionAuthContext = {
  id: 'inst-beta',
  name: 'Beta Academy',
  slug: 'school-beta',
  timezone: 'Asia/Kolkata',
  roles: ['principal'],
  permissions: ['attendance.read', 'attendance.reopen'],
};

function createMockAuthRepository(): AuthRepository {
  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async (userId: string, slug: string) => {
      if (userId === 'user-alpha-principal' && slug === 'school-alpha')
        return alphaPrincipalContext;
      if (userId === 'user-alpha-teacher' && slug === 'school-alpha') return alphaTeacherContext;
      if (userId === 'user-alpha-owner' && slug === 'school-alpha') return alphaOwnerContext;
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
        [hashSessionToken('alpha-owner-token')]: {
          id: 'sess-alpha-owner',
          userId: 'user-alpha-owner',
          email: 'owner@alpha.test',
          fullName: 'Alpha Owner',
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

function createMockAttendanceRepository(): AttendanceRepository {
  return {
    listActiveAcademicSessions: vi.fn(async () => []),
    listAvailableClasses: vi.fn(async () => []),
    listAvailableSections: vi.fn(async () => []),
    listSessions: vi.fn(async (input) => [
      {
        id: UUID_ATTENDANCE_SESSION,
        classOfferingId: UUID_CLASS_OFFERING,
        schoolClassId: UUID_CLASS_OFFERING,
        className: input.institutionId === 'inst-beta' ? 'Beta Class 1' : 'Alpha Class 1',
        academicSessionId: UUID_SESSION,
        attendanceDate: input.date,
        sectionOfferingId: null,
        sectionLabel: null,
        status: 'draft',
        summary: input.limitedSummary
          ? { total: 10, present: 9, absent: 1 }
          : { total: 10, present: 9, absent: 1, leave: 0, excused: 0, halfDay: 0 },
      },
    ]),
    createSession: vi.fn(async (input) => ({
      id: UUID_ATTENDANCE_SESSION,
      classOfferingId: input.classOfferingId,
      academicSessionId: input.academicSessionId,
      schoolClassId: UUID_CLASS_OFFERING,
      sectionOfferingId: input.sectionOfferingId ?? null,
      attendanceDate: input.attendanceDate,
      status: 'draft',
    })),
    getSessionDetail: vi.fn(async () => ({
      session: { id: UUID_ATTENDANCE_SESSION, status: 'draft' },
      roster: [],
      summary: { rosterCount: 0, markedCount: 0, unmarkedCount: 0 },
    })),
    markRecords: vi.fn(async (input) => ({
      sessionId: input.sessionId,
      markedCount: input.records.length,
    })),
    submitSession: vi.fn(async (input) => ({
      id: input.sessionId,
      status: 'submitted',
      submittedAt: new Date('2026-04-01T10:00:00.000Z'),
    })),
    reopenSession: vi.fn(async (input) => ({
      id: input.sessionId,
      status: 'reopened',
      reopenedAt: new Date('2026-04-01T11:00:00.000Z'),
      reopenReason: input.reason,
    })),
    correctRecord: vi.fn(async (input) => ({
      id: input.recordId,
      previousStatus: 'absent',
      newStatus: input.newStatus,
      reason: input.reason,
      createdAt: new Date('2026-04-01T11:05:00.000Z'),
    })),
  };
}

describe('attendance API access controls', () => {
  const app = createServer();

  it('requires authentication before listing attendance sessions', async () => {
    const response = await request(app).get('/api/v1/attendance/sessions?date=2026-12-16');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating an attendance session', async () => {
    const response = await request(app).post('/api/v1/attendance/sessions').send({});
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before marking attendance', async () => {
    const response = await request(app)
      .post('/api/v1/attendance/sessions/11111111-1111-4111-8111-111111111111/records')
      .send({ records: [] });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('attendance unit-level authorization, Principal-only reopen, and tenant context', () => {
  let authRepo: AuthRepository;
  let attendanceRepo: AttendanceRepository;
  let app: Express;

  beforeEach(() => {
    authRepo = createMockAuthRepository();
    attendanceRepo = createMockAttendanceRepository();
    app = express();
    app.use(express.json());
    app.use('/api/v1/attendance', createAttendanceRouter(attendanceRepo, authRepo));
    app.use(createErrorHandler());
  });

  it('denies cross-tenant attendance access and scopes session queries by server institutionId', async () => {
    const denied = await request(app)
      .get('/api/v1/attendance/sessions?date=2026-04-01')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-beta');
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('INSTITUTION_ACCESS_DENIED');

    const alpha = await request(app)
      .get('/api/v1/attendance/sessions?date=2026-04-01')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha');
    const beta = await request(app)
      .get('/api/v1/attendance/sessions?date=2026-04-01')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-beta-principal', 'sess-beta-principal')}`,
      )
      .set('x-institution-slug', 'school-beta');

    expect(alpha.status).toBe(200);
    expect(alpha.body.data[0].className).toBe('Alpha Class 1');
    expect(beta.status).toBe(200);
    expect(beta.body.data[0].className).toBe('Beta Class 1');
    expect(attendanceRepo.listSessions).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        institutionId: 'inst-alpha',
        assignedClassOnly: false,
        limitedSummary: false,
      }),
    );
    expect(attendanceRepo.listSessions).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        institutionId: 'inst-beta',
        assignedClassOnly: false,
        limitedSummary: false,
      }),
    );
  });

  it('enforces Principal-only attendance.reopen and denies Teacher and School Owner', async () => {
    const teacherReopen = await request(app)
      .post(`/api/v1/attendance/sessions/${UUID_ATTENDANCE_SESSION}/reopen`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ reason: 'Need to correct a mis-marked student.' });
    expect(teacherReopen.status).toBe(403);
    expect(teacherReopen.body.error.code).toBe('FORBIDDEN');

    const ownerReopen = await request(app)
      .post(`/api/v1/attendance/sessions/${UUID_ATTENDANCE_SESSION}/reopen`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-owner', 'sess-alpha-owner')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({ reason: 'Owner attempting reopen without permission.' });
    expect(ownerReopen.status).toBe(403);
    expect(ownerReopen.body.error.code).toBe('FORBIDDEN');
    expect(attendanceRepo.reopenSession).not.toHaveBeenCalled();

    const principalReopen = await request(app)
      .post(`/api/v1/attendance/sessions/${UUID_ATTENDANCE_SESSION}/reopen`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ reason: 'Parent submitted verified late arrival note.' });
    expect(principalReopen.status).toBe(200);
    expect(attendanceRepo.reopenSession).toHaveBeenCalledWith({
      institutionId: 'inst-alpha',
      actorUserId: 'user-alpha-principal',
      sessionId: UUID_ATTENDANCE_SESSION,
      reason: 'Parent submitted verified late arrival note.',
    });
  });

  it('passes assignedClassOnly and limitedSummary flags based on role permissions', async () => {
    const ownerSessions = await request(app)
      .get('/api/v1/attendance/sessions?date=2026-04-01')
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-owner', 'sess-alpha-owner')}`)
      .set('x-institution-slug', 'school-alpha');
    expect(ownerSessions.status).toBe(200);
    expect(attendanceRepo.listSessions).toHaveBeenCalledWith(
      expect.objectContaining({
        institutionId: 'inst-alpha',
        assignedClassOnly: false,
        limitedSummary: true,
      }),
    );

    const teacherMark = await request(app)
      .post(`/api/v1/attendance/sessions/${UUID_ATTENDANCE_SESSION}/records`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({
        records: [{ studentPlacementId: UUID_PLACEMENT, status: 'present', isLate: true }],
      });
    expect(teacherMark.status).toBe(200);
    expect(attendanceRepo.markRecords).toHaveBeenCalledWith(
      expect.objectContaining({
        institutionId: 'inst-alpha',
        actorUserId: 'user-alpha-teacher',
        assignedClassOnly: true,
      }),
    );

    const ownerMarkDenied = await request(app)
      .post(`/api/v1/attendance/sessions/${UUID_ATTENDANCE_SESSION}/records`)
      .set('Cookie', `schoovanta_access=${signAccessToken('user-alpha-owner', 'sess-alpha-owner')}`)
      .set('x-institution-slug', 'school-alpha')
      .send({
        records: [{ studentPlacementId: UUID_PLACEMENT, status: 'present', isLate: false }],
      });
    expect(ownerMarkDenied.status).toBe(403);
    expect(ownerMarkDenied.body.error.code).toBe('FORBIDDEN');
  });

  it('preserves attendance validation and domain error mappings', async () => {
    const duplicatePlacement = await request(app)
      .post(`/api/v1/attendance/sessions/${UUID_ATTENDANCE_SESSION}/records`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({
        records: [
          { studentPlacementId: UUID_PLACEMENT, status: 'present', isLate: false },
          { studentPlacementId: UUID_PLACEMENT, status: 'absent', isLate: false },
        ],
      });
    expect(duplicatePlacement.status).toBe(400);
    expect(duplicatePlacement.body.error.code).toBe('VALIDATION_ERROR');

    vi.mocked(attendanceRepo.createSession).mockRejectedValueOnce(
      Object.assign(new Error('denied'), { code: 'ATTENDANCE_SCOPE_DENIED' }),
    );
    const scopeDenied = await request(app)
      .post('/api/v1/attendance/sessions')
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-teacher', 'sess-alpha-teacher')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({
        classOfferingId: UUID_CLASS_OFFERING,
        academicSessionId: UUID_SESSION,
        attendanceDate: '2026-04-01',
      });
    expect(scopeDenied.status).toBe(403);
    expect(scopeDenied.body.error.code).toBe('ATTENDANCE_SCOPE_DENIED');

    vi.mocked(attendanceRepo.correctRecord).mockRejectedValueOnce(
      Object.assign(new Error('not reopened'), { code: 'ATTENDANCE_SESSION_NOT_REOPENED' }),
    );
    const correctionNotReopened = await request(app)
      .post(`/api/v1/attendance/records/${UUID_RECORD}/corrections`)
      .set(
        'Cookie',
        `schoovanta_access=${signAccessToken('user-alpha-principal', 'sess-alpha-principal')}`,
      )
      .set('x-institution-slug', 'school-alpha')
      .send({ newStatus: 'present', reason: 'Verified attendance register correction.' });
    expect(correctionNotReopened.status).toBe(409);
    expect(correctionNotReopened.body.error.code).toBe('ATTENDANCE_SESSION_NOT_REOPENED');
  });
});
