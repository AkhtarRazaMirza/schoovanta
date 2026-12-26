import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import { createCsrfAndOriginMiddleware } from '../src/modules/auth/csrf.js';
import { createAttendanceRouter } from '../src/modules/attendance/router.js';
import type { AttendanceRepository } from '../src/modules/attendance/types.js';
import type { AuthRepository } from '../src/modules/auth/types.js';
import { createFeesRouter } from '../src/modules/fees/router.js';
import type { FeesRepository } from '../src/modules/fees/types.js';
import { createFinanceRouter } from '../src/modules/finance/router.js';
import { createImportsRouter } from '../src/modules/imports/router.js';
import type { ImportsRepository } from '../src/modules/imports/types.js';
import { createSchoolRouter } from '../src/modules/school/router.js';
import type { SchoolRepository } from '../src/modules/school/types.js';

const INST_A = '11111111-1111-4111-8111-111111111111';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESS_A = '22222222-2222-4222-8222-222222222222';
const BATCH_A = '33333333-3333-4333-8333-333333333333';
const STUDENT_A = '44444444-4444-4444-8444-444444444444';
const CAT_A = '55555555-5555-4555-8555-555555555555';
const METHOD_A = '66666666-6666-4666-8666-666666666666';
const CHARGE_A = '77777777-7777-4777-8777-777777777777';
const ATT_SESS_A = '88888888-8888-4888-8888-888888888888';

function createE2EAuthRepo(options?: {
  isActive?: boolean;
  permissions?: string[];
}): AuthRepository {
  const isActive = options?.isActive ?? true;
  const permissions = options?.permissions ?? [
    'institution.update',
    'student.import',
    'student.import.approve',
    'student.read.school',
    'fee_plan.read',
    'fee_plan.manage',
    'fee_charge.post',
    'payment.record',
    'fee_ledger.read',
    'attendance.reopen',
    'attendance.read',
    'report.attendance.read',
  ];
  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async () => ({
      id: INST_A,
      name: 'Schoovanta Demo School',
      slug: 'demo-school',
      timezone: 'Asia/Kolkata',
      status: 'active' as const,
      roles: ['school_owner'],
      permissions,
    })),
    findInstitutionContextById: vi.fn(async () => ({
      id: INST_A,
      name: 'Schoovanta Demo School',
      slug: 'demo-school',
      timezone: 'Asia/Kolkata',
      status: 'active' as const,
      roles: ['school_owner'],
      permissions,
    })),
    findSession: vi.fn(async () => undefined),
    findSessionById: vi.fn(async () => ({
      id: SESS_A,
      userId: USER_A,
      activeInstitutionId: INST_A,
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: null,
      email: 'owner@demo.test',
      fullName: 'School Owner',
      isActive,
    })),
    createSession: vi.fn(async () => SESS_A),
    revokeSession: vi.fn(async () => undefined),
    createPasswordResetToken: vi.fn(async () => undefined),
    findPasswordResetToken: vi.fn(async () => undefined),
    completePasswordReset: vi.fn(async () => false),
  };
}

