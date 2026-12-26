import './require-disposable-database.js';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/config/db.js';

afterAll(async () => {
  await pool.end();
});

describe('Gate 5 — Daily Attendance Lifecycle, Unmarked Preservation, Corrections & Teacher Scoping (PG 17)', () => {
  it('enforces assigned-class scope, explicit unmarked preservation + alert, idempotent submit, late-requires-present, Principal reopen, immutable corrections, monthly report scoping, and two-tenant isolation', async () => {
    const { createHash, randomUUID } = await import('node:crypto');
    const request = (await import('supertest')).default;
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const {
      academicSessions,
      attendanceCorrections,
      attendanceRecords,
      auditEvents,
      classOfferings,
      institutionMemberships,
      institutions,
      membershipRoles,
      schoolClasses,
      sectionOfferings,
      sections,
      sessions,
      staff,
      studentEnrollments,
      studentPlacements,
      students,
      teacherAssignments,
      users,
    } = await import('../src/db/schema.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { signAccessToken } = await import('../src/modules/auth/jwt.js');

    await seedPermissions();
    const app = createServer(async () => undefined);
    const suffix = randomUUID().slice(0, 8);
    const csrf = `att-csrf-${suffix}`;
    const mutHeaders = { Origin: 'http://localhost:3000', 'x-csrf-token': csrf };
    const passwordHash = await hashPassword('AttendancePass!123');
    const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');

    async function createActor(
      prefix: string,
      institutionId: string,
      role: 'school_owner' | 'principal' | 'teacher',
    ) {
      const [user] = await db
        .insert(users)
        .values({
          email: `${prefix}-${suffix}@schoovanta.test`,
          fullName: `Actor ${prefix}`,
          passwordHash,
          isActive: true,
        })
        .returning({ id: users.id });
      const [membership] = await db
        .insert(institutionMemberships)
        .values({ institutionId, userId: user.id, status: 'active', joinedAt: new Date() })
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
        tokenHash: hashToken(`${prefix}-${suffix}`),
        expiresAt: new Date(Date.now() + 3600_000),
      });
      const cookie = `schoovanta_access=${signAccessToken(user.id, sessionId)}; schoovanta_csrf=${csrf}`;
      return { userId: user.id, cookie };
    }

    const [instA] = await db
      .insert(institutions)
      .values({ name: `Attendance School A ${suffix}`, slug: `att-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `Attendance School B ${suffix}`, slug: `att-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });

    const principalA = await createActor('prin-a', instA.id, 'principal');
    const teacherA = await createActor('teach-a', instA.id, 'teacher');
    const ownerB = await createActor('owner-b', instB.id, 'school_owner');

    const [ayA] = await db
      .insert(academicSessions)
      .values({
        institutionId: instA.id,
        name: `2026-27 ${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });
    const [class1] = await db
      .insert(schoolClasses)
      .values({ institutionId: instA.id, name: 'Class 1', sortOrder: 1 })
      .returning({ id: schoolClasses.id });
    const [class2] = await db
      .insert(schoolClasses)
      .values({ institutionId: instA.id, name: 'Class 2', sortOrder: 2 })
      .returning({ id: schoolClasses.id });
    const [off1] = await db
      .insert(classOfferings)
      .values({
        institutionId: instA.id,
        schoolClassId: class1.id,
        academicSessionId: ayA.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });
    const [off2] = await db
      .insert(classOfferings)
      .values({
        institutionId: instA.id,
        schoolClassId: class2.id,
        academicSessionId: ayA.id,
        sectionsEnabled: false,
      })
      .returning({ id: classOfferings.id });
    const [secA] = await db
      .insert(sections)
      .values({ institutionId: instA.id, schoolClassId: class1.id, code: 'A' })
      .returning({ id: sections.id });
    const [secOffA] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: instA.id,
        classOfferingId: off1.id,
        sectionId: secA.id,
        schoolClassId: class1.id,
        academicSessionId: ayA.id,
        sectionsEnabled: true,
        label: 'Section A',
      })
      .returning({ id: sectionOfferings.id });

    // Assign teacherA ONLY to Class 1 Section A (not Class 2)
    const [staffTeacher] = await db
      .insert(staff)
      .values({
        institutionId: instA.id,
        userId: teacherA.userId,
        fullName: 'Teacher A',
        designation: 'Teacher',
      })
      .returning({ id: staff.id });
    await db.insert(teacherAssignments).values({
      institutionId: instA.id,
      staffId: staffTeacher.id,
      classOfferingId: off1.id,
      sectionOfferingId: secOffA.id,
      sectionsEnabled: true,
      startsOn: '2026-04-01',
      createdByUserId: principalA.userId,
    });

    async function seedPlacedStudent(
      adm: string,
      name: string,
      classOfferingId: string,
      schoolClassId: string,
      sectionOfferingId: string | null,
      sectionsEnabled: boolean,
    ) {
      const [stu] = await db
        .insert(students)
        .values({
          institutionId: instA.id,
          admissionNumber: adm,
          fullName: name,
          admissionDate: '2026-04-01',
          status: 'active',
        })
        .returning({ id: students.id });
      const [enr] = await db
        .insert(studentEnrollments)
        .values({
          institutionId: instA.id,
          studentId: stu.id,
          classOfferingId,
          schoolClassId,
          academicSessionId: ayA.id,
          startsOn: '2026-04-01',
          createdByUserId: principalA.userId,
          status: 'active',
        })
        .returning({ id: studentEnrollments.id });
      const [pl] = await db
        .insert(studentPlacements)
        .values({
          institutionId: instA.id,
          studentEnrollmentId: enr.id,
          studentId: stu.id,
          classOfferingId,
          schoolClassId,
          academicSessionId: ayA.id,
          sectionOfferingId,
          sectionsEnabled,
          startsOn: '2026-04-01',
          approvedByUserId: principalA.userId,
        })
        .returning({ id: studentPlacements.id });
      return { studentId: stu.id, placementId: pl.id };
    }

    const s1 = await seedPlacedStudent(
      `ATT1-${suffix}`,
      'Student One',
      off1.id,
      class1.id,
      secOffA.id,
      true,
    );
    const s2 = await seedPlacedStudent(
      `ATT2-${suffix}`,
      'Student Two',
      off1.id,
      class1.id,
      secOffA.id,
      true,
    );
    const s3 = await seedPlacedStudent(
      `ATT3-${suffix}`,
      'Class 2 Student',
      off2.id,
      class2.id,
      null,
      false,
    );

    // 1. Teacher cannot open unassigned Class 2 session (403)
    expect(
      (
        await request(app)
          .post('/api/v1/attendance/sessions')
          .set('Cookie', teacherA.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', instA.slug)
          .send({
            classOfferingId: off2.id,
            academicSessionId: ayA.id,
            attendanceDate: '2026-04-15',
          })
      ).status,
    ).toBe(403);

    // 2. Teacher opens assigned Class 1 Section A session; duplicate returns 409
    const openRes = await request(app)
      .post('/api/v1/attendance/sessions')
      .set('Cookie', teacherA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        classOfferingId: off1.id,
        academicSessionId: ayA.id,
        sectionOfferingId: secOffA.id,
        attendanceDate: '2026-04-15',
      });
    expect(openRes.status).toBe(201);
    const sessionId = openRes.body.data.id as string;

    expect(
      (
        await request(app)
          .post('/api/v1/attendance/sessions')
          .set('Cookie', teacherA.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', instA.slug)
          .send({
            classOfferingId: off1.id,
            academicSessionId: ayA.id,
            sectionOfferingId: secOffA.id,
            attendanceDate: '2026-04-15',
          })
      ).status,
    ).toBe(409);

    // 3. half_day rejected (400), late on absent rejected (422), valid present+isLate succeeds
    expect(
      (
        await request(app)
          .post(`/api/v1/attendance/sessions/${sessionId}/records`)
          .set('Cookie', teacherA.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', instA.slug)
          .send({
            records: [{ studentPlacementId: s1.placementId, status: 'half_day', isLate: false }],
          })
      ).status,
    ).toBe(400);

    expect(
      (
        await request(app)
          .post(`/api/v1/attendance/sessions/${sessionId}/records`)
          .set('Cookie', teacherA.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', instA.slug)
          .send({
            records: [{ studentPlacementId: s1.placementId, status: 'absent', isLate: true }],
          })
      ).status,
    ).toBe(422);

    const markRes = await request(app)
      .post(`/api/v1/attendance/sessions/${sessionId}/records`)
      .set('Cookie', teacherA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        records: [{ studentPlacementId: s1.placementId, status: 'present', isLate: true }],
      });
    expect(markRes.status).toBe(200);

    // 4. Submit with 1 unmarked student -> succeeds (migration 0033), preserves unmarked, logs unmarked_alert, duplicate submit is idempotent
    const sub1 = await request(app)
      .post(`/api/v1/attendance/sessions/${sessionId}/submit`)
      .set('Cookie', teacherA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({});
    expect(sub1.status).toBe(200);
    expect(sub1.body.data.unmarkedCount).toBe(1);
    expect(sub1.body.data.idempotentReplay).toBe(false);

    const sub2 = await request(app)
      .post(`/api/v1/attendance/sessions/${sessionId}/submit`)
      .set('Cookie', teacherA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({});
    expect(sub2.status).toBe(200);
    expect(sub2.body.data.idempotentReplay).toBe(true);

    // Unmarked student s2 was NOT silently converted to absent
    const sessionRecs = await db
      .select()
      .from(attendanceRecords)
      .where(
        and(
          eq(attendanceRecords.institutionId, instA.id),
          eq(attendanceRecords.attendanceSessionId, sessionId),
        ),
      );
    expect(sessionRecs).toHaveLength(1);
    const s1Rec = sessionRecs[0];
    expect(s1Rec.studentId).toBe(s1.studentId);
    expect(s1Rec.status).toBe('present');
    expect(s1Rec.isLate).toBe(true);
    expect(sessionRecs.some((r) => r.studentId === s2.studentId)).toBe(false);

    const alerts = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.institutionId, instA.id),
          eq(auditEvents.action, 'attendance.session.unmarked_alert'),
          eq(auditEvents.resourceId, sessionId),
        ),
      );
    expect(alerts).toHaveLength(1);

    // 5. Locked session cannot be edited directly; Teacher cannot reopen; Principal reopens and Teacher corrects
    expect(
      (
        await request(app)
          .post(`/api/v1/attendance/sessions/${sessionId}/records`)
          .set('Cookie', teacherA.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', instA.slug)
          .send({
            records: [{ studentPlacementId: s1.placementId, status: 'absent', isLate: false }],
          })
      ).status,
    ).toBe(409);

    expect(
      (
        await request(app)
          .post(`/api/v1/attendance/sessions/${sessionId}/reopen`)
          .set('Cookie', teacherA.cookie)
          .set(mutHeaders)
          .set('x-institution-slug', instA.slug)
          .send({ reason: 'Teacher cannot reopen' })
      ).status,
    ).toBe(403);

    const reopenRes = await request(app)
      .post(`/api/v1/attendance/sessions/${sessionId}/reopen`)
      .set('Cookie', principalA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({ reason: 'Parent submitted verified leave slip' });
    expect(reopenRes.status).toBe(200);

    const corrRes = await request(app)
      .post(`/api/v1/attendance/records/${s1Rec.id}/corrections`)
      .set('Cookie', teacherA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({ newStatus: 'leave', reason: 'Approved medical leave note' });
    expect(corrRes.status).toBe(201);
    expect(corrRes.body.data.previousStatus).toBe('present');
    expect(corrRes.body.data.newStatus).toBe('leave');

    const corrRows = await db
      .select()
      .from(attendanceCorrections)
      .where(eq(attendanceCorrections.attendanceRecordId, s1Rec.id));
    expect(corrRows).toHaveLength(1);

    // 6. Class 2 session (marked absent by Principal) + Cancelled session excluded from monthly report; Teacher sees ONLY Class 1
    const c2Open = await request(app)
      .post('/api/v1/attendance/sessions')
      .set('Cookie', principalA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        classOfferingId: off2.id,
        academicSessionId: ayA.id,
        attendanceDate: '2026-04-16',
      });
    expect(c2Open.status).toBe(201);
    const c2SessionId = c2Open.body.data.id as string;

    await request(app)
      .post(`/api/v1/attendance/sessions/${c2SessionId}/records`)
      .set('Cookie', principalA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        records: [{ studentPlacementId: s3.placementId, status: 'absent', isLate: false }],
      });

    const holOpen = await request(app)
      .post('/api/v1/attendance/sessions')
      .set('Cookie', principalA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        classOfferingId: off2.id,
        academicSessionId: ayA.id,
        attendanceDate: '2026-04-17',
      });
    expect(holOpen.status).toBe(201);
    await request(app)
      .post(`/api/v1/attendance/sessions/${holOpen.body.data.id}/records`)
      .set('Cookie', principalA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({
        records: [{ studentPlacementId: s3.placementId, status: 'present', isLate: false }],
      });
    await request(app)
      .post(`/api/v1/attendance/sessions/${holOpen.body.data.id}/cancel`)
      .set('Cookie', principalA.cookie)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({ reason: 'Unscheduled school holiday' });

    const principalMonthly = await request(app)
      .get(`/api/v1/attendance/reports/monthly?academicSessionId=${ayA.id}&month=2026-04`)
      .set('Cookie', principalA.cookie)
      .set('x-institution-slug', instA.slug);
    expect(principalMonthly.status).toBe(200);
    expect(principalMonthly.body.data.summary).toEqual(
      expect.arrayContaining([
        { status: 'leave', count: 1 },
        { status: 'absent', count: 1 },
      ]),
    );

    const teacherMonthly = await request(app)
      .get(`/api/v1/attendance/reports/monthly?academicSessionId=${ayA.id}&month=2026-04`)
      .set('Cookie', teacherA.cookie)
      .set('x-institution-slug', instA.slug);
    expect(teacherMonthly.status).toBe(200);
    expect(teacherMonthly.body.data.summary).toEqual([{ status: 'leave', count: 1 }]);

    // 7. Two-Tenant Isolation
    expect(
      (
        await request(app)
          .get(`/api/v1/attendance/sessions/${sessionId}`)
          .set('Cookie', ownerB.cookie)
          .set('x-institution-slug', instB.slug)
      ).status,
    ).toBe(404);
  });
});
