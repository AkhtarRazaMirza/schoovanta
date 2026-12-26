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
  it('serves the protected platform overview and requires a fresh MFA challenge to restore an institution', async () => {
    const authRepo = createAuthRepo([]);
    const institutionId = '22222222-2222-4222-8222-222222222222';
    const overview = {
      totalSchools: 1,
      activeSchools: 0,
      onboardingSchools: 0,
      restrictedSchools: 0,
      suspendedSchools: 1,
      totalStudents: 7,
      institutions: [
        {
          id: institutionId,
          name: 'School A',
          slug: 'school-a',
          status: 'suspended',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          studentCount: 7,
        },
      ],
    };
    const platformRepo: PlatformRepository = {
      hasPlatformRole: vi.fn(async () => true),
      hasPlatformPermission: vi.fn(
        async (_userId, permission) => permission === 'platform.maintenance.read',
      ),
      getPlatformOverview: vi.fn(async () => overview),
      suspendInstitution: vi.fn(async () => 'suspended' as const),
      restoreInstitution: vi.fn(async () => ({ ok: true as const, status: 'active' as const })),
      findUserEmail: vi.fn(async () => 'owner@platform.test'),
      findTotpFactorByStatus: vi.fn(async () => ({
        id: 'f1',
        userId: 'user-1',
        status: 'active' as const,
        keyVersion: 'v1',
        encryptedSecret: 'ciphertext',
        iv: 'iv',
        authTag: 'tag',
        lastVerifiedStep: 1,
      })),
      createPendingTotpFactor: vi.fn(async () => ({ id: 'f1' })),
      activatePendingTotpFactor: vi.fn(async () => true),
      createActionMfaChallenge: vi.fn(async () => ({
        challengeId: '33333333-3333-4333-8333-333333333333',
      })),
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

    const overviewResponse = await request(app)
      .get('/platform/overview')
      .set('Cookie', `schoovanta_access=${token}`);
    expect(overviewResponse.status).toBe(200);
    expect(overviewResponse.body.data.totalStudents).toBe(7);
    expect(platformRepo.getPlatformOverview).toHaveBeenCalledOnce();

    const restoreWithoutChallenge = await request(app)
      .post(`/platform/institutions/${institutionId}/restore`)
      .set('Cookie', `schoovanta_access=${token}`)
      .send({ reason: 'Incident investigation completed.' });
    expect(restoreWithoutChallenge.status).toBe(403);
    expect(restoreWithoutChallenge.body.error.code).toBe('FRESH_MFA_REQUIRED');
    expect(platformRepo.restoreInstitution).not.toHaveBeenCalled();

    const restoreWithChallenge = await request(app)
      .post(`/platform/institutions/${institutionId}/restore`)
      .set('Cookie', `schoovanta_access=${token}`)
      .send({
        challengeId: '33333333-3333-4333-8333-333333333333',
        reason: 'Incident investigation completed.',
      });
    expect(restoreWithChallenge.status).toBe(200);
    expect(platformRepo.consumeMfaChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'platform.institution.restore',
        institutionId,
        userId: 'user-1',
      }),
    );
    expect(platformRepo.restoreInstitution).toHaveBeenCalledOnce();
  });

  it('enforces Platform Owner authorization and MFA on suspend/restore', async () => {
    const authRepo = createAuthRepo([]);
    const platformRepo: PlatformRepository = {
      hasPlatformRole: vi.fn(async () => false),
      hasPlatformPermission: vi.fn(async () => false),
      suspendInstitution: vi.fn(async () => 'suspended' as const),
      restoreInstitution: vi.fn(async () => ({ ok: true as const, status: 'active' as const })),
      findUserEmail: vi.fn(async () => 'owner@platform.test'),
      findTotpFactorByStatus: vi.fn(async () => ({
        id: 'f1',
        userId: 'user-1',
        status: 'active' as const,
        keyVersion: 'v1',
        encryptedSecret: 'ciphertext',
        iv: 'iv',
        authTag: 'tag',
        lastVerifiedStep: 1,
      })),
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
    expect(suspendRes.status).toBe(403);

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

  it('enforces institution.update on PATCH /school/settings and membership.invite on POST /people/invitations', async () => {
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
    app.use('/school', createSchoolRouter(schoolRepo, createAuthRepo(['institution.update'])));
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
      'report.attendance.read',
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

    const limitedFeeApp = express();
    limitedFeeApp.use(express.json());
    limitedFeeApp.use(
      '/fees',
      createFeesRouter(feesRepo, createAuthRepo(['fee_ledger.read.limited'])),
    );
    const principalFeeSummary = await request(limitedFeeApp)
      .get('/fees/summary')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(principalFeeSummary.status).toBe(200);

    const noFeeAccessApp = express();
    noFeeAccessApp.use(express.json());
    noFeeAccessApp.use('/fees', createFeesRouter(feesRepo, createAuthRepo([])));
    const teacherFeeSummary = await request(noFeeAccessApp)
      .get('/fees/summary')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(teacherFeeSummary.status).toBe(403);

    const attReport = await request(app)
      .get(
        '/attendance/reports/monthly?academicSessionId=55555555-5555-4555-8555-555555555555&month=2026-12',
      )
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(attReport.status).toBe(200);
    expect(attReport.body.data.summary).toEqual([{ status: 'present', count: 12 }]);
    expect(attendanceRepo.getMonthlyReport).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', assignedClassOnly: false }),
    );

    const teacherReportRepo = {
      getMonthlyReport: vi.fn(async () => [{ status: 'present', count: 4 }]),
    } as unknown as AttendanceRepository;
    const teacherReportApp = express();
    teacherReportApp.use(express.json());
    teacherReportApp.use(
      '/attendance',
      createAttendanceRouter(
        teacherReportRepo,
        createAuthRepo(['report.attendance.read.assigned_class']),
      ),
    );
    const teacherReport = await request(teacherReportApp)
      .get(
        '/attendance/reports/monthly?academicSessionId=55555555-5555-4555-8555-555555555555&month=2026-12',
      )
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(teacherReport.status).toBe(200);
    expect(teacherReportRepo.getMonthlyReport).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', assignedClassOnly: true }),
    );

    const accountantReportApp = express();
    accountantReportApp.use(express.json());
    accountantReportApp.use(
      '/attendance',
      createAttendanceRouter(teacherReportRepo, createAuthRepo(['attendance.read.limited'])),
    );
    const accountantReport = await request(accountantReportApp)
      .get(
        '/attendance/reports/monthly?academicSessionId=55555555-5555-4555-8555-555555555555&month=2026-12',
      )
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(accountantReport.status).toBe(403);
  });

  it('enforces Platform Owner route authorization, support grants, and migration governance', async () => {
    const authRepo = createAuthRepo([]);
    const platformOwnerRepo: PlatformRepository = {
      hasPlatformRole: vi.fn(async (_uid, role) => role === 'platform_owner'),
      hasPlatformPermission: vi.fn(async (_uid, permission) =>
        [
          'platform.school.suspend',
          'platform.support.revoke',
          'platform.support.history.read',
          'platform.audit.read',
          'platform.migration.execute_approved',
        ].includes(permission),
      ),
      findUserEmail: vi.fn(async () => 'owner@platform.test'),
      findTotpFactorByStatus: vi.fn(async () => ({
        id: 'f1',
        userId: 'user-1',
        status: 'active' as const,
        keyVersion: 'v1',
        encryptedSecret: 'ciphertext',
        iv: 'iv',
        authTag: 'tag',
        lastVerifiedStep: 1,
      })),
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
      revokeSupportAccessGrant: vi.fn(async () => true),
      listSupportAccessHistory: vi.fn(async () => []),
      listPlatformAuditEvents: vi.fn(async () => []),
      executeProductionMigration: vi.fn(async () => ({
        ok: false as const,
        reason: 'self_approval_forbidden' as const,
      })),
    };

    const platformOwnerApp = express();
    platformOwnerApp.use(express.json());
    platformOwnerApp.use('/platform', createPlatformRouter(platformOwnerRepo, authRepo));
    const token = signAccessToken('user-1', 'sess-1');

    const supportHistory = await request(platformOwnerApp)
      .get('/platform/support-grants/history?page=2&pageSize=25')
      .set('Cookie', `schoovanta_access=${token}`);
    expect(supportHistory.status).toBe(200);
    expect(platformOwnerRepo.listSupportAccessHistory).toHaveBeenCalledWith(25, 25);

    const ownerAudit = await request(platformOwnerApp)
      .get('/platform/audit?page=1&pageSize=10')
      .set('Cookie', `schoovanta_access=${token}`);
    expect(ownerAudit.status).toBe(200);
    expect(platformOwnerRepo.listPlatformAuditEvents).toHaveBeenCalledWith(10, 0, false);

    const revokeAsOwner = await request(platformOwnerApp)
      .post('/platform/support-grants/44444444-4444-4444-8444-444444444444/revoke')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({
        reason: 'Support case closed; revoke temporary access.',
        challengeId: '11111111-1111-4111-8111-111111111111',
      });
    expect(revokeAsOwner.status).toBe(200);
    expect(platformOwnerRepo.revokeSupportAccessGrant).toHaveBeenCalled();

    // Self-approval on migration execution is forbidden (403)
    const selfMigExec = await request(platformOwnerApp)
      .post('/platform/migrations/execute')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({
        approvalEventId: '22222222-2222-4222-8222-222222222222',
        migrationName: '0030_future.sql',
        checksum: 'sha256-checksum-1',
      });
    expect(selfMigExec.status).toBe(403);

    const unenrolledOwnerRepo: PlatformRepository = {
      ...platformOwnerRepo,
      findTotpFactorByStatus: vi.fn(async () => undefined),
    };
    const unenrolledOwnerApp = express();
    unenrolledOwnerApp.use(express.json());
    unenrolledOwnerApp.use('/platform', createPlatformRouter(unenrolledOwnerRepo, authRepo));
    const unenrolledSuspend = await request(unenrolledOwnerApp)
      .post('/platform/institutions/22222222-2222-4222-8222-222222222222/suspend')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({ reason: 'Contain suspected account compromise.' });
    expect(unenrolledSuspend.status).toBe(403);
    expect(unenrolledSuspend.body.error.code).toBe('TOTP_NOT_ENROLLED');

    const permissionCheckUnavailableRepo = {
      ...platformOwnerRepo,
      hasPlatformPermission: undefined,
    } as unknown as PlatformRepository;
    const permissionCheckUnavailableApp = express();
    permissionCheckUnavailableApp.use(express.json());
    permissionCheckUnavailableApp.use(
      '/platform',
      createPlatformRouter(permissionCheckUnavailableRepo, authRepo),
    );
    const permissionCheckUnavailable = await request(permissionCheckUnavailableApp)
      .post('/platform/institutions/22222222-2222-4222-8222-222222222222/suspend')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({ reason: 'Contain suspected account compromise.' });
    expect(permissionCheckUnavailable.status).toBe(503);
    expect(permissionCheckUnavailable.body.error.code).toBe('PLATFORM_AUTHORIZATION_UNAVAILABLE');

    // Platform Owner checks: support grant duration limit -> 400; audit remains accessible.
    const ownerRepo: PlatformRepository = {
      ...platformOwnerRepo,
      hasPlatformRole: vi.fn(async (_uid, role) => role === 'platform_owner'),
      hasPlatformPermission: vi.fn(async () => true),
      approveSupportAccessGrant: vi.fn(async () => ({
        ok: true as const,
        startsAt: new Date(),
        expiresAt: new Date(Date.now() + 3600_000),
      })),
    };
    const ownerApp = express();
    ownerApp.use(express.json());
    ownerApp.use('/platform', createPlatformRouter(ownerRepo, authRepo));

    const ownerAuditWithSensitiveDetails = await request(ownerApp)
      .get('/platform/audit')
      .set('Cookie', `schoovanta_access=${token}`);
    expect(ownerAuditWithSensitiveDetails.status).toBe(200);
    expect(ownerRepo.listPlatformAuditEvents).toHaveBeenCalledWith(50, 0, true);

    const over120m = await request(ownerApp)
      .post('/platform/support-grants/44444444-4444-4444-8444-444444444444/approve')
      .set('Cookie', `schoovanta_access=${token}`)
      .send({
        durationMinutes: 121,
        challengeId: '11111111-1111-4111-8111-111111111111',
      });
    expect(over120m.status).toBe(400);
  });
});