function buildE2EApp(authRepo: AuthRepository) {
  const app = express();
  app.use(express.json());
  const csrfGuard = createCsrfAndOriginMiddleware({
    allowedOrigin: 'http://localhost:3000',
    onlyWhenAuthCookiePresent: true,
  });
  app.use('/api/v1/school', csrfGuard);
  app.use('/api/v1/imports', csrfGuard);
  app.use('/api/v1/fees', csrfGuard);
  app.use('/api/v1/attendance', csrfGuard);

  const schoolRepo = {
    updateInstitutionSettings: vi.fn(async (input: { name?: string; timezone?: string }) => ({
      id: INST_A,
      name: input.name ?? 'Schoovanta Demo School',
      slug: 'demo-school',
      timezone: input.timezone ?? 'Asia/Kolkata',
    })),
  } as unknown as SchoolRepository;

  const importsRepo: ImportsRepository = {
    stageBatch: vi.fn(async () => ({
      id: BATCH_A,
      status: 'validated',
      totalRows: 1,
      validRows: 1,
      errorRows: 0,
      duplicateRows: 0,
      validationSummary: { validRows: 1, errorRows: 0, duplicateRows: 0 },
    })),
    getBatch: vi.fn(async () => ({
      id: BATCH_A,
      status: 'validated',
      totalRows: 1,
      validRows: 1,
      errorRows: 0,
      duplicateRows: 0,
      validationSummary: { validRows: 1, errorRows: 0, duplicateRows: 0 },
    })),
    approveBatch: vi.fn(async () => 'approved' as const),
    commitBatch: vi.fn(async () => ({ ok: true as const, committedRows: 1 })),
  };

  const feesRepo: FeesRepository = {
    listCategories: vi.fn(async () => []),
    createCategory: vi.fn(async ({ code, name }) => ({
      id: CAT_A,
      code,
      name,
      isActive: true,
    })),
    listPaymentMethods: vi.fn(async () => []),
    createPaymentMethod: vi.fn(async ({ code, name }) => ({
      id: METHOD_A,
      code,
      name,
      isActive: true,
    })),
    createCharge: vi.fn(
      async ({ studentId, academicSessionId, feeCategoryId, title, amountPaise }) => ({
        id: CHARGE_A,
        studentId,
        academicSessionId,
        feeCategoryId,
        title,
        amountPaise,
        paidAmountPaise: 0,
        remainingBalancePaise: amountPaise,
        currency: 'INR',
        dueDate: null,
        status: 'due',
        payments: [],
      }),
    ),
    recordManualPayment: vi.fn(async ({ amountPaise }) => ({
      paymentId: '99999999-9999-4999-8999-999999999999',
      newStatus: amountPaise >= 10_000 ? 'paid' : 'partially_paid',
      paidAmountPaise: amountPaise,
      remainingBalancePaise: Math.max(0, 10_000 - amountPaise),
    })),
    getStudentFees: vi.fn(async () => [
      {
        id: CHARGE_A,
        studentId: STUDENT_A,
        academicSessionId: SESS_A,
        feeCategoryId: CAT_A,
        title: 'April Tuition',
        amountPaise: 10_000,
        paidAmountPaise: 10_000,
        remainingBalancePaise: 0,
        currency: 'INR',
        dueDate: null,
        status: 'paid',
        payments: [],
      },
    ]),
    getCollectionSummary: vi.fn(async () => ({
      totalChargedPaise: 10_000,
      totalCollectedPaise: 10_000,
      outstandingPaise: 0,
    })),
  };

  const attendanceRepo = {
    cancelSession: vi.fn(async () => ({ id: ATT_SESS_A, status: 'cancelled' })),
    getMonthlyReport: vi.fn(async () => ({
      sessionsCount: 1,
      presentCount: 1,
      absentCount: 0,
      lateCount: 0,
      leaveCount: 0,
      excusedCount: 0,
      halfDayCount: 0,
    })),
  } as unknown as AttendanceRepository;

  app.use('/api/v1/school', createSchoolRouter(schoolRepo, authRepo));
  app.use('/api/v1/imports', createImportsRouter(importsRepo, authRepo));
  app.use('/api/v1/fees', createFeesRouter(feesRepo, authRepo));
  app.use('/api/v1/finance', createFinanceRouter());
  app.use('/api/v1/attendance', createAttendanceRouter(attendanceRepo, authRepo));

  return app;
}

