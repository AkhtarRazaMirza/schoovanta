import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import type { AuthRepository } from '../src/modules/auth/types.js';
import { createAttendanceRouter } from '../src/modules/attendance/router.js';
import type { AttendanceRepository } from '../src/modules/attendance/types.js';
import { createFeesRouter } from '../src/modules/fees/router.js';
import type { FeesRepository } from '../src/modules/fees/types.js';
import { createImportsRouter } from '../src/modules/imports/router.js';
import type { ImportsRepository } from '../src/modules/imports/types.js';
import { createPeopleRouter } from '../src/modules/people/router.js';
import type { PeopleRepository } from '../src/modules/people/types.js';
import { createPlatformRouter } from '../src/modules/platform/router.js';
import type { PlatformRepository } from '../src/modules/platform/types.js';
import { createSchoolRouter } from '../src/modules/school/router.js';
import type { SchoolRepository } from '../src/modules/school/types.js';

function createAuthRepo(permissions: string[]): AuthRepository {
  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async () => ({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'School A',
      slug: 'school-a',
      timezone: 'Asia/Kolkata',
      status: 'active' as const,
      roles: ['school_owner'],
      permissions,
    })),
    findSession: vi.fn(async () => undefined),
    findSessionById: vi.fn(async () => ({
      id: 'sess-1',
      userId: 'user-1',
      activeInstitutionId: null,
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: null,
      email: 'user@school.test',
      fullName: 'User',
      isActive: true,
    })),
    createSession: vi.fn(async () => 'sess-1'),
    revokeSession: vi.fn(async () => undefined),
    createPasswordResetToken: vi.fn(async () => undefined),
    findPasswordResetToken: vi.fn(async () => undefined),
    completePasswordReset: vi.fn(async () => false),
  };
}

