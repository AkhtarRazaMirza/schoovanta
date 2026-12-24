import './require-disposable-database.js';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/config/db.js';

afterAll(async () => {
  await pool.end();
});

describe('Day 15 — Student Module Integration & Cross-Module Regression (PG 17)', () => {
  it('verifies registration-to-enrolment, cross-module lifecycle, two-tenant isolation, and 5-role RBAC over real HTTP + PostgreSQL', async () => {
    const { createHash, randomUUID } = await import('node:crypto');
    const request = (await import('supertest')).default;
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const {
      academicSessions,
      attendanceRecords,
      attendanceSessions,
      classOfferings,
      guardianRelationships,
      institutionMemberships,
      institutions,
      membershipRoles,
      schoolClasses,
      sectionOfferings,
      sections,
      sessions,
      sectionTransferRequests,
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
    const csrf = `d15-csrf-${suffix}`;
    const mutHeaders = { Origin: 'http://localhost:3000', 'x-csrf-token': csrf };
    const passwordHash = await hashPassword('Day15StrongPass!123');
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

    // Two independent institutions (Tenant A & Tenant B)
    const [instA] = await db
      .insert(institutions)
      .values({ name: `Day 15 School A ${suffix}`, slug: `d15-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `Day 15 School B ${suffix}`, slug: `d15-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });

    const ownerA = await createActor('d15-owner-a', 'Owner A', instA.id, 'school_owner');
    const principalA = await createActor('d15-prin-a', 'Principal A', instA.id, 'principal');
    const adminA = await createActor('d15-admin-a', 'Admin A', instA.id, 'school_administrator');
    const accountantA = await createActor('d15-acct-a', 'Accountant A', instA.id, 'accountant');
    const teacherA = await createActor('d15-teach-a', 'Teacher A', instA.id, 'teacher');
    const unassignedTeacherA = await createActor(
      'd15-teach-unassigned-a',
      'Unassigned Teacher A',
      instA.id,
      'teacher',
    );
    const ownerB = await createActor('d15-owner-b', 'Owner B', instB.id, 'school_owner');
    const principalB = await createActor('d15-prin-b', 'Principal B', instB.id, 'principal');

    // Tenant A Academic Structure: 2026-27 (active) + 2027-28 (planned)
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

    const [class1A] = await db
      .insert(schoolClasses)
      .values({ institutionId: instA.id, name: 'Class 1', sortOrder: 1 })
      .returning({ id: schoolClasses.id });
    const [class2A] = await db
      .insert(schoolClasses)
      .values({ institutionId: instA.id, name: 'Class 2', sortOrder: 2 })
      .returning({ id: schoolClasses.id });
    const [nurseryA] = await db
      .insert(schoolClasses)
      .values({ institutionId: instA.id, name: 'Nursery', sortOrder: 0 })
      .returning({ id: schoolClasses.id });

    const [off1A] = await db
      .insert(classOfferings)
      .values({
        institutionId: instA.id,
        schoolClassId: class1A.id,
        academicSessionId: ayA1.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });
    const [off1ANext] = await db
      .insert(classOfferings)
      .values({
        institutionId: instA.id,
        schoolClassId: class1A.id,
        academicSessionId: ayA2.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });
    const [off2A] = await db
      .insert(classOfferings)
      .values({
        institutionId: instA.id,
        schoolClassId: class2A.id,
        academicSessionId: ayA2.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });
    const [offNurseryA] = await db
      .insert(classOfferings)
      .values({
        institutionId: instA.id,
        schoolClassId: nurseryA.id,
        academicSessionId: ayA1.id,
        sectionsEnabled: false,
      })
      .returning({ id: classOfferings.id });

    const [secACode] = await db
      .insert(sections)
      .values({ institutionId: instA.id, schoolClassId: class1A.id, code: 'A' })
      .returning({ id: sections.id });
    const [secBCode] = await db
      .insert(sections)
      .values({ institutionId: instA.id, schoolClassId: class1A.id, code: 'B' })
      .returning({ id: sections.id });
    const [sec2ACode] = await db
      .insert(sections)
      .values({ institutionId: instA.id, schoolClassId: class2A.id, code: 'A' })
      .returning({ id: sections.id });

    const [secOffA] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: instA.id,
        classOfferingId: off1A.id,
        sectionId: secACode.id,
        schoolClassId: class1A.id,
        academicSessionId: ayA1.id,
        sectionsEnabled: true,
        label: 'Section A',
      })
      .returning({ id: sectionOfferings.id });
    const [secOffB] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: instA.id,
        classOfferingId: off1A.id,
        sectionId: secBCode.id,
        schoolClassId: class1A.id,
        academicSessionId: ayA1.id,
        sectionsEnabled: true,
        label: 'Section B',
      })
      .returning({ id: sectionOfferings.id });
    const [secOff2A] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: instA.id,
        classOfferingId: off2A.id,
        sectionId: sec2ACode.id,
        schoolClassId: class2A.id,
        academicSessionId: ayA2.id,
        sectionsEnabled: true,
        label: 'Section A',
      })
      .returning({ id: sectionOfferings.id });
    const [secOff1ANext] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: instA.id,
        classOfferingId: off1ANext.id,
        sectionId: secACode.id,
        schoolClassId: class1A.id,
        academicSessionId: ayA2.id,
        sectionsEnabled: true,
        label: 'Section A',
      })
      .returning({ id: sectionOfferings.id });

    // Staff & Teacher Assignment for Teacher A -> Class 1 Section A
    const [staffTeacherA] = await db
      .insert(staff)
      .values({
        institutionId: instA.id,
        userId: teacherA.userId,
        fullName: 'Teacher A',
        designation: 'Class Teacher',
      })
      .returning({ id: staff.id });
    await db.insert(staff).values({
      institutionId: instA.id,
      userId: unassignedTeacherA.userId,
      fullName: 'Unassigned Teacher A',
      designation: 'Teacher',
    });
    await db.insert(teacherAssignments).values({
      institutionId: instA.id,
      staffId: staffTeacherA.id,
      classOfferingId: off1A.id,
      sectionOfferingId: secOffA.id,
      sectionsEnabled: true,
      startsOn: '2026-04-01',
      createdByUserId: ownerA.userId,
    });

    // Tenant B Academic Structure + Student
    const [ayB1] = await db
      .insert(academicSessions)
      .values({
        institutionId: instB.id,
        name: `2026-27 ${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });
    const [class1B] = await db
      .insert(schoolClasses)
      .values({ institutionId: instB.id, name: 'Class 1', sortOrder: 1 })
      .returning({ id: schoolClasses.id });
    const [off1B] = await db
      .insert(classOfferings)
      .values({
        institutionId: instB.id,
        schoolClassId: class1B.id,
        academicSessionId: ayB1.id,
        sectionsEnabled: false,
      })
      .returning({ id: classOfferings.id });

    try {
      // ------------------------------------------------------------------
      // 1. Authorization & Validation Regression on Registration
      // ------------------------------------------------------------------
      expect((await request(app).get('/api/v1/people/students')).status).toBe(401);

      expect(
        (
          await request(app)
            .get('/api/v1/people/students')
            .set('Cookie', accountantA.cookie)
            .set('x-institution-slug', instA.slug)
        ).status,
      ).toBe(403);

      expect(
        (
          await request(app)
            .post('/api/v1/people/students')
            .set('Cookie', teacherA.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({
              admissionNumber: `DENY-${suffix}`,
              fullName: 'Teacher Denied',
              admissionDate: '2026-04-01',
              academicSessionId: ayA1.id,
              classOfferingId: off1A.id,
              sectionOfferingId: secOffA.id,
              placementStartsOn: '2026-04-01',
            })
        ).status,
      ).toBe(403);

      // Invalid class offering leaves zero partial student records
      const badAdm = `BAD-REF-${suffix}`;
      const badRefRes = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({
          admissionNumber: badAdm,
          fullName: 'Orphan Prevention',
          admissionDate: '2026-04-01',
          academicSessionId: ayA1.id,
          classOfferingId: off1B.id, // Tenant B offering!
          placementStartsOn: '2026-04-01',
        });
      expect(badRefRes.status).toBe(404);
      expect(
        await db
          .select({ id: students.id })
          .from(students)
          .where(and(eq(students.institutionId, instA.id), eq(students.admissionNumber, badAdm))),
      ).toHaveLength(0);

      // Invalid date ordering rejected (400)
      expect(
        (
          await request(app)
            .post('/api/v1/people/students')
            .set('Cookie', ownerA.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({
              admissionNumber: `BAD-DATE-${suffix}`,
              fullName: 'Bad Date Student',
              dateOfBirth: '2026-05-01',
              admissionDate: '2026-04-01',
              academicSessionId: ayA1.id,
              classOfferingId: off1A.id,
              sectionOfferingId: secOffA.id,
              placementStartsOn: '2026-04-01',
            })
        ).status,
      ).toBe(400);

      // ------------------------------------------------------------------
      // 2. Registration -> Guardian -> Directory -> Profile -> Optimistic Update
      // ------------------------------------------------------------------
      const regA1 = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', adminA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({
          admissionNumber: `A1-${suffix}`,
          fullName: 'Aarav Sharma',
          dateOfBirth: '2019-08-12',
          admissionDate: '2026-04-01',
          academicSessionId: ayA1.id,
          classOfferingId: off1A.id,
          sectionOfferingId: secOffA.id,
          placementStartsOn: '2026-04-01',
          guardian: {
            fullName: 'Meera Sharma',
            phone: '+919876500001',
            relationship: 'Mother',
          },
        });
      expect(regA1.status).toBe(201);
      const studentA1Id = regA1.body.data.id as string;

      // Unsectioned Nursery registration (no fake section created)
      const regNursery = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({
          admissionNumber: `NUR-${suffix}`,
          fullName: 'Diya Verma',
          admissionDate: '2026-04-01',
          academicSessionId: ayA1.id,
          classOfferingId: offNurseryA.id,
          placementStartsOn: '2026-04-01',
        });
      expect(regNursery.status).toBe(201);
      const studentNurId = regNursery.body.data.id as string;

      // Duplicate admission number rejected (409)
      expect(
        (
          await request(app)
            .post('/api/v1/people/students')
            .set('Cookie', ownerA.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({
              admissionNumber: `A1-${suffix}`,
              fullName: 'Duplicate Admission',
              admissionDate: '2026-04-01',
              academicSessionId: ayA1.id,
              classOfferingId: off1A.id,
              sectionOfferingId: secOffA.id,
              placementStartsOn: '2026-04-01',
            })
        ).status,
      ).toBe(409);

      // Directory & Profile retrieval
      const dirRes = await request(app)
        .get(`/api/v1/people/students?q=Aarav&academicSessionId=${ayA1.id}&page=1&pageSize=10`)
        .set('Cookie', ownerA.cookie)
        .set('x-institution-slug', instA.slug);
      expect(dirRes.status).toBe(200);
      expect(dirRes.body.data.map((s: { id: string }) => s.id)).toEqual([studentA1Id]);

      const profileRes = await request(app)
        .get(`/api/v1/people/students/${studentA1Id}`)
        .set('Cookie', ownerA.cookie)
        .set('x-institution-slug', instA.slug);
      expect(profileRes.status).toBe(200);
      expect(profileRes.body.data.enrollments[0].sectionLabel).toBe('Section A');
      const initialUpdatedAt = profileRes.body.data.updatedAt as string;

      // Guardian listing & verification
      const guardiansRes = await request(app)
        .get(`/api/v1/people/students/${studentA1Id}/guardians`)
        .set('Cookie', adminA.cookie)
        .set('x-institution-slug', instA.slug);
      expect(guardiansRes.status).toBe(200);
      expect(guardiansRes.body.data).toHaveLength(1);
      const relId = guardiansRes.body.data[0].relationshipId as string;

      const verifyRes = await request(app)
        .post(`/api/v1/people/students/${studentA1Id}/guardians/${relId}/verify`)
        .set('Cookie', adminA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ verificationMethod: 'in_person' });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.verifiedAt).toBeTruthy();
      expect(verifyRes.body.data.verificationMethod).toBe('in_person');

      // Optimistic concurrency update: valid then stale
      const updateOk = await request(app)
        .patch(`/api/v1/people/students/${studentA1Id}`)
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ fullName: 'Aarav K. Sharma', expectedUpdatedAt: initialUpdatedAt });
      expect(updateOk.status).toBe(200);

      const staleUpdate = await request(app)
        .patch(`/api/v1/people/students/${studentA1Id}`)
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ fullName: 'Stale Overwrite', expectedUpdatedAt: initialUpdatedAt });
      expect(staleUpdate.status).toBe(409);
      expect(staleUpdate.body.error.code).toBe('STUDENT_UPDATE_CONFLICT');

      // ------------------------------------------------------------------
      // 3. Cross-Module Regression: Attendance + Transfer + Withdrawal + Promotion
      // ------------------------------------------------------------------
      // Database-only attendance fixture: this verifies placement/history integrity,
      // not the attendance HTTP submission workflow (covered by attendance API tests).
      const [attSession] = await db
        .insert(attendanceSessions)
        .values({
          institutionId: instA.id,
          academicSessionId: ayA1.id,
          schoolClassId: class1A.id,
          classOfferingId: off1A.id,
          sectionOfferingId: secOffA.id,
          sectionsEnabled: true,
          attendanceDate: '2026-04-15',
          status: 'draft',
        })
        .returning({ id: attendanceSessions.id });
      const [placementA1] = await db
        .select({ id: studentPlacements.id })
        .from(studentPlacements)
        .where(
          and(
            eq(studentPlacements.institutionId, instA.id),
            eq(studentPlacements.studentId, studentA1Id),
          ),
        );
      await db.insert(attendanceRecords).values({
        institutionId: instA.id,
        attendanceSessionId: attSession.id,
        studentId: studentA1Id,
        studentPlacementId: placementA1.id,
        academicSessionId: ayA1.id,
        classOfferingId: off1A.id,
        sectionOfferingId: secOffA.id,
        status: 'present',
        markedByUserId: teacherA.userId,
      });
      await db
        .update(attendanceSessions)
        .set({
          status: 'submitted',
          submittedAt: new Date(),
          submittedByUserId: teacherA.userId,
        })
        .where(eq(attendanceSessions.id, attSession.id));

      // An active teacher without a matching current-section assignment cannot request a transfer.
      const unassignedTransfer = await request(app)
        .post(`/api/v1/people/students/${studentA1Id}/transfer-requests`)
        .set('Cookie', unassignedTeacherA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ requestedSectionOfferingId: secOffB.id, requestReason: 'Unassigned attempt' });
      expect(unassignedTransfer.status).toBe(409);
      expect(unassignedTransfer.body.error.code).toBe('TEACHER_NOT_ASSIGNED_TO_STUDENT');

      // Teacher requests transfer A -> B
      const trReq1 = await request(app)
        .post(`/api/v1/people/students/${studentA1Id}/transfer-requests`)
        .set('Cookie', teacherA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ requestedSectionOfferingId: secOffB.id, requestReason: 'Balanced section size' });
      expect(trReq1.status).toBe(201);
      const req1Id = trReq1.body.data.id as string;

      // Tenant B Principal cannot list, approve, or reject Tenant A's pending request,
      // even when attempting to forge Tenant A's institution slug.
      const tenantBTransferList = await request(app)
        .get('/api/v1/people/transfer-requests?status=pending')
        .set('Cookie', principalB.cookie)
        .set('x-institution-slug', instA.slug);
      expect(tenantBTransferList.status).toBe(200);
      expect(tenantBTransferList.body.data.some((row: { id: string }) => row.id === req1Id)).toBe(
        false,
      );
      const tenantBApprove = await request(app)
        .post(`/api/v1/people/transfer-requests/${req1Id}/approve`)
        .set('Cookie', principalB.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ effectiveDate: '2027-01-15' });
      expect(tenantBApprove.status).toBe(404);
      const tenantBReject = await request(app)
        .post(`/api/v1/people/transfer-requests/${req1Id}/reject`)
        .set('Cookie', principalB.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ decisionReason: 'Cross-tenant attempt' });
      expect(tenantBReject.status).toBe(404);
      const [stillPendingReq1] = await db
        .select({ status: sectionTransferRequests.status })
        .from(sectionTransferRequests)
        .where(eq(sectionTransferRequests.id, req1Id));
      expect(stillPendingReq1.status).toBe('pending');

      // Non-Principal (School Owner / Admin) cannot approve/reject transfers (DEC-031)
      expect(
        (
          await request(app)
            .post(`/api/v1/people/transfer-requests/${req1Id}/approve`)
            .set('Cookie', ownerA.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({ effectiveDate: '2026-04-20' })
        ).status,
      ).toBe(403);

      // Principal lists and rejects first request
      const listTr = await request(app)
        .get('/api/v1/people/transfer-requests?status=pending')
        .set('Cookie', principalA.cookie)
        .set('x-institution-slug', instA.slug);
      expect(listTr.status).toBe(200);
      expect(listTr.body.data.some((r: { id: string }) => r.id === req1Id)).toBe(true);

      const rejRes = await request(app)
        .post(`/api/v1/people/transfer-requests/${req1Id}/reject`)
        .set('Cookie', principalA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ decisionReason: 'Wait until next week' });
      expect(rejRes.status).toBe(200);

      // Teacher submits second request; Principal approves with explicit effectiveDate 2026-04-20
      const trReq2 = await request(app)
        .post(`/api/v1/people/students/${studentA1Id}/transfer-requests`)
        .set('Cookie', teacherA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ requestedSectionOfferingId: secOffB.id, requestReason: 'Approved re-balance' });
      expect(trReq2.status).toBe(201);
      const req2Id = trReq2.body.data.id as string;

      // Retroactive transfer effectiveDate rejected (422); future effectiveDate 2027-01-15 succeeds (200)
      const retroAppRes = await request(app)
        .post(`/api/v1/people/transfer-requests/${req2Id}/approve`)
        .set('Cookie', principalA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ effectiveDate: '2026-04-20', decisionReason: 'Retroactive attempt' });
      expect(retroAppRes.status).toBe(422);
      expect(retroAppRes.body.error.code).toBe('TRANSFER_EFFECTIVE_DATE_IN_PAST');

      const appRes = await request(app)
        .post(`/api/v1/people/transfer-requests/${req2Id}/approve`)
        .set('Cookie', principalA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ effectiveDate: '2027-01-15', decisionReason: 'Approved' });
      expect(appRes.status).toBe(200);

      // Historical attendance on 2026-04-15 is preserved; placement history has 2 rows
      const a1Placements = await db
        .select()
        .from(studentPlacements)
        .where(
          and(
            eq(studentPlacements.institutionId, instA.id),
            eq(studentPlacements.studentId, studentA1Id),
          ),
        );
      expect(a1Placements).toHaveLength(2);
      const a1Attendance = await db
        .select()
        .from(attendanceRecords)
        .where(
          and(
            eq(attendanceRecords.institutionId, instA.id),
            eq(attendanceRecords.studentId, studentA1Id),
          ),
        );
      expect(a1Attendance).toHaveLength(1);

      // Withdrawal before recorded attendance / current placement fails; valid withdrawal succeeds
      expect(
        (
          await request(app)
            .post(`/api/v1/people/students/${studentA1Id}/archive`)
            .set('Cookie', ownerA.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({ effectiveDate: '2026-04-14', reason: 'family_relocation' })
        ).status,
      ).toBe(422);

      const withdrawOk = await request(app)
        .post(`/api/v1/people/students/${studentA1Id}/archive`)
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ effectiveDate: '2027-01-16', reason: 'family_relocation' });
      expect(withdrawOk.status).toBe(200);
      expect(withdrawOk.body.data.status).toBe('withdrawn');

      // Duplicate withdrawal rejected (409)
      expect(
        (
          await request(app)
            .post(`/api/v1/people/students/${studentA1Id}/archive`)
            .set('Cookie', ownerA.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({ effectiveDate: '2027-01-17', reason: 'family_relocation' })
        ).status,
      ).toBe(409);

      // Promotion of active student (Nursery -> Class 1 in 2027-28)
      const promoPreview = await request(app)
        .get(`/api/v1/people/students/${studentNurId}/promotion-preview`)
        .set('Cookie', ownerA.cookie)
        .set('x-institution-slug', instA.slug);
      expect(promoPreview.status).toBe(200);

      const promoRes = await request(app)
        .post(`/api/v1/people/students/${studentNurId}/promote`)
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ targetClassOfferingId: off1ANext.id, sectionOfferingId: secOff1ANext.id });
      expect(promoRes.status).toBe(201);
      const nurEnrollments = await db
        .select()
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.institutionId, instA.id),
            eq(studentEnrollments.studentId, studentNurId),
          ),
        );
      expect(nurEnrollments).toHaveLength(2);

      // ------------------------------------------------------------------
      // 4. Two-Tenant Isolation (Tenant B -> Tenant A over real HTTP)
      // ------------------------------------------------------------------
      const regB1 = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', ownerB.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instB.slug)
        .send({
          admissionNumber: `B1-${suffix}`,
          fullName: 'Tenant B Student',
          admissionDate: '2026-04-01',
          academicSessionId: ayB1.id,
          classOfferingId: off1B.id,
          placementStartsOn: '2026-04-01',
        });
      expect(regB1.status).toBe(201);
      const studentB1Id = regB1.body.data.id as string;

      // Tenant A actors cannot substitute Tenant B's student ID into read or write routes.
      const tenantAReadsTenantB = await request(app)
        .get(`/api/v1/people/students/${studentB1Id}`)
        .set('Cookie', ownerA.cookie)
        .set('x-institution-slug', instA.slug);
      expect(tenantAReadsTenantB.status).toBe(404);
      const tenantAUpdatesTenantB = await request(app)
        .patch(`/api/v1/people/students/${studentB1Id}`)
        .set('Cookie', ownerA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ fullName: 'Tenant A forged update' });
      expect(tenantAUpdatesTenantB.status).toBe(404);
      const [studentBAfterRejectedUpdate] = await db
        .select({ fullName: students.fullName })
        .from(students)
        .where(and(eq(students.institutionId, instB.id), eq(students.id, studentB1Id)));
      expect(studentBAfterRejectedUpdate.fullName).toBe('Tenant B Student');
      const tenantAGuardiansTenantB = await request(app)
        .get(`/api/v1/people/students/${studentB1Id}/guardians`)
        .set('Cookie', ownerA.cookie)
        .set('x-institution-slug', instA.slug);
      expect(tenantAGuardiansTenantB.status).toBe(404);
      const tenantATransfersTenantB = await request(app)
        .post(`/api/v1/people/students/${studentB1Id}/transfer-requests`)
        .set('Cookie', teacherA.cookie)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ requestedSectionOfferingId: secOffB.id, requestReason: 'Cross-tenant student ID' });
      expect(tenantATransfersTenantB.status).toBe(404);
      const tenantATransfersForTenantBStudent = await db
        .select({ id: sectionTransferRequests.id })
        .from(sectionTransferRequests)
        .where(
          and(
            eq(sectionTransferRequests.institutionId, instA.id),
            eq(sectionTransferRequests.studentId, studentB1Id),
          ),
        );
      expect(tenantATransfersForTenantBStudent).toHaveLength(0);

      expect(
        (
          await request(app)
            .get('/api/v1/people/students?q=Aarav')
            .set('Cookie', ownerB.cookie)
            .set('x-institution-slug', instA.slug)
        ).body.data,
      ).toHaveLength(0);
      expect(
        (
          await request(app)
            .get(`/api/v1/people/students/${studentA1Id}`)
            .set('Cookie', ownerB.cookie)
            .set('x-institution-slug', instA.slug)
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .patch(`/api/v1/people/students/${studentA1Id}`)
            .set('Cookie', ownerB.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({ fullName: 'Hijacked' })
        ).status,
      ).toBe(404);
      const [studentAAfterRejectedUpdate] = await db
        .select({ fullName: students.fullName })
        .from(students)
        .where(and(eq(students.institutionId, instA.id), eq(students.id, studentA1Id)));
      expect(studentAAfterRejectedUpdate.fullName).toBe('Aarav K. Sharma');
      expect(
        (
          await request(app)
            .get(`/api/v1/people/students/${studentA1Id}/guardians`)
            .set('Cookie', ownerB.cookie)
            .set('x-institution-slug', instA.slug)
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/people/students/${studentA1Id}/guardians/${relId}/verify`)
            .set('Cookie', ownerB.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({ verificationMethod: 'in_person' })
        ).status,
      ).toBe(404);
      const [guardianAfterRejectedVerification] = await db
        .select({ verificationMethod: guardianRelationships.verificationMethod })
        .from(guardianRelationships)
        .where(eq(guardianRelationships.id, relId));
      expect(guardianAfterRejectedVerification.verificationMethod).toBe('in_person');
      expect(
        (
          await request(app)
            .post(`/api/v1/people/students/${studentNurId}/promote`)
            .set('Cookie', ownerB.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({ targetClassOfferingId: off2A.id, sectionOfferingId: secOff2A.id })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/people/students/${studentNurId}/archive`)
            .set('Cookie', ownerB.cookie)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({ effectiveDate: '2026-04-21', reason: 'family_relocation' })
        ).status,
      ).toBe(404);

      // Revoked membership denied (403)
      await db
        .update(institutionMemberships)
        .set({ status: 'revoked', revokedAt: new Date() })
        .where(eq(institutionMemberships.id, adminA.membershipId));
      expect(
        (
          await request(app)
            .get(`/api/v1/people/students/${studentA1Id}`)
            .set('Cookie', adminA.cookie)
            .set('x-institution-slug', instA.slug)
        ).status,
      ).toBe(403);
    } finally {
      for (const actor of [
        ownerA,
        principalA,
        adminA,
        accountantA,
        teacherA,
        unassignedTeacherA,
        ownerB,
        principalB,
      ]) {
        await db.delete(sessions).where(eq(sessions.id, actor.sessionId));
      }
      await db
        .delete(guardianRelationships)
        .where(eq(guardianRelationships.institutionId, instA.id));
    }
  });
});
