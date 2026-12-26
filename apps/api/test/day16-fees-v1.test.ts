import './require-disposable-database.js';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/config/db.js';

afterAll(async () => {
  await pool.end();
});

describe('Day 16 — Simplified Fees V1 Hardening, Concurrency, Idempotency & RBAC (PG 17)', () => {
  it('enforces overpayment guard, server-derived student/session, idempotent replay/conflict, active category/method, >32-bit summary, 5-role RBAC, and two-tenant isolation', async () => {
    const { createHash, randomUUID } = await import('node:crypto');
    const request = (await import('supertest')).default;
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const {
      academicSessions,
      auditEvents,
      feeCategories,
      feePayments,
      institutionMemberships,
      institutionPaymentMethods,
      institutions,
      membershipRoles,
      sessions,
      students,
      users,
    } = await import('../src/db/schema.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { signAccessToken } = await import('../src/modules/auth/jwt.js');

    await seedPermissions();
    const app = createServer(async () => undefined);
    const suffix = randomUUID().slice(0, 8);
    const csrf = `d16-csrf-${suffix}`;
    const mutHeaders = { Origin: 'http://localhost:3000', 'x-csrf-token': csrf };
    const passwordHash = await hashPassword('Day16StrongPass!123');
    const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');

    async function createActor(
      emailPrefix: string,
      fullName: string,
      institutionId: string,
      role: 'school_owner' | 'principal' | 'school_administrator' | 'accountant' | 'teacher',
    ) {
      const [user] = await db
        .insert(users)
        .values({
          email: `${emailPrefix}-${suffix}@schoovanta.test`,
          fullName,
          passwordHash,
          isActive: true,
        })
        .returning({ id: users.id });
      const [membership] = await db
        .insert(institutionMemberships)
        .values({
          institutionId,
          userId: user.id,
          status: 'active',
          joinedAt: new Date(),
        })
        .returning({ id: institutionMemberships.id });
      await db.insert(membershipRoles).values({
        institutionId,
        membershipId: membership.id,
        role,
      });
      const sessionId = randomUUID();
      await db.insert(sessions).values({
        id: sessionId,
        userId: user.id,
        activeInstitutionId: institutionId,
        tokenHash: hashToken(`${emailPrefix}-${suffix}`),
        expiresAt: new Date(Date.now() + 3600_000),
      });
      const cookie = `schoovanta_access=${signAccessToken(user.id, sessionId)}; schoovanta_csrf=${csrf}`;
      return { userId: user.id, membershipId: membership.id, sessionId, cookie };
    }

    const [instA] = await db
      .insert(institutions)
      .values({ name: `Day 16 School A ${suffix}`, slug: `d16-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `Day 16 School B ${suffix}`, slug: `d16-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });

    const ownerA = await createActor('owner-a', 'Owner A', instA.id, 'school_owner');
    const accountantA = await createActor('acct-a', 'Accountant A', instA.id, 'accountant');
    const principalA = await createActor('prin-a', 'Principal A', instA.id, 'principal');
    const adminA = await createActor('admin-a', 'Admin A', instA.id, 'school_administrator');
    const teacherA = await createActor('teach-a', 'Teacher A', instA.id, 'teacher');
    const ownerB = await createActor('owner-b', 'Owner B', instB.id, 'school_owner');

    const [ayA1] = await db
      .insert(academicSessions)
      .values({
        institutionId: instA.id,
        name: `2026-27 ${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });
    const [ayA2] = await db
      .insert(academicSessions)
      .values({
        institutionId: instA.id,
        name: `2027-28 ${suffix}`,
        startsOn: '2027-04-01',
        endsOn: '2028-03-31',
        status: 'planned',
      })
      .returning({ id: academicSessions.id });

    const [stuA1] = await db
      .insert(students)
      .values({
        institutionId: instA.id,
        admissionNumber: `FEE-A1-${suffix}`,
        fullName: 'Aarav Fee Student',
        admissionDate: '2026-04-01',
        status: 'active',
      })
      .returning({ id: students.id });
    const [stuA2] = await db
      .insert(students)
      .values({
        institutionId: instA.id,
        admissionNumber: `FEE-A2-${suffix}`,
        fullName: 'Diya Fee Student',
        admissionDate: '2026-04-01',
        status: 'active',
      })
      .returning({ id: students.id });
    const [stuB] = await db
      .insert(students)
      .values({
        institutionId: instB.id,
        admissionNumber: `FEE-B1-${suffix}`,
        fullName: 'Tenant B Student',
        admissionDate: '2026-04-01',
        status: 'active',
      })
      .returning({ id: students.id });

    // 1. Setup categories & payment methods (Accountant + Owner allowed)
    const catRes = await request(app)
      .post('/api/v1/fees/categories')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({ code: `TUI-${suffix}`, name: 'Tuition Fee' });
    expect(catRes.status).toBe(201);
    const activeCatId = catRes.body.data.id as string;

    const [inactiveCat] = await db
      .insert(feeCategories)
      .values({
        institutionId: instA.id,
        code: `OLD-${suffix}`,
        name: 'Inactive Category',
        isActive: false,
      })
      .returning({ id: feeCategories.id });

    const methodRes = await request(app)
      .post('/api/v1/fees/payment-methods')
      .set('Cookie', ownerA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({ code: `UPI-${suffix}`, name: 'UPI' });
    expect(methodRes.status).toBe(201);
    const activeMethodId = methodRes.body.data.id as string;

    const [inactiveMethod] = await db
      .insert(institutionPaymentMethods)
      .values({
        institutionId: instA.id,
        code: `OLDM-${suffix}`,
        name: 'Legacy Method',
        isActive: false,
      })
      .returning({ id: institutionPaymentMethods.id });

    const [methodB] = await db
      .insert(institutionPaymentMethods)
      .values({
        institutionId: instB.id,
        code: `CASHB-${suffix}`,
        name: 'Cash B',
        isActive: true,
      })
      .returning({ id: institutionPaymentMethods.id });

    // 2. Inactive category rejected (422)
    const badCatCharge = await request(app)
      .post('/api/v1/fees/charges')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        studentId: stuA1.id,
        academicSessionId: ayA1.id,
        feeCategoryId: inactiveCat.id,
        title: 'Inactive Charge',
        amountPaise: 10_000,
      });
    expect(badCatCharge.status).toBe(422);
    expect(badCatCharge.body.error.code).toBe('FEE_CATEGORY_INACTIVE');

    // 3. Create valid charge (10,000 paise = ₹100)
    const chargeRes = await request(app)
      .post('/api/v1/fees/charges')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        studentId: stuA1.id,
        academicSessionId: ayA1.id,
        feeCategoryId: activeCatId,
        title: 'Term 1 Tuition',
        amountPaise: 10_000,
      });
    expect(chargeRes.status).toBe(201);
    expect(chargeRes.body.data.remainingBalancePaise).toBe(10_000);
    const chargeId = chargeRes.body.data.id as string;

    // 4. Reject inactive & cross-tenant payment method
    const badMethodPay = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        feeRecordId: chargeId,
        paymentMethodId: inactiveMethod.id,
        amountPaise: 1_000,
        paidOn: '2026-04-05',
        idempotencyKey: `inactive-m-${suffix}`,
      });
    expect(badMethodPay.status).toBe(422);
    expect(badMethodPay.body.error.code).toBe('PAYMENT_METHOD_INACTIVE');

    const crossMethodPay = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        feeRecordId: chargeId,
        paymentMethodId: methodB.id,
        amountPaise: 1_000,
        paidOn: '2026-04-05',
        idempotencyKey: `cross-m-${suffix}`,
      });
    expect(crossMethodPay.status).toBe(404);
    expect(crossMethodPay.body.error.code).toBe('PAYMENT_METHOD_NOT_FOUND');

    // 5. Reject wrong academicSessionId & wrong studentId
    const wrongSessionPay = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        feeRecordId: chargeId,
        academicSessionId: ayA2.id,
        paymentMethodId: activeMethodId,
        amountPaise: 1_000,
        paidOn: '2026-04-05',
        idempotencyKey: `wrong-sess-${suffix}`,
      });
    expect(wrongSessionPay.status).toBe(422);
    expect(wrongSessionPay.body.error.code).toBe('FEE_SESSION_MISMATCH');

    const wrongStudentPay = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        feeRecordId: chargeId,
        studentId: stuA2.id,
        paymentMethodId: activeMethodId,
        amountPaise: 1_000,
        paidOn: '2026-04-05',
        idempotencyKey: `wrong-stu-${suffix}`,
      });
    expect(wrongStudentPay.status).toBe(404);
    expect(wrongStudentPay.body.error.code).toBe('FEE_RECORD_NOT_FOUND');

    // 6. Overpayment by 1 paise rejected; partial payment without client studentId/session succeeds
    const overPay1 = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        feeRecordId: chargeId,
        paymentMethodId: activeMethodId,
        amountPaise: 10_001,
        paidOn: '2026-04-05',
        idempotencyKey: `over1-${suffix}`,
      });
    expect(overPay1.status).toBe(422);
    expect(overPay1.body.error.code).toBe('FEE_OVERPAYMENT');

    const idemKey1 = `pay1-${suffix}`;
    const pay1 = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        feeRecordId: chargeId,
        paymentMethodId: activeMethodId,
        amountPaise: 4_000,
        paidOn: '2026-04-05',
        idempotencyKey: idemKey1,
      });
    expect(pay1.status).toBe(201);
    expect(pay1.body.data.newStatus).toBe('partially_paid');
    expect(pay1.body.data.paidAmountPaise).toBe(4_000);
    expect(pay1.body.data.remainingBalancePaise).toBe(6_000);

    // 7. Idempotent replay (200, same paymentId, no duplicate payment or audit row) + payload mismatch (409)
    const replayPay1 = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        feeRecordId: chargeId,
        paymentMethodId: activeMethodId,
        amountPaise: 4_000,
        paidOn: '2026-04-05',
        idempotencyKey: idemKey1,
      });
    expect(replayPay1.status).toBe(200);
    expect(replayPay1.body.data.paymentId).toBe(pay1.body.data.paymentId);
    expect(replayPay1.body.data.idempotentReplay).toBe(true);

    const mismatchPay1 = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', accountantA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        feeRecordId: chargeId,
        paymentMethodId: activeMethodId,
        amountPaise: 5_000,
        paidOn: '2026-04-05',
        idempotencyKey: idemKey1,
      });
    expect(mismatchPay1.status).toBe(409);
    expect(mismatchPay1.body.error.code).toBe('DUPLICATE_PAYMENT_IDEMPOTENCY');

    const payAudits = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.institutionId, instA.id),
          eq(auditEvents.action, 'fees.payment.recorded'),
          eq(auditEvents.resourceId, pay1.body.data.paymentId),
        ),
      );
    expect(payAudits).toHaveLength(1);

    // 8. Concurrent final payments (two 6,000-paise requests on 6,000 remaining -> 1 succeeds, 1 fails 422)
    const [concA, concB] = await Promise.all([
      request(app)
        .post('/api/v1/fees/payments')
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({
          feeRecordId: chargeId,
          paymentMethodId: activeMethodId,
          amountPaise: 6_000,
          paidOn: '2026-04-10',
          idempotencyKey: `conc-a-${suffix}`,
        }),
      request(app)
        .post('/api/v1/fees/payments')
        .set('Cookie', accountantA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({
          feeRecordId: chargeId,
          paymentMethodId: activeMethodId,
          amountPaise: 6_000,
          paidOn: '2026-04-10',
          idempotencyKey: `conc-b-${suffix}`,
        }),
    ]);
    const concStatuses = [concA.status, concB.status].sort((a, b) => a - b);
    expect(concStatuses).toEqual([201, 422]);

    // 9. Concurrent identical idempotent retries create exactly 1 payment row
    const charge2Res = await request(app)
      .post('/api/v1/fees/charges')
      .set('Cookie', ownerA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        studentId: stuA2.id,
        academicSessionId: ayA1.id,
        feeCategoryId: activeCatId,
        title: 'Lab Fee',
        amountPaise: 2_000_000_000,
      });
    expect(charge2Res.status).toBe(201);
    const charge2Id = charge2Res.body.data.id as string;

    const raceKey = `race-idem-${suffix}`;
    const [race1, race2] = await Promise.all([
      request(app)
        .post('/api/v1/fees/payments')
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({
          feeRecordId: charge2Id,
          paymentMethodId: activeMethodId,
          amountPaise: 1_500_000_000,
          paidOn: '2026-04-11',
          idempotencyKey: raceKey,
        }),
      request(app)
        .post('/api/v1/fees/payments')
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({
          feeRecordId: charge2Id,
          paymentMethodId: activeMethodId,
          amountPaise: 1_500_000_000,
          paidOn: '2026-04-11',
          idempotencyKey: raceKey,
        }),
    ]);
    expect([200, 201]).toContain(race1.status);
    expect([200, 201]).toContain(race2.status);
    expect(race1.body.data.paymentId).toBe(race2.body.data.paymentId);
    const charge2Payments = await db
      .select({ id: feePayments.id })
      .from(feePayments)
      .where(and(eq(feePayments.institutionId, instA.id), eq(feePayments.feeRecordId, charge2Id)));
    expect(charge2Payments).toHaveLength(1);

    // 10. >32-bit int school summary test (add 1,000,000,000 charge -> totalCharged = 3,000,010,000 > 2^31-1)
    const charge3Res = await request(app)
      .post('/api/v1/fees/charges')
      .set('Cookie', ownerA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        studentId: stuA2.id,
        academicSessionId: ayA1.id,
        feeCategoryId: activeCatId,
        title: 'Annual Development',
        amountPaise: 1_000_000_000,
      });
    expect(charge3Res.status).toBe(201);

    // 11. 5-Role RBAC & History Verification
    // Principal & School Admin can read student fees and summary, but cannot write
    for (const readerCookie of [principalA.cookie, adminA.cookie]) {
      const hist = await request(app)
        .get(`/api/v1/fees/students/${stuA1.id}`)
        .set('Cookie', readerCookie)
        .set('x-institution-slug', instA.slug);
      expect(hist.status).toBe(200);
      expect(hist.body.data[0].paidAmountPaise).toBe(10_000);
      expect(hist.body.data[0].remainingBalancePaise).toBe(0);
      expect(hist.body.data[0].payments).toHaveLength(2);
      expect(hist.body.data[0].payments[0].paidOn).toBe('2026-04-05');
      expect(hist.body.data[0].payments[1].paidOn).toBe('2026-04-10');

      const sum = await request(app)
        .get(`/api/v1/fees/summary?academicSessionId=${ayA1.id}`)
        .set('Cookie', readerCookie)
        .set('x-institution-slug', instA.slug);
      expect(sum.status).toBe(200);
      expect(sum.body.data.totalChargedPaise).toBe(3_000_010_000);
      expect(sum.body.data.totalCollectedPaise).toBe(1_500_010_000);
      expect(sum.body.data.outstandingPaise).toBe(1_500_000_000);

      expect(
        (
          await request(app)
            .post('/api/v1/fees/charges')
            .set('Cookie', readerCookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({
              studentId: stuA1.id,
              academicSessionId: ayA1.id,
              feeCategoryId: activeCatId,
              title: 'Denied',
              amountPaise: 500,
            })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .post('/api/v1/fees/payments')
            .set('Cookie', readerCookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({
              feeRecordId: charge3Res.body.data.id,
              paymentMethodId: activeMethodId,
              amountPaise: 500,
              paidOn: '2026-04-12',
              idempotencyKey: `deny-${suffix}`,
            })
        ).status,
      ).toBe(403);
    }

    // Teacher denied on all fee endpoints
    expect(
      (
        await request(app)
          .get(`/api/v1/fees/students/${stuA1.id}`)
          .set('Cookie', teacherA.cookie)
          .set('x-institution-slug', instA.slug)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/fees/summary')
          .set('Cookie', teacherA.cookie)
          .set('x-institution-slug', instA.slug)
      ).status,
    ).toBe(403);

    // Unauthenticated denied (401)
    expect((await request(app).get('/api/v1/fees/summary')).status).toBe(401);

    // 12. Two-Tenant Isolation (Tenant B cannot read/write Tenant A fees)
    const forgedSlugRes = await request(app)
      .get(`/api/v1/fees/students/${stuA1.id}`)
      .set('Cookie', ownerB.cookie)
      .set('x-institution-slug', instA.slug);
    expect([200, 403]).toContain(forgedSlugRes.status);
    if (forgedSlugRes.status === 200) {
      expect(forgedSlugRes.body.data).toEqual([]);
    }
    expect(
      (
        await request(app)
          .get(`/api/v1/fees/students/${stuA1.id}`)
          .set('Cookie', ownerB.cookie)
          .set('x-institution-slug', instB.slug)
      ).body.data,
    ).toEqual([]);
    expect(
      (
        await request(app)
          .post('/api/v1/fees/payments')
          .set('Cookie', ownerB.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', instB.slug)
          .send({
            feeRecordId: charge3Res.body.data.id,
            paymentMethodId: methodB.id,
            amountPaise: 500,
            paidOn: '2026-04-12',
            idempotencyKey: `cross-tenant-pay-${suffix}`,
          })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post('/api/v1/fees/charges')
          .set('Cookie', ownerA.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', instA.slug)
          .send({
            studentId: stuB.id,
            academicSessionId: ayA1.id,
            feeCategoryId: activeCatId,
            title: 'Cross-Tenant Student',
            amountPaise: 500,
          })
      ).status,
    ).toBe(404);
  });
});
