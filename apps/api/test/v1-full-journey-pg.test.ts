import './require-disposable-database.js';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/config/db.js';

afterAll(async () => {
  await pool.end();
});

describe('V1 Full Integrated Journey — School Setup, Import, Fees, Attendance & Reports (PG 17)', () => {
  it('executes the complete end-to-end school operational journey over real HTTP + PostgreSQL', async () => {
    const { createHash, randomUUID } = await import('node:crypto');
    const request = (await import('supertest')).default;
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const {
      attendanceRecords,
      institutionMemberships,
      institutions,
      membershipRoles,
      sessions,
      users,
    } = await import('../src/db/schema.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { signAccessToken } = await import('../src/modules/auth/jwt.js');

    await seedPermissions();
    const app = createServer(async () => undefined);
    const suffix = randomUUID().slice(0, 8);
    const csrf = `e2e-csrf-${suffix}`;
    const mutHeaders = { Origin: 'http://localhost:3000', 'x-csrf-token': csrf };
    const passwordHash = await hashPassword('JourneyPass!123');
    const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');

    const [inst] = await db
      .insert(institutions)
      .values({
        name: `V1 Demo School ${suffix}`,
        slug: `v1-demo-${suffix}`,
        status: 'active',
        timezone: 'Asia/Kolkata',
      })
      .returning({ id: institutions.id, slug: institutions.slug });

    async function createActor(
      prefix: string,
      role: 'school_owner' | 'principal' | 'accountant' | 'teacher',
    ) {
      const [user] = await db
        .insert(users)
        .values({
          email: `${prefix}-${suffix}@schoovanta.test`,
          fullName: `Demo ${prefix}`,
          passwordHash,
          isActive: true,
        })
        .returning({ id: users.id });
      const [membership] = await db
        .insert(institutionMemberships)
        .values({ institutionId: inst.id, userId: user.id, status: 'active', joinedAt: new Date() })
        .returning({ id: institutionMemberships.id });
      await db.insert(membershipRoles).values({
        institutionId: inst.id,
        membershipId: membership.id,
        role,
      });
      const sessionId = randomUUID();
      await db.insert(sessions).values({
        id: sessionId,
        userId: user.id,
        activeInstitutionId: inst.id,
        tokenHash: hashToken(`${prefix}-${suffix}`),
        expiresAt: new Date(Date.now() + 3600_000),
      });
      return {
        userId: user.id,
        cookie: `schoovanta_access=${signAccessToken(user.id, sessionId)}; schoovanta_csrf=${csrf}`,
      };
    }

    const owner = await createActor('owner', 'school_owner');
    const principal = await createActor('principal', 'principal');
    const accountant = await createActor('accountant', 'accountant');
    const teacher = await createActor('teacher', 'teacher');

    // 1. Academic session (create planned then activate)
    const ayRes = await request(app)
      .post('/api/v1/school/academic-sessions')
      .set('Cookie', owner.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        name: `2026-27 ${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
      });
    expect(ayRes.status).toBe(201);
    const ayId = ayRes.body.data.id as string;

    const ayAct = await request(app)
      .post(`/api/v1/school/academic-sessions/${ayId}/activate`)
      .set('Cookie', owner.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({});
    expect(ayAct.status).toBe(200);

    // 2. Class & Section
    const clsRes = await request(app)
      .post('/api/v1/school/classes')
      .set('Cookie', owner.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        academicSessionId: ayId,
        name: 'Class 1',
        sortOrder: 1,
        sectionsEnabled: true,
      });
    expect(clsRes.status).toBe(201);
    const offId = clsRes.body.data.offering.id as string;

    const secRes = await request(app)
      .post('/api/v1/school/sections')
      .set('Cookie', owner.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        classOfferingId: offId,
        code: 'A',
        label: 'Section A',
      });
    expect(secRes.status).toBe(201);
    const secOffId = secRes.body.data.id as string;

    // 3. Staff & Teacher assignment
    const staffRes = await request(app)
      .post('/api/v1/people/staff')
      .set('Cookie', owner.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        userId: teacher.userId,
        fullName: 'Demo Teacher',
        designation: 'Class Teacher',
      });
    expect(staffRes.status).toBe(201);
    const staffId = staffRes.body.data.id as string;

    const assignRes = await request(app)
      .post('/api/v1/people/teacher-assignments')
      .set('Cookie', owner.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        staffId,
        classOfferingId: offId,
        sectionOfferingId: secOffId,
        startsOn: '2026-04-01',
      });
    expect(assignRes.status).toBe(201);

    // 4. Register Student 1 & CSV Import Student 2
    const stu1Res = await request(app)
      .post('/api/v1/people/students')
      .set('Cookie', owner.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        admissionNumber: `E2E-1-${suffix}`,
        fullName: 'Aarav Registered',
        admissionDate: '2026-04-01',
        academicSessionId: ayId,
        classOfferingId: offId,
        sectionOfferingId: secOffId,
        placementStartsOn: '2026-04-01',
      });
    expect(stu1Res.status).toBe(201);
    const stu1Id = stu1Res.body.data.id as string;

    const csvContent = [
      'admissionNo,fullName,admissionDate,classOfferingId,sectionOfferingId',
      `E2E-2-${suffix},Diya Imported,2026-04-01,${offId},${secOffId}`,
    ].join('\n');
    const stageRes = await request(app)
      .post('/api/v1/imports/batches')
      .set('Cookie', owner.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({ academicSessionId: ayId, csvContent });
    expect(stageRes.status).toBe(201);
    const batchId = stageRes.body.data.id as string;

    expect(
      (
        await request(app)
          .post(`/api/v1/imports/batches/${batchId}/approve`)
          .set('Cookie', owner.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', inst.slug)
          .send({})
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post(`/api/v1/imports/batches/${batchId}/commit`)
          .set('Cookie', owner.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', inst.slug)
          .send({})
      ).body.data.committedRows,
    ).toBe(1);

    // 5. Fees: Category, Method, Charge, Payments, History & Summary
    const catRes = await request(app)
      .post('/api/v1/fees/categories')
      .set('Cookie', accountant.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({ code: `TUI-${suffix}`, name: 'Tuition' });
    const methodRes = await request(app)
      .post('/api/v1/fees/payment-methods')
      .set('Cookie', accountant.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({ code: `UPI-${suffix}`, name: 'UPI' });
    const chargeRes = await request(app)
      .post('/api/v1/fees/charges')
      .set('Cookie', accountant.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        studentId: stu1Id,
        academicSessionId: ayId,
        feeCategoryId: catRes.body.data.id,
        title: 'Annual Tuition',
        amountPaise: 50_000,
      });
    expect(chargeRes.status).toBe(201);

    const payRes = await request(app)
      .post('/api/v1/fees/payments')
      .set('Cookie', accountant.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        feeRecordId: chargeRes.body.data.id,
        paymentMethodId: methodRes.body.data.id,
        amountPaise: 20_000,
        paidOn: '2026-04-10',
        idempotencyKey: `e2e-pay-${suffix}`,
      });
    expect(payRes.status).toBe(201);
    expect(payRes.body.data.remainingBalancePaise).toBe(30_000);

    const feeHist = await request(app)
      .get(`/api/v1/fees/students/${stu1Id}`)
      .set('Cookie', principal.cookie)
      .set('x-institution-slug', inst.slug);
    expect(feeHist.status).toBe(200);
    expect(feeHist.body.data[0].payments).toHaveLength(1);
    expect(feeHist.body.data[0].remainingBalancePaise).toBe(30_000);

    const feeSum = await request(app)
      .get(`/api/v1/fees/summary?academicSessionId=${ayId}`)
      .set('Cookie', principal.cookie)
      .set('x-institution-slug', inst.slug);
    expect(feeSum.status).toBe(200);
    expect(feeSum.body.data).toEqual({
      totalChargedPaise: 50_000,
      totalCollectedPaise: 20_000,
      outstandingPaise: 30_000,
    });

    // 6. Attendance: Open, mark Student 1 present+late, leave Student 2 unmarked, submit, check monthly report
    const attOpen = await request(app)
      .post('/api/v1/attendance/sessions')
      .set('Cookie', teacher.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        classOfferingId: offId,
        academicSessionId: ayId,
        sectionOfferingId: secOffId,
        attendanceDate: '2026-04-15',
      });
    expect(attOpen.status).toBe(201);
    const attSessionId = attOpen.body.data.id as string;

    const attDetail = await request(app)
      .get(`/api/v1/attendance/sessions/${attSessionId}`)
      .set('Cookie', teacher.cookie)
      .set('x-institution-slug', inst.slug);
    expect(attDetail.status).toBe(200);
    expect(attDetail.body.data.roster).toHaveLength(2);
    const stu1Placement = attDetail.body.data.roster.find(
      (r: { studentId: string }) => r.studentId === stu1Id,
    );

    await request(app)
      .post(`/api/v1/attendance/sessions/${attSessionId}/records`)
      .set('Cookie', teacher.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({
        records: [{ studentPlacementId: stu1Placement.id, status: 'present', isLate: true }],
      });

    const attSubmit = await request(app)
      .post(`/api/v1/attendance/sessions/${attSessionId}/submit`)
      .set('Cookie', teacher.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', inst.slug)
      .send({});
    expect(attSubmit.status).toBe(200);
    expect(attSubmit.body.data.unmarkedCount).toBe(1);

    const recs = await db
      .select({ id: attendanceRecords.id })
      .from(attendanceRecords)
      .where(
        and(
          eq(attendanceRecords.institutionId, inst.id),
          eq(attendanceRecords.attendanceSessionId, attSessionId),
        ),
      );
    expect(recs).toHaveLength(1);

    const monthly = await request(app)
      .get(`/api/v1/attendance/reports/monthly?academicSessionId=${ayId}&month=2026-04`)
      .set('Cookie', principal.cookie)
      .set('x-institution-slug', inst.slug);
    expect(monthly.status).toBe(200);
    expect(monthly.body.data.summary).toEqual([{ status: 'present', count: 1 }]);
  });
});