describe('Days 6-24 V1 API Routes & RBAC', () => {
  it('enforces Platform Admin vs Platform Owner permissions on suspend/restore', async () => {
    const authRepo = createAuthRepo([]);
    const platformRepo: PlatformRepository = {
      hasPlatformRole: vi.fn(async (_uid, role) => role === 'platform_administrator'),
      hasPlatformPermission: vi.fn(async (_uid, perm) => perm === 'platform.institution.suspend'),
      suspendInstitution: vi.fn(async () => 'suspended' as const),
      restoreInstitution: vi.fn(async () => ({ ok: true as const, status: 'active' as const })),
      findUserEmail: vi.fn(async () => 'admin@platform.test'),
      findTotpFactorByStatus: vi.fn(async () => undefined),
      createPendingTotpFactor: vi.fn(async () => ({ id: 'f1' })),
      activatePendingTotpFactor: vi.fn(async () => true),
      createActionMfaChallenge: vi.fn(async () => undefined),
      consumeMfaChallenge: vi.fn(async () => true),
      consumeBackupCode: vi.fn(async () => true),
      regenerateBackupCodes: vi.fn(async () => ({ ok: true as const, notificationId: 'n1' })),
      resetTotpForManualRecovery: vi.fn(async () => undefined),
      listSecurityNotifications: vi.fn(async () => []),
      requestManualNotificationRetry: vi.fn(async () => 'scheduled' as const),
      reconcileOutboxDeliveryUnknown: vi.fn(async () => true),
    };

    const app = express();
    app.use(express.json());
    app.use('/platform', createPlatformRouter(platformRepo, authRepo));
    const token = signAccessToken('user-1', 'sess-1');

    const suspendRes = await request(app)
      .post('/platform/institutions/22222222-2222-4222-8222-222222222222/suspend')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({ reason: 'Suspected credential compromise' });
    expect(suspendRes.status).toBe(200);

    const restoreDenied = await request(app)
      .post('/platform/institutions/22222222-2222-4222-8222-222222222222/restore')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({
        challengeId: '11111111-1111-4111-8111-111111111111',
        reason: 'Incident cleared',
      });
    expect(restoreDenied.status).toBe(403);
    expect(restoreDenied.body.error.code).toBe('PLATFORM_OWNER_REQUIRED');
  });

  it('enforces institution.manage on PATCH /school/settings and membership.invite on POST /people/invitations', async () => {
    const token = signAccessToken('user-1', 'sess-1');
    const schoolRepo = {
      getInstitutionWorkspace: vi.fn(),
      updateInstitutionSettings: vi.fn(async () => ({
        institution: {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Updated School',
          slug: 'school-a',
          status: 'active',
          timezone: 'Asia/Kolkata',
          locale: 'en-IN',
          currency: 'INR',
        },
        settings: { attendancePolicy: {}, calendarPolicy: {} },
      })),
    } as unknown as SchoolRepository;

    const peopleRepo = {
      inviteStaffMember: vi.fn(async () => ({ invitationId: 'inv-staff-1' })),
    } as unknown as PeopleRepository;

    const app = express();
    app.use(express.json());
    app.use('/school', createSchoolRouter(schoolRepo, createAuthRepo(['institution.manage'])));
    app.use('/people', createPeopleRouter(peopleRepo, createAuthRepo(['membership.invite'])));

    const patchRes = await request(app)
      .patch('/school/settings')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ name: 'Updated School' });
    expect(patchRes.status).toBe(200);

    const rejectOwnerInvite = await request(app)
      .post('/people/invitations')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ invitedEmail: 'x@school.test', intendedRole: 'school_owner' });
    expect(rejectOwnerInvite.status).toBe(400);

    const inviteTeacher = await request(app)
      .post('/people/invitations')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ invitedEmail: 'teacher@school.test', intendedRole: 'teacher' });
    expect(inviteTeacher.status).toBe(201);
  });

  it('enforces student import staging, approval gate, V1 manual fees, and monthly attendance report', async () => {
    const token = signAccessToken('user-1', 'sess-1');
    const authRepo = createAuthRepo([
      'student.import',
      'student.import.approve',
      'fee_plan.manage',
      'fee_charge.post',
      'payment.record',
      'fee_ledger.read',
      'attendance.read',
    ]);

    const importsRepo: ImportsRepository = {
      stageBatch: vi.fn(async () => ({
        id: '44444444-4444-4444-8444-444444444444',
        status: 'validated',
        totalRows: 1,
        validRows: 1,
        errorRows: 0,
        duplicateRows: 0,
        validationSummary: { validRows: 1, errorRows: 0, duplicateRows: 0 },
      })),
      getBatch: vi.fn(async () => undefined),
      approveBatch: vi.fn(async () => 'approved' as const),
      commitBatch: vi.fn(async () => ({ ok: false as const, reason: 'not_approved' as const })),
    };

    const feesRepo = {
      recordManualPayment: vi.fn(async () => {
        const err = new Error('dup');
        (err as { code?: string }).code = '23505';
        throw err;
      }),
      getCollectionSummary: vi.fn(async () => ({
        totalChargedPaise: 5000,
        totalCollectedPaise: 2000,
        outstandingPaise: 3000,
      })),
    } as unknown as FeesRepository;

    const attendanceRepo = {
      getMonthlyReport: vi.fn(async () => [{ status: 'present', count: 12 }]),
    } as unknown as AttendanceRepository;

    const app = express();
    app.use(express.json());
    app.use('/imports', createImportsRouter(importsRepo, authRepo));
    app.use('/fees', createFeesRouter(feesRepo, authRepo));
    app.use('/attendance', createAttendanceRouter(attendanceRepo, authRepo));

    const stageRes = await request(app)
      .post('/imports/batches')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({
        academicSessionId: '55555555-5555-4555-8555-555555555555',
        rows: [{ admissionNo: 'ADM-1', fullName: 'Aarav Sharma' }],
      });
    expect(stageRes.status).toBe(201);

    const commitUnapproved = await request(app)
      .post('/imports/batches/44444444-4444-4444-8444-444444444444/commit')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({});
    expect(commitUnapproved.status).toBe(409);
    expect(commitUnapproved.body.error.code).toBe('IMPORT_BATCH_NOT_APPROVED');

    const dupPay = await request(app)
      .post('/fees/payments')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({
        feeRecordId: '66666666-6666-4666-8666-666666666666',
        studentId: '77777777-7777-4777-8777-777777777777',
        academicSessionId: '55555555-5555-4555-8555-555555555555',
        paymentMethodId: '88888888-8888-4888-8888-888888888888',
        amountPaise: 2000,
        paidOn: '2026-12-22',
        idempotencyKey: 'idem-key-12345',
      });
    expect(dupPay.status).toBe(409);
    expect(dupPay.body.error.code).toBe('DUPLICATE_PAYMENT_IDEMPOTENCY');

    const feeSummary = await request(app)
      .get('/fees/summary')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(feeSummary.status).toBe(200);
    expect(feeSummary.body.data.outstandingPaise).toBe(3000);

    const attReport = await request(app)
      .get(
        '/attendance/reports/monthly?academicSessionId=55555555-5555-4555-8555-555555555555&month=2026-12',
      )
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(attReport.status).toBe(200);
    expect(attReport.body.data.summary).toEqual([{ status: 'present', count: 12 }]);
  });

  it('enforces Day 6 route-level authorization and negative checks for platform admin creation, support grants, and migration governance', async () => {
    const authRepo = createAuthRepo([]);
    const adminRepo: PlatformRepository = {
      hasPlatformRole: vi.fn(async (_uid, role) => role === 'platform_administrator'),
      hasPlatformPermission: vi.fn(async () => true),
      findUserEmail: vi.fn(async () => 'admin@platform.test'),
      findTotpFactorByStatus: vi.fn(async () => undefined),
      createPendingTotpFactor: vi.fn(async () => ({ id: 'f1' })),
      activatePendingTotpFactor: vi.fn(async () => true),
      createActionMfaChallenge: vi.fn(async () => undefined),
      consumeMfaChallenge: vi.fn(async () => true),
      consumeBackupCode: vi.fn(async () => true),
      regenerateBackupCodes: vi.fn(async () => ({ ok: true as const, notificationId: 'n1' })),
      resetTotpForManualRecovery: vi.fn(async () => undefined),
      listSecurityNotifications: vi.fn(async () => []),
      requestManualNotificationRetry: vi.fn(async () => 'scheduled' as const),
      reconcileOutboxDeliveryUnknown: vi.fn(async () => true),
      executeProductionMigration: vi.fn(async () => ({
        ok: false as const,
        reason: 'self_approval_forbidden' as const,
      })),
    };

    const adminApp = express();
    adminApp.use(express.json());
    adminApp.use('/platform', createPlatformRouter(adminRepo, authRepo));
    const token = signAccessToken('user-1', 'sess-1');

    // Platform Admin cannot create another Platform Admin (Owner-only)
    const adminCreateDenied = await request(adminApp)
      .post('/platform/administrators')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({
        email: 'newadmin@test.local',
        fullName: 'New Admin',
        confirm: true,
        challengeId: '11111111-1111-4111-8111-111111111111',
      });
    expect(adminCreateDenied.status).toBe(403);

    // Self-approval on migration execution is forbidden (403)
    const selfMigExec = await request(adminApp)
      .post('/platform/migrations/execute')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({
        approvalEventId: '22222222-2222-4222-8222-222222222222',
        migrationName: '0030_future.sql',
        checksum: 'sha256-checksum-1',
      });
    expect(selfMigExec.status).toBe(403);

    // Platform Owner checks: missing fresh MFA -> 403; >120m support grant -> 400; valid -> 201/200
    const ownerRepo: PlatformRepository = {
      ...adminRepo,
      hasPlatformRole: vi.fn(async (_uid, role) => role === 'platform_owner'),
      createPlatformAdministrator: vi.fn(async () => ({
        ok: true as const,
        userId: '33333333-3333-4333-8333-333333333333',
        notifiedAdminCount: 2,
      })),
      approveSupportAccessGrant: vi.fn(async () => ({
        ok: true as const,
        startsAt: new Date(),
        expiresAt: new Date(Date.now() + 3600_000),
      })),
    };
    const ownerApp = express();
    ownerApp.use(express.json());
    ownerApp.use('/platform', createPlatformRouter(ownerRepo, authRepo));

    const missingMfa = await request(ownerApp)
      .post('/platform/administrators')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({ email: 'newadmin@test.local', fullName: 'New Admin', confirm: true });
    expect(missingMfa.status).toBe(403);

    const over120m = await request(ownerApp)
      .post('/platform/support-grants/44444444-4444-4444-8444-444444444444/approve')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({
        durationMinutes: 121,
        challengeId: '11111111-1111-4111-8111-111111111111',
      });
    expect(over120m.status).toBe(400);

    const okAdmin = await request(ownerApp)
      .post('/platform/administrators')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({
        email: 'newadmin@test.local',
        fullName: 'New Admin',
        confirm: true,
        challengeId: '11111111-1111-4111-8111-111111111111',
      });
    expect(okAdmin.status).toBe(201);
  });
});
