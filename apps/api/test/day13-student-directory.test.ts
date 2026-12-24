import './require-disposable-database.js';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/config/db.js';
import {
  academicSessions,
  auditEvents,
  classOfferings,
  institutions,
  institutionMemberships,
  schoolClasses,
  studentEnrollments,
  students,
  users,
} from '../src/db/schema.js';
import { peopleRepository } from '../src/modules/people/repository.js';

afterAll(async () => {
  await pool.end();
});

describe('Day 13 PostgreSQL student directory', () => {
  it('returns one row per student with stable enrolment selection, exact filters, counts and pagination', async () => {
    const { randomUUID } = await import('node:crypto');
    const suffix = randomUUID().slice(0, 8);
    const [schoolA] = await db
      .insert(institutions)
      .values({ name: `Day 13 Directory A ${suffix}`, slug: `d13-directory-a-${suffix}` })
      .returning({ id: institutions.id });
    const [schoolB] = await db
      .insert(institutions)
      .values({ name: `Day 13 Directory B ${suffix}`, slug: `d13-directory-b-${suffix}` })
      .returning({ id: institutions.id });

    try {
      const [sessionCurrent] = await db
        .insert(academicSessions)
        .values({
          institutionId: schoolA.id,
          name: `Current ${suffix}`,
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          status: 'active',
        })
        .returning({ id: academicSessions.id });
      const [sessionHistory] = await db
        .insert(academicSessions)
        .values({
          institutionId: schoolA.id,
          name: `History ${suffix}`,
          startsOn: '2027-04-01',
          endsOn: '2028-03-31',
          status: 'completed',
        })
        .returning({ id: academicSessions.id });
      const [classCurrent] = await db
        .insert(schoolClasses)
        .values({ institutionId: schoolA.id, name: `Class Current ${suffix}`, sortOrder: 1 })
        .returning({ id: schoolClasses.id });
      const [classHistory] = await db
        .insert(schoolClasses)
        .values({ institutionId: schoolA.id, name: `Class History ${suffix}`, sortOrder: 2 })
        .returning({ id: schoolClasses.id });
      const [offeringCurrent] = await db
        .insert(classOfferings)
        .values({
          institutionId: schoolA.id,
          schoolClassId: classCurrent.id,
          academicSessionId: sessionCurrent.id,
          sectionsEnabled: false,
        })
        .returning({ id: classOfferings.id });
      const [offeringHistory] = await db
        .insert(classOfferings)
        .values({
          institutionId: schoolA.id,
          schoolClassId: classHistory.id,
          academicSessionId: sessionHistory.id,
          sectionsEnabled: false,
        })
        .returning({ id: classOfferings.id });
      const [actor] = await db
        .insert(users)
        .values({
          email: `d13-actor-${suffix}@schoovanta.test`,
          fullName: 'Day 13 Synthetic Actor',
          passwordHash: 'synthetic-test-hash',
        })
        .returning({ id: users.id });
      await db.insert(institutionMemberships).values({
        institutionId: schoolA.id,
        userId: actor.id,
        status: 'active',
        joinedAt: new Date(),
      });
      const [studentAlpha] = await db
        .insert(students)
        .values({
          institutionId: schoolA.id,
          admissionNumber: `D13-A-${suffix}`,
          fullName: 'Directory Alpha ' + suffix,
          admissionDate: '2026-03-20',
          status: 'active',
        })
        .returning({ id: students.id });
      const [studentBravo] = await db
        .insert(students)
        .values({
          institutionId: schoolA.id,
          admissionNumber: `D13-B-${suffix}`,
          fullName: 'Directory Bravo ' + suffix,
          admissionDate: '2026-04-02',
          status: 'inactive',
        })
        .returning({ id: students.id });
      const [studentSecret] = await db
        .insert(students)
        .values({
          institutionId: schoolB.id,
          admissionNumber: `D13-SECRET-${suffix}`,
          fullName: 'Directory Secret ' + suffix,
          admissionDate: '2026-04-02',
          status: 'active',
        })
        .returning({ id: students.id });

      const [currentEnrollment] = await db
        .insert(studentEnrollments)
        .values({
          institutionId: schoolA.id,
          studentId: studentAlpha.id,
          classOfferingId: offeringCurrent.id,
          schoolClassId: classCurrent.id,
          academicSessionId: sessionCurrent.id,
          status: 'active',
          startsOn: '2026-04-01',
        })
        .returning({ id: studentEnrollments.id });
      await db.insert(studentEnrollments).values({
        institutionId: schoolA.id,
        studentId: studentAlpha.id,
        classOfferingId: offeringHistory.id,
        schoolClassId: classHistory.id,
        academicSessionId: sessionHistory.id,
        status: 'completed',
        startsOn: '2027-04-01',
        endsOn: '2028-03-31',
      });

      const directory = await peopleRepository.listStudents({
        institutionId: schoolA.id,
        page: 1,
        pageSize: 25,
      });
      expect(directory.total).toBe(2);
      expect(directory.rows).toHaveLength(2);
      expect(directory.rows.map((row) => row.id)).toEqual([studentAlpha.id, studentBravo.id]);
      expect(directory.rows[0]).toMatchObject({
        id: studentAlpha.id,
        enrollmentId: currentEnrollment.id,
        className: `Class Current ${suffix}`,
      });

      const firstPage = await peopleRepository.listStudents({
        institutionId: schoolA.id,
        page: 1,
        pageSize: 1,
      });
      const secondPage = await peopleRepository.listStudents({
        institutionId: schoolA.id,
        page: 2,
        pageSize: 1,
      });
      expect(firstPage.total).toBe(2);
      expect(firstPage.rows).toHaveLength(1);
      expect(secondPage.total).toBe(2);
      expect(secondPage.rows).toHaveLength(1);
      expect(firstPage.rows[0].id).not.toBe(secondPage.rows[0].id);

      const historyFilter = await peopleRepository.listStudents({
        institutionId: schoolA.id,
        academicSessionId: sessionHistory.id,
        page: 1,
        pageSize: 25,
      });
      expect(historyFilter.total).toBe(1);
      expect(historyFilter.rows[0]).toMatchObject({
        id: studentAlpha.id,
        enrollmentId: expect.any(String),
        className: `Class History ${suffix}`,
      });

      const classFilter = await peopleRepository.listStudents({
        institutionId: schoolA.id,
        classOfferingId: offeringHistory.id,
        page: 1,
        pageSize: 25,
      });
      expect(classFilter.total).toBe(1);
      expect(classFilter.rows[0].id).toBe(studentAlpha.id);

      const statusFilter = await peopleRepository.listStudents({
        institutionId: schoolA.id,
        status: 'inactive',
        page: 1,
        pageSize: 25,
      });
      expect(statusFilter.total).toBe(1);
      expect(statusFilter.rows[0].id).toBe(studentBravo.id);

      const searchFilter = await peopleRepository.listStudents({
        institutionId: schoolA.id,
        q: `D13-A-${suffix}`,
        page: 1,
        pageSize: 25,
      });
      expect(searchFilter.total).toBe(1);
      expect(searchFilter.rows[0].id).toBe(studentAlpha.id);

      const tenantScoped = await peopleRepository.listStudents({
        institutionId: schoolA.id,
        q: 'Directory Secret',
        page: 1,
        pageSize: 25,
      });
      expect(tenantScoped.total).toBe(0);
      expect(tenantScoped.rows).toEqual([]);

      const [initialVersion] = await db
        .select({ updatedAt: students.updatedAt })
        .from(students)
        .where(and(eq(students.institutionId, schoolA.id), eq(students.id, studentAlpha.id)));
      await new Promise((resolve) => setTimeout(resolve, 10));
      const updated = await peopleRepository.updateStudent({
        institutionId: schoolA.id,
        actorUserId: actor.id,
        studentId: studentAlpha.id,
        fullName: `Directory Alpha Updated ${suffix}`,
        expectedUpdatedAt: initialVersion.updatedAt.toISOString(),
      });
      expect(updated?.fullName).toBe(`Directory Alpha Updated ${suffix}`);
      expect(updated?.updatedAt.getTime()).toBeGreaterThan(initialVersion.updatedAt.getTime());

      await expect(
        peopleRepository.updateStudent({
          institutionId: schoolA.id,
          actorUserId: actor.id,
          studentId: studentAlpha.id,
          fullName: 'Stale directory overwrite',
          expectedUpdatedAt: initialVersion.updatedAt.toISOString(),
        }),
      ).rejects.toMatchObject({ code: 'STUDENT_UPDATE_CONFLICT' });

      const crossTenantUpdate = await peopleRepository.updateStudent({
        institutionId: schoolA.id,
        actorUserId: actor.id,
        studentId: studentSecret.id,
        fullName: 'Must not change tenant B',
      });
      expect(crossTenantUpdate).toBeUndefined();

      const updateAudits = await db
        .select({ action: auditEvents.action, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.institutionId, schoolA.id),
            eq(auditEvents.resourceId, studentAlpha.id),
            eq(auditEvents.action, 'student.update'),
          ),
        );
      expect(updateAudits).toHaveLength(1);
      expect(updateAudits[0].metadata).toMatchObject({ changedFields: ['fullName'] });
    } finally {
      await db.delete(auditEvents).where(eq(auditEvents.institutionId, schoolA.id));
      await db
        .delete(institutionMemberships)
        .where(eq(institutionMemberships.institutionId, schoolA.id));
      await db.delete(users).where(eq(users.email, `d13-actor-${suffix}@schoovanta.test`));
      await db.delete(studentEnrollments).where(eq(studentEnrollments.institutionId, schoolA.id));
      await db.delete(students).where(eq(students.institutionId, schoolA.id));
      await db.delete(students).where(eq(students.institutionId, schoolB.id));
      await db.delete(classOfferings).where(eq(classOfferings.institutionId, schoolA.id));
      await db.delete(academicSessions).where(eq(academicSessions.institutionId, schoolA.id));
      await db.delete(schoolClasses).where(eq(schoolClasses.institutionId, schoolA.id));
      await db.delete(institutions).where(eq(institutions.id, schoolA.id));
      await db.delete(institutions).where(eq(institutions.id, schoolB.id));
    }
  });
});
