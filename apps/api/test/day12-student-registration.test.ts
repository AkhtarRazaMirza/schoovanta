import './require-disposable-database.js';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/config/db.js';

afterAll(async () => {
  await pool.end();
});

describe('Day 12 PostgreSQL student registration', () => {
  it('enforces atomic registration, tenant-scoped admission numbers, and historical non-reuse', async () => {
    const { randomUUID } = await import('node:crypto');
    const request = (await import('supertest')).default;
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const {
      academicSessions,
      auditEvents,
      classOfferings,
      guardianContacts,
      guardianRelationships,
      institutionMemberships,
      institutions,
      membershipRoles,
      schoolClasses,
      sectionOfferings,
      sections,
      sessions,
      studentEnrollments,
      studentPlacements,
      students,
      users,
    } = await import('../src/db/schema.js');
    const { peopleRepository } = await import('../src/modules/people/repository.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { signAccessToken } = await import('../src/modules/auth/jwt.js');

    await seedPermissions();
    const app = createServer(async () => undefined);
    const suffix = randomUUID().slice(0, 8);
    const csrf = `d12-csrf-${suffix}`;
    const headers = { Origin: 'http://localhost:3000', 'x-csrf-token': csrf };
    const passwordHash = await hashPassword('Day12StrongPass!123');
    const [ownerA] = await db
      .insert(users)
      .values({
        email: `d12-a-${suffix}@schoovanta.test`,
        fullName: 'Day 12 Owner A',
        passwordHash,
        isActive: true,
      })
      .returning({ id: users.id });
    const [ownerB] = await db
      .insert(users)
      .values({
        email: `d12-b-${suffix}@schoovanta.test`,
        fullName: 'Day 12 Owner B',
        passwordHash,
        isActive: true,
      })
      .returning({ id: users.id });
    const [schoolA] = await db
      .insert(institutions)
      .values({
        name: `Day 12 School A ${suffix}`,
        slug: `d12-a-${suffix}`,
        status: 'active',
      })
      .returning({ id: institutions.id });
    const [schoolB] = await db
      .insert(institutions)
      .values({
        name: `Day 12 School B ${suffix}`,
        slug: `d12-b-${suffix}`,
        status: 'active',
      })
      .returning({ id: institutions.id });

    try {
      const [memberA] = await db
        .insert(institutionMemberships)
        .values({
          institutionId: schoolA.id,
          userId: ownerA.id,
          status: 'active',
        })
        .returning({ id: institutionMemberships.id });
      const [memberB] = await db
        .insert(institutionMemberships)
        .values({
          institutionId: schoolB.id,
          userId: ownerB.id,
          status: 'active',
        })
        .returning({ id: institutionMemberships.id });
      await db.insert(membershipRoles).values([
        { institutionId: schoolA.id, membershipId: memberA.id, role: 'school_owner' },
        { institutionId: schoolB.id, membershipId: memberB.id, role: 'school_owner' },
      ]);
      const [sessionA] = await db
        .insert(sessions)
        .values({
          userId: ownerA.id,
          activeInstitutionId: schoolA.id,
          tokenHash: `d12-session-a-${suffix}`,
          expiresAt: new Date(Date.now() + 3_600_000),
        })
        .returning({ id: sessions.id });
      const [sessionB] = await db
        .insert(sessions)
        .values({
          userId: ownerB.id,
          activeInstitutionId: schoolB.id,
          tokenHash: `d12-session-b-${suffix}`,
          expiresAt: new Date(Date.now() + 3_600_000),
        })
        .returning({ id: sessions.id });
      const cookieA = `schoovanta_access=${signAccessToken(ownerA.id, sessionA.id)}; schoovanta_csrf=${csrf}`;
      const cookieB = `schoovanta_access=${signAccessToken(ownerB.id, sessionB.id)}; schoovanta_csrf=${csrf}`;

      const [yearA] = await db
        .insert(academicSessions)
        .values({
          institutionId: schoolA.id,
          name: `AY A ${suffix}`,
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          status: 'active',
        })
        .returning({ id: academicSessions.id });
      const [yearB] = await db
        .insert(academicSessions)
        .values({
          institutionId: schoolB.id,
          name: `AY B ${suffix}`,
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          status: 'active',
        })
        .returning({ id: academicSessions.id });
      const [classA] = await db
        .insert(schoolClasses)
        .values({
          institutionId: schoolA.id,
          name: `Class A ${suffix}`,
          sortOrder: 1,
        })
        .returning({ id: schoolClasses.id });
      const [classB] = await db
        .insert(schoolClasses)
        .values({
          institutionId: schoolB.id,
          name: `Class B ${suffix}`,
          sortOrder: 1,
        })
        .returning({ id: schoolClasses.id });
      const [offeringA] = await db
        .insert(classOfferings)
        .values({
          institutionId: schoolA.id,
          schoolClassId: classA.id,
          academicSessionId: yearA.id,
          sectionsEnabled: true,
        })
        .returning({ id: classOfferings.id });
      const [offeringB] = await db
        .insert(classOfferings)
        .values({
          institutionId: schoolB.id,
          schoolClassId: classB.id,
          academicSessionId: yearB.id,
          sectionsEnabled: true,
        })
        .returning({ id: classOfferings.id });

      const [sectionA] = await db
        .insert(sections)
        .values({
          institutionId: schoolA.id,
          schoolClassId: classA.id,
          code: 'A1',
        })
        .returning({ id: sections.id });
      const [sectionB] = await db
        .insert(sections)
        .values({
          institutionId: schoolB.id,
          schoolClassId: classB.id,
          code: 'B1',
        })
        .returning({ id: sections.id });
      const [sectionOfferingA] = await db
        .insert(sectionOfferings)
        .values({
          institutionId: schoolA.id,
          classOfferingId: offeringA.id,
          sectionId: sectionA.id,
          schoolClassId: classA.id,
          academicSessionId: yearA.id,
          sectionsEnabled: true,
          label: 'A1',
        })
        .returning({ id: sectionOfferings.id });
      const [sectionOfferingB] = await db
        .insert(sectionOfferings)
        .values({
          institutionId: schoolB.id,
          classOfferingId: offeringB.id,
          sectionId: sectionB.id,
          schoolClassId: classB.id,
          academicSessionId: yearB.id,
          sectionsEnabled: true,
          label: 'B1',
        })
        .returning({ id: sectionOfferings.id });

      const admissionNumber = `D12-${suffix}`;
      const base = {
        admissionDate: '2026-03-20',
        academicSessionId: yearA.id,
        classOfferingId: offeringA.id,
        sectionOfferingId: sectionOfferingA.id,
        placementStartsOn: '2026-04-01',
      };
      const created = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({
          ...base,
          admissionNumber,
          fullName: `Registered ${suffix}`,
          guardian: { fullName: `Guardian ${suffix}`, phone: '9876543210', relationship: 'Mother' },
        });
      expect(created.status).toBe(201);
      const studentId = created.body.data.id as string;
      expect(created.body.data.admissionNumber).toBe(admissionNumber);
      expect(created.body.data.enrollment.id).toBeTruthy();
      expect(created.body.data.placement.id).toBeTruthy();
      expect(created.body.data.guardian.fullName).toBe(`Guardian ${suffix}`);

      const [studentRow] = await db
        .select({
          institutionId: students.institutionId,
          admissionNumber: students.admissionNumber,
        })
        .from(students)
        .where(eq(students.id, studentId));
      expect(studentRow).toEqual({ institutionId: schoolA.id, admissionNumber });
      const [enrollment] = await db
        .select({
          institutionId: studentEnrollments.institutionId,
          studentId: studentEnrollments.studentId,
        })
        .from(studentEnrollments)
        .where(eq(studentEnrollments.id, created.body.data.enrollment.id));
      expect(enrollment).toEqual({ institutionId: schoolA.id, studentId });
      const [placement] = await db
        .select({
          institutionId: studentPlacements.institutionId,
          sectionOfferingId: studentPlacements.sectionOfferingId,
        })
        .from(studentPlacements)
        .where(eq(studentPlacements.id, created.body.data.placement.id));
      expect(placement).toEqual({
        institutionId: schoolA.id,
        sectionOfferingId: sectionOfferingA.id,
      });
      expect(
        await db
          .select({ id: guardianRelationships.id })
          .from(guardianRelationships)
          .where(eq(guardianRelationships.studentId, studentId)),
      ).toHaveLength(1);
      const [guardianRelationship] = await db
        .select({
          id: guardianRelationships.id,
          verifiedAt: guardianRelationships.verifiedAt,
          verificationMethod: guardianRelationships.verificationMethod,
          verifiedByUserId: guardianRelationships.verifiedByUserId,
        })
        .from(guardianRelationships)
        .where(eq(guardianRelationships.studentId, studentId));
      expect(guardianRelationship.verifiedAt).toBeNull();

      const verificationResponse = await request(app)
        .post(
          '/api/v1/people/students/' +
            studentId +
            '/guardians/' +
            guardianRelationship.id +
            '/verify',
        )
        .set('Cookie', cookieA)
        .set(headers)
        .send({ verificationMethod: 'document_sighted' });
      expect(verificationResponse.status).toBe(200);
      expect(verificationResponse.body.data).toMatchObject({
        relationshipId: guardianRelationship.id,
        verifiedByUserId: ownerA.id,
        verificationMethod: 'document_sighted',
        alreadyVerified: false,
      });
      expect(verificationResponse.body.data.verifiedAt).toBeTruthy();

      const [persistedVerification] = await db
        .select({
          verifiedAt: guardianRelationships.verifiedAt,
          verificationMethod: guardianRelationships.verificationMethod,
          verifiedByUserId: guardianRelationships.verifiedByUserId,
        })
        .from(guardianRelationships)
        .where(eq(guardianRelationships.id, guardianRelationship.id));
      expect(persistedVerification).toMatchObject({
        verificationMethod: 'document_sighted',
        verifiedByUserId: ownerA.id,
      });
      expect(persistedVerification.verifiedAt).toBeInstanceOf(Date);

      const verificationAudits = await db
        .select({ id: auditEvents.id, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(eq(auditEvents.resourceId, guardianRelationship.id));
      expect(verificationAudits).toHaveLength(1);
      expect(verificationAudits[0].metadata).toMatchObject({
        studentId,
        relationshipId: guardianRelationship.id,
        verificationMethod: 'document_sighted',
      });

      const repeatVerification = await request(app)
        .post(
          '/api/v1/people/students/' +
            studentId +
            '/guardians/' +
            guardianRelationship.id +
            '/verify',
        )
        .set('Cookie', cookieA)
        .set(headers)
        .send({ verificationMethod: 'phone_confirmation' });
      expect(repeatVerification.status).toBe(200);
      expect(repeatVerification.body.data.alreadyVerified).toBe(true);
      expect(repeatVerification.body.data.verificationMethod).toBe('document_sighted');
      expect(
        await db
          .select({ id: auditEvents.id })
          .from(auditEvents)
          .where(eq(auditEvents.resourceId, guardianRelationship.id)),
      ).toHaveLength(1);

      await expect(
        db
          .update(guardianRelationships)
          .set({ verificationMethod: 'unapproved_method' })
          .where(eq(guardianRelationships.id, guardianRelationship.id)),
      ).rejects.toThrow();

      const crossTenantVerification = await request(app)
        .post(
          '/api/v1/people/students/' +
            studentId +
            '/guardians/' +
            guardianRelationship.id +
            '/verify',
        )
        .set('Cookie', cookieB)
        .set(headers)
        .send({ verificationMethod: 'in_person' });
      expect(crossTenantVerification.status).toBe(404);
      expect(crossTenantVerification.body.error.code).toBe('GUARDIAN_RELATIONSHIP_NOT_FOUND');

      const [concurrentGuardian] = await db
        .insert(guardianContacts)
        .values({
          institutionId: schoolA.id,
          fullName: 'Concurrent Verification Guardian ' + suffix,
          phone: '9876543211',
        })
        .returning({ id: guardianContacts.id });
      const [concurrentRelationship] = await db
        .insert(guardianRelationships)
        .values({
          institutionId: schoolA.id,
          studentId,
          guardianContactId: concurrentGuardian.id,
          relationship: 'Father',
          isPrimary: false,
        })
        .returning({ id: guardianRelationships.id });
      const concurrentPath =
        '/api/v1/people/students/' +
        studentId +
        '/guardians/' +
        concurrentRelationship.id +
        '/verify';
      const concurrentResults = await Promise.all([
        request(app)
          .post(concurrentPath)
          .set('Cookie', cookieA)
          .set(headers)
          .send({ verificationMethod: 'in_person' }),
        request(app)
          .post(concurrentPath)
          .set('Cookie', cookieA)
          .set(headers)
          .send({ verificationMethod: 'school_record' }),
      ]);
      expect(concurrentResults.map((result) => result.status)).toEqual([200, 200]);
      expect(
        concurrentResults.filter((result) => result.body.data.alreadyVerified === false),
      ).toHaveLength(1);
      expect(
        concurrentResults.filter((result) => result.body.data.alreadyVerified === true),
      ).toHaveLength(1);
      expect(
        await db
          .select({ id: auditEvents.id })
          .from(auditEvents)
          .where(eq(auditEvents.resourceId, concurrentRelationship.id)),
      ).toHaveLength(1);

      const admissionAudit = await db
        .select({
          action: auditEvents.action,
          metadata: auditEvents.metadata,
        })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.institutionId, schoolA.id),
            eq(auditEvents.resourceId, studentId),
            eq(auditEvents.action, 'student.admit'),
          ),
        );
      expect(admissionAudit).toHaveLength(1);
      expect(admissionAudit[0].metadata).toMatchObject({
        enrollmentId: created.body.data.enrollment.id,
        placementId: created.body.data.placement.id,
        guardianLinked: true,
      });

      const duplicate = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({ ...base, admissionNumber, fullName: `Duplicate ${suffix}` });
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.error.code).toBe('STUDENT_CONFLICT');

      const sameNumberOtherSchool = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieB)
        .set(headers)
        .send({
          ...base,
          admissionNumber,
          fullName: `Other School ${suffix}`,
          academicSessionId: yearB.id,
          classOfferingId: offeringB.id,
          sectionOfferingId: sectionOfferingB.id,
        });
      expect(sameNumberOtherSchool.status).toBe(201);
      expect(sameNumberOtherSchool.body.data.admissionNumber).toBe(admissionNumber);

      const archived = await request(app)
        .post(`/api/v1/people/students/${studentId}/archive`)
        .set('Cookie', cookieA)
        .set(headers)
        .send({ effectiveDate: '2026-04-01', reason: 'family_decision' });
      expect(archived.status).toBe(200);
      const historicalReuse = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({ ...base, admissionNumber, fullName: `Historical Reuse ${suffix}` });
      expect(historicalReuse.status).toBe(409);
      expect(historicalReuse.body.error.code).toBe('STUDENT_CONFLICT');

      const noAdmissionNumber = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({ ...base, fullName: `No Admission Number ${suffix}` });
      expect(noAdmissionNumber.status).toBe(201);
      expect(noAdmissionNumber.body.data.admissionNumber).toBeNull();
      const secondNoAdmissionNumber = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({ ...base, fullName: `Second No Admission Number ${suffix}` });
      expect(secondNoAdmissionNumber.status).toBe(201);
      expect(secondNoAdmissionNumber.body.data.admissionNumber).toBeNull();

      const outsideSession = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({
          ...base,
          admissionNumber: `OUTSIDE-${suffix}`,
          fullName: `Outside Session ${suffix}`,
          placementStartsOn: '2027-04-01',
        });
      expect(outsideSession.status).toBe(422);
      expect(outsideSession.body.error.code).toBe('DATE_OUTSIDE_ACADEMIC_SESSION');
      expect(outsideSession.body.error.message).toContain('placement start date');

      const missingSection = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({ ...base, sectionOfferingId: undefined, fullName: `Missing Section ${suffix}` });
      expect(missingSection.status).toBe(422);
      expect(missingSection.body.error.code).toBe('SECTION_REQUIRED');
      const foreignSection = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({
          ...base,
          sectionOfferingId: sectionOfferingB.id,
          fullName: `Foreign Section ${suffix}`,
        });
      expect(foreignSection.status).toBe(404);
      expect(foreignSection.body.error.code).toBe('SECTION_OFFERING_NOT_FOUND');

      const foreignOffering = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({
          ...base,
          classOfferingId: offeringB.id,
          sectionOfferingId: undefined,
          admissionNumber: `FOREIGN-OFFERING-${suffix}`,
          fullName: `Foreign Offering ${suffix}`,
        });
      expect(foreignOffering.status).toBe(404);
      expect(foreignOffering.body.error.code).toBe('CLASS_OFFERING_NOT_FOUND');

      const mismatchedSession = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(headers)
        .send({
          ...base,
          academicSessionId: yearB.id,
          admissionNumber: `MISMATCHED-SESSION-${suffix}`,
          fullName: `Mismatched Session ${suffix}`,
        });
      expect(mismatchedSession.status).toBe(404);
      expect(mismatchedSession.body.error.code).toBe('CLASS_OFFERING_NOT_FOUND');

      const listA = await request(app).get('/api/v1/people/students').set('Cookie', cookieA);
      const listB = await request(app).get('/api/v1/people/students').set('Cookie', cookieB);
      expect(listA.status).toBe(200);
      expect(listB.status).toBe(200);
      expect(listA.body.data.map((row: { id: string }) => row.id)).not.toContain(
        sameNumberOtherSchool.body.data.id,
      );
      expect(listB.body.data.map((row: { id: string }) => row.id)).not.toContain(studentId);

      const enrollmentsBeforeRollback = await db
        .select({ id: studentEnrollments.id })
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.institutionId, schoolA.id),
            eq(studentEnrollments.createdByUserId, ownerA.id),
            eq(studentEnrollments.classOfferingId, offeringA.id),
          ),
        );
      const placementsBeforeRollback = await db
        .select({ id: studentPlacements.id })
        .from(studentPlacements)
        .where(
          and(
            eq(studentPlacements.institutionId, schoolA.id),
            eq(studentPlacements.approvedByUserId, ownerA.id),
            eq(studentPlacements.classOfferingId, offeringA.id),
          ),
        );
      const auditBefore = await db
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.institutionId, schoolA.id),
            eq(auditEvents.actorUserId, ownerA.id),
            eq(auditEvents.action, 'student.admit'),
          ),
        );
      await expect(
        peopleRepository.createStudent({
          institutionId: schoolA.id,
          actorUserId: ownerA.id,
          admissionNumber: `ROLLBACK-${suffix}`,
          fullName: `Rollback Student ${suffix}`,
          admissionDate: '2026-04-01',
          academicSessionId: yearA.id,
          classOfferingId: offeringA.id,
          sectionOfferingId: sectionOfferingA.id,
          placementStartsOn: '2026-04-01',
          guardian: {
            fullName: `Rollback Guardian ${suffix}`,
            relationship: 'R'.repeat(61),
          },
        }),
      ).rejects.toThrow();
      expect(
        await db
          .select({ id: students.id })
          .from(students)
          .where(eq(students.fullName, `Rollback Student ${suffix}`)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ id: guardianContacts.id })
          .from(guardianContacts)
          .where(eq(guardianContacts.fullName, `Rollback Guardian ${suffix}`)),
      ).toHaveLength(0);
      const enrollmentsAfterRollback = await db
        .select({ id: studentEnrollments.id })
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.institutionId, schoolA.id),
            eq(studentEnrollments.createdByUserId, ownerA.id),
            eq(studentEnrollments.classOfferingId, offeringA.id),
          ),
        );
      const placementsAfterRollback = await db
        .select({ id: studentPlacements.id })
        .from(studentPlacements)
        .where(
          and(
            eq(studentPlacements.institutionId, schoolA.id),
            eq(studentPlacements.approvedByUserId, ownerA.id),
            eq(studentPlacements.classOfferingId, offeringA.id),
          ),
        );
      expect(enrollmentsAfterRollback).toHaveLength(enrollmentsBeforeRollback.length);
      expect(placementsAfterRollback).toHaveLength(placementsBeforeRollback.length);
      const auditAfter = await db
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.institutionId, schoolA.id),
            eq(auditEvents.actorUserId, ownerA.id),
            eq(auditEvents.action, 'student.admit'),
          ),
        );
      expect(auditAfter).toHaveLength(auditBefore.length);
    } finally {
      await db.delete(sessions).where(eq(sessions.userId, ownerA.id));
      await db.delete(sessions).where(eq(sessions.userId, ownerB.id));
      await db
        .delete(guardianRelationships)
        .where(eq(guardianRelationships.institutionId, schoolA.id));
      await db
        .delete(guardianRelationships)
        .where(eq(guardianRelationships.institutionId, schoolB.id));
      await db.delete(guardianContacts).where(eq(guardianContacts.institutionId, schoolA.id));
      await db.delete(guardianContacts).where(eq(guardianContacts.institutionId, schoolB.id));
      await db.delete(studentPlacements).where(eq(studentPlacements.institutionId, schoolA.id));
      await db.delete(studentPlacements).where(eq(studentPlacements.institutionId, schoolB.id));
      await db.delete(studentEnrollments).where(eq(studentEnrollments.institutionId, schoolA.id));
      await db.delete(studentEnrollments).where(eq(studentEnrollments.institutionId, schoolB.id));
      await db.delete(students).where(eq(students.institutionId, schoolA.id));
      await db.delete(students).where(eq(students.institutionId, schoolB.id));
      await db.delete(sectionOfferings).where(eq(sectionOfferings.institutionId, schoolA.id));
      await db.delete(sectionOfferings).where(eq(sectionOfferings.institutionId, schoolB.id));
      await db.delete(sections).where(eq(sections.institutionId, schoolA.id));
      await db.delete(sections).where(eq(sections.institutionId, schoolB.id));
      await db.delete(classOfferings).where(eq(classOfferings.institutionId, schoolA.id));
      await db.delete(classOfferings).where(eq(classOfferings.institutionId, schoolB.id));
      await db.delete(schoolClasses).where(eq(schoolClasses.institutionId, schoolA.id));
      await db.delete(schoolClasses).where(eq(schoolClasses.institutionId, schoolB.id));
      await db.delete(academicSessions).where(eq(academicSessions.institutionId, schoolA.id));
      await db.delete(academicSessions).where(eq(academicSessions.institutionId, schoolB.id));
      await db.delete(auditEvents).where(eq(auditEvents.institutionId, schoolA.id));
      await db.delete(auditEvents).where(eq(auditEvents.institutionId, schoolB.id));
      await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, schoolA.id));
      await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, schoolB.id));
      await db
        .delete(institutionMemberships)
        .where(eq(institutionMemberships.institutionId, schoolA.id));
      await db
        .delete(institutionMemberships)
        .where(eq(institutionMemberships.institutionId, schoolB.id));
      await db.delete(institutions).where(eq(institutions.id, schoolA.id));
      await db.delete(institutions).where(eq(institutions.id, schoolB.id));
      await db.delete(users).where(eq(users.id, ownerA.id));
      await db.delete(users).where(eq(users.id, ownerB.id));
    }
  });
});