describe('Schoovanta V1 E2E HTTP Workflows (PRD Section 18.3)', () => {
  it('completes school settings, student import, V1 basic fees, DEC-028 containment, and attendance holiday/report', async () => {
    const app = buildE2EApp(createE2EAuthRepo());
    const token = signAccessToken(USER_A, SESS_A);
    const csrf = 'e2e-csrf-token-123';
    const authCookie = `schoovanta_access=${token}; schoovanta_csrf=${csrf}`;

    const settingsRes = await request(app)
      .patch('/api/v1/school/settings')
      .set('Cookie', authCookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({ name: 'Schoovanta Fatehpur Campus', timezone: 'Asia/Kolkata' });
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body.data.name).toBe('Schoovanta Fatehpur Campus');

    const stageRes = await request(app)
      .post('/api/v1/imports/batches')
      .set('Cookie', authCookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({
        academicSessionId: SESS_A,
        rows: [{ admissionNo: 'ADM-101', fullName: 'Aarav Singh' }],
      });
    expect(stageRes.status).toBe(201);

    const approveRes = await request(app)
      .post(`/api/v1/imports/batches/${BATCH_A}/approve`)
      .set('Cookie', authCookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({});
    expect(approveRes.status).toBe(200);

    const commitRes = await request(app)
      .post(`/api/v1/imports/batches/${BATCH_A}/commit`)
      .set('Cookie', authCookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({});
    expect(commitRes.status).toBe(200);
    expect(commitRes.body.data.committedRows).toBe(1);

    const catRes = await request(app)
      .post('/api/v1/fees/categories')
      .set('Cookie', authCookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({ code: 'TUITION', name: 'Tuition Fee' });
    expect(catRes.status).toBe(201);

    const methodRes = await request(app)
      .post('/api/v1/fees/payment-methods')
      .set('Cookie', authCookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({ code: 'CASH', name: 'Cash' });
    expect(methodRes.status).toBe(201);

    const chargeRes = await request(app)
      .post('/api/v1/fees/charges')
      .set('Cookie', authCookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({
        studentId: STUDENT_A,
        academicSessionId: SESS_A,
        feeCategoryId: CAT_A,
        title: 'April Tuition',
        amountPaise: 10_000,
      });
    expect(chargeRes.status).toBe(201);

    const payRes = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', authCookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({
        feeRecordId: CHARGE_A,
        studentId: STUDENT_A,
        academicSessionId: SESS_A,
        paymentMethodId: METHOD_A,
        amountPaise: 10_000,
        paidOn: '2026-04-05',
        idempotencyKey: 'e2e-pay-1',
      });
    expect(payRes.status).toBe(201);
    expect(payRes.body.data.newStatus).toBe('paid');

    const summaryRes = await request(app).get('/api/v1/fees/summary').set('Cookie', authCookie);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.data.totalCollectedPaise).toBe(10_000);

    // DEC-028: Legacy finance endpoints remain contained with 404
    const legacyFinanceRes = await request(app)
      .get('/api/v1/finance/plans')
      .set('Cookie', authCookie);
    expect(legacyFinanceRes.status).toBe(404);

    // Holiday / cancelled attendance session + monthly report
    const cancelRes = await request(app)
      .post(`/api/v1/attendance/sessions/${ATT_SESS_A}/cancel`)
      .set('Cookie', authCookie)
      .set('Origin', 'http://localhost:3000')
      .set('x-csrf-token', csrf)
      .send({ reason: 'Public holiday' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('cancelled');

    const reportRes = await request(app)
      .get(`/api/v1/attendance/reports/monthly?academicSessionId=${SESS_A}&month=2026-04`)
      .set('Cookie', authCookie);
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.data.summary.sessionsCount).toBe(1);
  });

  it('rejects cookie-authenticated mutations without CSRF/Origin and rejects deactivated users', async () => {
    const activeApp = buildE2EApp(createE2EAuthRepo());
    const token = signAccessToken(USER_A, SESS_A);

    const missingCsrf = await request(activeApp)
      .post('/api/v1/fees/categories')
      .set('Cookie', [`schoovanta_access=${token}`])
      .send({ code: 'LAB', name: 'Lab Fee' });
    expect(missingCsrf.status).toBe(403);

    const inactiveApp = buildE2EApp(createE2EAuthRepo({ isActive: false }));
    const deactivatedRes = await request(inactiveApp)
      .get('/api/v1/fees/summary')
      .set('Cookie', `schoovanta_access=${token}`);
    expect(deactivatedRes.status).toBe(401);
  });
});
