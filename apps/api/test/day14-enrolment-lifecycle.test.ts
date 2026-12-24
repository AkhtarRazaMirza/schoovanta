import './require-disposable-database.js';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/config/db.js';
import {
  academicSessions,
  attendanceRecords,
  attendanceSessions,
  auditEvents,
  classOfferings,
  institutionMemberships,
  institutions,
  sectionOfferings,
  sectionTransferRequests,
  sections,
  schoolClasses,
  staff,
  studentEnrollments,
  studentPlacements,
  students,
  teacherAssignments,
  users,
} from '../src/db/schema.js';
import { peopleRepository } from '../src/modules/people/repository.js';

afterAll(async () => {
  await pool.end();
});

describe('Day 14 PostgreSQL enrolment lifecycle', () => {
  it('promotes students, approves and rejects effective-dated transfers, withdraws with a reason, and preserves tenant and attendance history', async () => {
    const { randomUUID } = await import('node:crypto');
    const suffix = randomUUID().slice(0, 8);
    const [school] = await db
      .insert(institutions)
      .values({ name: `Day 14 Lifecycle ${suffix}`, slug: `d14-lifecycle-${suffix}` })
      .returning({ id: institutions.id });
    const [otherSchool] = await db
      .insert(institutions)
      .values({ name: `Day 14 Other ${suffix}`, slug: `d14-other-${suffix}` })
      .returning({ id: institutions.id });

    const [currentSession] = await db
      .insert(academicSessions)
      .values({
        institutionId: school.id,
        name: `2026-27 ${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });
    const [nextSession] = await db
      .insert(academicSessions)
      .values({
        institutionId: school.id,
        name: `2027-28 ${suffix}`,
        startsOn: '2027-04-01',
        endsOn: '2028-03-31',
        status: 'planned',
      })
      .returning({ id: academicSessions.id });
    const [currentClass] = await db
      .insert(schoolClasses)
      .values({ institutionId: school.id, name: `Class 1 ${suffix}`, sortOrder: 1 })
      .returning({ id: schoolClasses.id });
    const [nextClass] = await db
      .insert(schoolClasses)
      .values({ institutionId: school.id, name: `Class 2 ${suffix}`, sortOrder: 2 })
      .returning({ id: schoolClasses.id });
    const [currentOffering] = await db
      .insert(classOfferings)
      .values({
        institutionId: school.id,
        schoolClassId: currentClass.id,
        academicSessionId: currentSession.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });
    const [nextOffering] = await db
      .insert(classOfferings)
      .values({
        institutionId: school.id,
        schoolClassId: nextClass.id,
        academicSessionId: nextSession.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });

    const [teacherUser] = await db
      .insert(users)
      .values({
        email: `d14-teacher-${suffix}@schoovanta.test`,
        fullName: 'Day 14 Synthetic Teacher',
        passwordHash: 'synthetic-test-hash',
      })
      .returning({ id: users.id });
    const [principalUser] = await db
      .insert(users)
      .values({
        email: `d14-principal-${suffix}@schoovanta.test`,
        fullName: 'Day 14 Synthetic Principal',
        passwordHash: 'synthetic-test-hash',
      })
      .returning({ id: users.id });
    const [adminUser] = await db
      .insert(users)
      .values({
        email: `d14-admin-${suffix}@schoovanta.test`,
        fullName: 'Day 14 Synthetic Administrator',
        passwordHash: 'synthetic-test-hash',
      })
      .returning({ id: users.id });
    await db.insert(institutionMemberships).values([
      { institutionId: school.id, userId: teacherUser.id, status: 'active', joinedAt: new Date() },
      {
        institutionId: school.id,
        userId: principalUser.id,
        status: 'active',
        joinedAt: new Date(),
      },
      { institutionId: school.id, userId: adminUser.id, status: 'active', joinedAt: new Date() },
    ]);
    const [teacherStaff] = await db
      .insert(staff)
      .values({
        institutionId: school.id,
        userId: teacherUser.id,
        fullName: 'Day 14 Synthetic Teacher',
        designation: 'Teacher',
      })
      .returning({ id: staff.id });

    const [sectionA] = await db
      .insert(sections)
      .values({ institutionId: school.id, schoolClassId: currentClass.id, code: `A-${suffix}` })
      .returning({ id: sections.id });
    const [sectionB] = await db
      .insert(sections)
      .values({ institutionId: school.id, schoolClassId: currentClass.id, code: `B-${suffix}` })
      .returning({ id: sections.id });
    const [sectionC] = await db
      .insert(sections)
      .values({ institutionId: school.id, schoolClassId: nextClass.id, code: `C-${suffix}` })
      .returning({ id: sections.id });
    const [sectionOfferingA] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: school.id,
        classOfferingId: currentOffering.id,
        sectionId: sectionA.id,
        schoolClassId: currentClass.id,
        academicSessionId: currentSession.id,
        sectionsEnabled: true,
        label: 'A',
      })
      .returning({ id: sectionOfferings.id });
    const [sectionOfferingB] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: school.id,
        classOfferingId: currentOffering.id,
        sectionId: sectionB.id,
        schoolClassId: currentClass.id,
        academicSessionId: currentSession.id,
        sectionsEnabled: true,
        label: 'B',
      })
      .returning({ id: sectionOfferings.id });
    const [sectionOfferingC] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: school.id,
        classOfferingId: nextOffering.id,
        sectionId: sectionC.id,
        schoolClassId: nextClass.id,
        academicSessionId: nextSession.id,
        sectionsEnabled: true,
        label: 'C',
      })
      .returning({ id: sectionOfferings.id });
    await db.insert(teacherAssignments).values({
      institutionId: school.id,
      staffId: teacherStaff.id,
      classOfferingId: currentOffering.id,
      sectionOfferingId: sectionOfferingA.id,
      sectionsEnabled: true,
      startsOn: '2026-04-01',
      endsOn: '2027-03-31',
      createdByUserId: adminUser.id,
    });

    async function createCurrentStudent(label: string) {
      const [student] = await db
        .insert(students)
        .values({
          institutionId: school.id,
          admissionNumber: `D14-${label}-${suffix}`,
          fullName: `Day 14 ${label} Student`,
          admissionDate: '2026-04-01',
        })
        .returning({ id: students.id });
      const [enrollment] = await db
        .insert(studentEnrollments)
        .values({
          institutionId: school.id,
          studentId: student.id,
          classOfferingId: currentOffering.id,
          schoolClassId: currentClass.id,
          academicSessionId: currentSession.id,
          startsOn: '2026-04-01',
          createdByUserId: adminUser.id,
        })
        .returning({ id: studentEnrollments.id });
      const [placement] = await db
        .insert(studentPlacements)
        .values({
          institutionId: school.id,
          studentEnrollmentId: enrollment.id,
          studentId: student.id,
          classOfferingId: currentOffering.id,
          schoolClassId: currentClass.id,
          academicSessionId: currentSession.id,
          sectionOfferingId: sectionOfferingA.id,
          sectionsEnabled: true,
          startsOn: '2026-04-01',
          approvedByUserId: adminUser.id,
        })
        .returning({ id: studentPlacements.id });
      return { studentId: student.id, enrollmentId: enrollment.id, placementId: placement.id };
    }

    const transferStudent = await createCurrentStudent('Transfer');
    const promotionStudent = await createCurrentStudent('Promotion');
    const withdrawalStudent = await createCurrentStudent('Withdrawal');
    const withdrawalConflictStudent = await createCurrentStudent('WithdrawalAttendanceConflict');
    const pendingPromotionTransfer = await peopleRepository.requestSectionTransfer({
      institutionId: school.id,
      actorUserId: teacherUser.id,
      studentId: promotionStudent.studentId,
      requestedSectionOfferingId: sectionOfferingB.id,
      requestedOn: '2026-12-24',
    });
    expect(pendingPromotionTransfer?.status).toBe('pending');

    const [attendanceSession] = await db
      .insert(attendanceSessions)
      .values({
        institutionId: school.id,
        classOfferingId: currentOffering.id,
        academicSessionId: currentSession.id,
        schoolClassId: currentClass.id,
        sectionOfferingId: sectionOfferingA.id,
        sectionsEnabled: true,
        attendanceDate: '2026-12-20',
      })
      .returning({ id: attendanceSessions.id });
    const [attendanceRecord] = await db
      .insert(attendanceRecords)
      .values({
        institutionId: school.id,
        attendanceSessionId: attendanceSession.id,
        studentPlacementId: transferStudent.placementId,
        studentId: transferStudent.studentId,
        classOfferingId: currentOffering.id,
        academicSessionId: currentSession.id,
        sectionOfferingId: sectionOfferingA.id,
        status: 'present',
        markedByUserId: teacherUser.id,
      })
      .returning({ id: attendanceRecords.id });

    const attendanceConflictStudent = await createCurrentStudent('AttendanceConflict');
    const [futureAttendanceSession] = await db
      .insert(attendanceSessions)
      .values({
        institutionId: school.id,
        classOfferingId: currentOffering.id,
        academicSessionId: currentSession.id,
        schoolClassId: currentClass.id,
        sectionOfferingId: sectionOfferingA.id,
        sectionsEnabled: true,
        attendanceDate: '2027-01-02',
      })
      .returning({ id: attendanceSessions.id });
    await db.insert(attendanceRecords).values({
      institutionId: school.id,
      attendanceSessionId: futureAttendanceSession.id,
      studentPlacementId: attendanceConflictStudent.placementId,
      studentId: attendanceConflictStudent.studentId,
      classOfferingId: currentOffering.id,
      academicSessionId: currentSession.id,
      sectionOfferingId: sectionOfferingA.id,
      status: 'present',
      markedByUserId: teacherUser.id,
    });
    const attendanceConflictRequest = await peopleRepository.requestSectionTransfer({
      institutionId: school.id,
      actorUserId: teacherUser.id,
      studentId: attendanceConflictStudent.studentId,
      requestedSectionOfferingId: sectionOfferingB.id,
      requestedOn: '2026-12-24',
    });
    await expect(
      peopleRepository.decideSectionTransfer({
        institutionId: school.id,
        actorUserId: principalUser.id,
        requestId: attendanceConflictRequest!.id,
        decision: 'approved',
        effectiveDate: '2027-01-01',
        decidedOn: '2026-12-24',
      }),
    ).rejects.toMatchObject({ code: 'TRANSFER_ATTENDANCE_CONFLICT' });

    const promotionPreview = await peopleRepository.getPromotionPreview(
      school.id,
      promotionStudent.studentId,
    );
    expect(promotionPreview).toMatchObject({
      nextAcademicSession: { id: nextSession.id, startsOn: '2027-04-01' },
      nextClass: { id: nextClass.id },
      targetClassOffering: { id: nextOffering.id, sectionsEnabled: true },
      availableSections: [{ id: sectionOfferingC.id, label: 'C' }],
    });
    const promotionAttempts = await Promise.allSettled([
      peopleRepository.promoteStudent({
        institutionId: school.id,
        actorUserId: adminUser.id,
        studentId: promotionStudent.studentId,
        targetClassOfferingId: nextOffering.id,
        sectionOfferingId: sectionOfferingC.id,
      }),
      peopleRepository.promoteStudent({
        institutionId: school.id,
        actorUserId: adminUser.id,
        studentId: promotionStudent.studentId,
        targetClassOfferingId: nextOffering.id,
        sectionOfferingId: sectionOfferingC.id,
      }),
    ]);
    const successfulPromotions = promotionAttempts.filter(
      (
        attempt,
      ): attempt is PromiseFulfilledResult<
        NonNullable<typeof attempt extends PromiseFulfilledResult<infer T> ? T : never>
      > => attempt.status === 'fulfilled' && Boolean(attempt.value),
    );
    const failedPromotions = promotionAttempts.filter((attempt) => attempt.status === 'rejected');
    expect(successfulPromotions).toHaveLength(1);
    expect(failedPromotions).toHaveLength(1);
    expect((failedPromotions[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'PROMOTION_SESSION_UNAVAILABLE',
    });
    const promoted = successfulPromotions[0].value;
    expect(promoted).toMatchObject({
      studentId: promotionStudent.studentId,
      academicSessionId: nextSession.id,
      schoolClassId: nextClass.id,
      sectionOfferingId: sectionOfferingC.id,
      startsOn: '2027-04-01',
    });
    const [previousEnrollment] = await db
      .select({ status: studentEnrollments.status, endsOn: studentEnrollments.endsOn })
      .from(studentEnrollments)
      .where(eq(studentEnrollments.id, promotionStudent.enrollmentId));
    const [previousPlacement] = await db
      .select({ endsOn: studentPlacements.endsOn })
      .from(studentPlacements)
      .where(eq(studentPlacements.id, promotionStudent.placementId));
    expect(previousEnrollment).toEqual({ status: 'completed', endsOn: '2027-03-31' });
    expect(previousPlacement.endsOn).toBe('2027-03-31');
    const [cancelledPromotionTransfer] = await db
      .select({ status: sectionTransferRequests.status })
      .from(sectionTransferRequests)
      .where(eq(sectionTransferRequests.id, pendingPromotionTransfer!.id));
    expect(cancelledPromotionTransfer.status).toBe('cancelled');

    const [unsectionedCurrentClass] = await db
      .insert(schoolClasses)
      .values({ institutionId: school.id, name: `Unsectioned Current ${suffix}`, sortOrder: 10 })
      .returning({ id: schoolClasses.id });
    const [unsectionedNextClass] = await db
      .insert(schoolClasses)
      .values({ institutionId: school.id, name: `Unsectioned Next ${suffix}`, sortOrder: 11 })
      .returning({ id: schoolClasses.id });
    const [unsectionedCurrentOffering] = await db
      .insert(classOfferings)
      .values({
        institutionId: school.id,
        schoolClassId: unsectionedCurrentClass.id,
        academicSessionId: currentSession.id,
        sectionsEnabled: false,
      })
      .returning({ id: classOfferings.id });
    const [unsectionedNextOffering] = await db
      .insert(classOfferings)
      .values({
        institutionId: school.id,
        schoolClassId: unsectionedNextClass.id,
        academicSessionId: nextSession.id,
        sectionsEnabled: false,
      })
      .returning({ id: classOfferings.id });
    const [unsectionedStudent] = await db
      .insert(students)
      .values({
        institutionId: school.id,
        admissionNumber: `D14-UNSECTIONED-${suffix}`,
        fullName: 'Day 14 Unsectioned Student',
        admissionDate: '2026-04-01',
      })
      .returning({ id: students.id });
    const [unsectionedEnrollment] = await db
      .insert(studentEnrollments)
      .values({
        institutionId: school.id,
        studentId: unsectionedStudent.id,
        classOfferingId: unsectionedCurrentOffering.id,
        schoolClassId: unsectionedCurrentClass.id,
        academicSessionId: currentSession.id,
        startsOn: '2026-04-01',
        createdByUserId: adminUser.id,
      })
      .returning({ id: studentEnrollments.id });
    await db.insert(studentPlacements).values({
      institutionId: school.id,
      studentEnrollmentId: unsectionedEnrollment.id,
      studentId: unsectionedStudent.id,
      classOfferingId: unsectionedCurrentOffering.id,
      schoolClassId: unsectionedCurrentClass.id,
      academicSessionId: currentSession.id,
      sectionOfferingId: null,
      sectionsEnabled: false,
      startsOn: '2026-04-01',
      approvedByUserId: adminUser.id,
    });
    const unsectionedPreview = await peopleRepository.getPromotionPreview(
      school.id,
      unsectionedStudent.id,
    );
    expect(unsectionedPreview?.targetClassOffering.sectionsEnabled).toBe(false);
    expect(unsectionedPreview?.availableSections).toEqual([]);
    const unsectionedPromotion = await peopleRepository.promoteStudent({
      institutionId: school.id,
      actorUserId: adminUser.id,
      studentId: unsectionedStudent.id,
      targetClassOfferingId: unsectionedNextOffering.id,
    });
    expect(unsectionedPromotion?.sectionOfferingId).toBeNull();

    const [topClass] = await db
      .insert(schoolClasses)
      .values({ institutionId: school.id, name: `Top Class ${suffix}`, sortOrder: 20 })
      .returning({ id: schoolClasses.id });
    const [topOffering] = await db
      .insert(classOfferings)
      .values({
        institutionId: school.id,
        schoolClassId: topClass.id,
        academicSessionId: currentSession.id,
        sectionsEnabled: false,
      })
      .returning({ id: classOfferings.id });
    const [topStudent] = await db
      .insert(students)
      .values({
        institutionId: school.id,
        admissionNumber: `D14-TOP-${suffix}`,
        fullName: 'Day 14 Top Class Student',
        admissionDate: '2026-04-01',
      })
      .returning({ id: students.id });
    const [topEnrollment] = await db
      .insert(studentEnrollments)
      .values({
        institutionId: school.id,
        studentId: topStudent.id,
        classOfferingId: topOffering.id,
        schoolClassId: topClass.id,
        academicSessionId: currentSession.id,
        startsOn: '2026-04-01',
        createdByUserId: adminUser.id,
      })
      .returning({ id: studentEnrollments.id });
    await db.insert(studentPlacements).values({
      institutionId: school.id,
      studentEnrollmentId: topEnrollment.id,
      studentId: topStudent.id,
      classOfferingId: topOffering.id,
      schoolClassId: topClass.id,
      academicSessionId: currentSession.id,
      sectionOfferingId: null,
      sectionsEnabled: false,
      startsOn: '2026-04-01',
      approvedByUserId: adminUser.id,
    });
    await expect(
      peopleRepository.getPromotionPreview(school.id, topStudent.id),
    ).rejects.toMatchObject({ code: 'PROMOTION_PROGRESSION_UNAVAILABLE' });

    const transferRequest = await peopleRepository.requestSectionTransfer({
      institutionId: school.id,
      actorUserId: teacherUser.id,
      studentId: transferStudent.studentId,
      requestedSectionOfferingId: sectionOfferingB.id,
      requestReason: 'Synthetic transfer test',
      requestedOn: '2026-12-24',
    });
    expect(transferRequest).toMatchObject({
      status: 'pending',
      currentSectionLabel: 'A',
      requestedSectionLabel: 'B',
    });
    await expect(
      peopleRepository.requestSectionTransfer({
        institutionId: school.id,
        actorUserId: teacherUser.id,
        studentId: transferStudent.studentId,
        requestedSectionOfferingId: sectionOfferingB.id,
        requestedOn: '2026-12-24',
      }),
    ).rejects.toMatchObject({ code: 'TRANSFER_REQUEST_ALREADY_PENDING' });

    const approvalAttempts = await Promise.allSettled([
      peopleRepository.decideSectionTransfer({
        institutionId: school.id,
        actorUserId: principalUser.id,
        requestId: transferRequest!.id,
        decision: 'approved',
        effectiveDate: '2027-01-01',
        decisionReason: 'Approved synthetic transfer',
        decidedOn: '2026-12-24',
      }),
      peopleRepository.decideSectionTransfer({
        institutionId: school.id,
        actorUserId: principalUser.id,
        requestId: transferRequest!.id,
        decision: 'approved',
        effectiveDate: '2027-01-01',
        decisionReason: 'Duplicate approval attempt',
        decidedOn: '2026-12-24',
      }),
    ]);
    const successfulApprovals = approvalAttempts.filter(
      (attempt) => attempt.status === 'fulfilled' && Boolean(attempt.value),
    );
    const failedApprovals = approvalAttempts.filter((attempt) => attempt.status === 'rejected');
    expect(successfulApprovals).toHaveLength(1);
    expect(failedApprovals).toHaveLength(1);
    expect((failedApprovals[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'TRANSFER_REQUEST_NOT_PENDING',
    });
    const approvedTransfer = (
      successfulApprovals[0] as PromiseFulfilledResult<NonNullable<typeof transferRequest>>
    ).value;
    expect(approvedTransfer).toMatchObject({
      status: 'approved',
      approvedEffectiveDate: '2027-01-01',
      currentSectionLabel: 'A',
      requestedSectionLabel: 'B',
    });
    const [closedPlacement] = await db
      .select({ endsOn: studentPlacements.endsOn })
      .from(studentPlacements)
      .where(eq(studentPlacements.id, transferStudent.placementId));
    expect(closedPlacement.endsOn).toBe('2026-12-31');
    const [newPlacement] = await db
      .select()
      .from(studentPlacements)
      .where(
        and(
          eq(studentPlacements.institutionId, school.id),
          eq(studentPlacements.studentId, transferStudent.studentId),
          eq(studentPlacements.startsOn, '2027-01-01'),
        ),
      );
    expect(newPlacement.sectionOfferingId).toBe(sectionOfferingB.id);
    const [preservedAttendance] = await db
      .select({
        id: attendanceRecords.id,
        studentPlacementId: attendanceRecords.studentPlacementId,
        attendanceSessionId: attendanceRecords.attendanceSessionId,
      })
      .from(attendanceRecords)
      .where(eq(attendanceRecords.id, attendanceRecord.id));
    expect(preservedAttendance).toEqual({
      id: attendanceRecord.id,
      studentPlacementId: transferStudent.placementId,
      attendanceSessionId: attendanceSession.id,
    });
    expect(
      await peopleRepository.canTeacherAccessStudent(
        school.id,
        teacherUser.id,
        transferStudent.studentId,
        '2027-01-02',
      ),
    ).toBe(false);

    const concurrentRequests = await Promise.allSettled([
      peopleRepository.requestSectionTransfer({
        institutionId: school.id,
        actorUserId: teacherUser.id,
        studentId: withdrawalStudent.studentId,
        requestedSectionOfferingId: sectionOfferingB.id,
        requestedOn: '2026-12-24',
      }),
      peopleRepository.requestSectionTransfer({
        institutionId: school.id,
        actorUserId: teacherUser.id,
        studentId: withdrawalStudent.studentId,
        requestedSectionOfferingId: sectionOfferingB.id,
        requestedOn: '2026-12-24',
      }),
    ]);
    const acceptedRequests = concurrentRequests.filter(
      (attempt) => attempt.status === 'fulfilled' && Boolean(attempt.value),
    );
    const rejectedRequests = concurrentRequests.filter((attempt) => attempt.status === 'rejected');
    expect(acceptedRequests).toHaveLength(1);
    expect(rejectedRequests).toHaveLength(1);
    expect((rejectedRequests[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'TRANSFER_REQUEST_ALREADY_PENDING',
    });
    const withdrawalTransfer = (
      acceptedRequests[0] as PromiseFulfilledResult<NonNullable<typeof transferRequest>>
    ).value;
    expect(withdrawalTransfer.status).toBe('pending');
    const rejectedTransfer = await peopleRepository.decideSectionTransfer({
      institutionId: school.id,
      actorUserId: principalUser.id,
      requestId: withdrawalTransfer!.id,
      decision: 'rejected',
      decisionReason: 'Rejected synthetic transfer',
      decidedOn: '2026-12-24',
    });
    expect(rejectedTransfer?.status).toBe('rejected');
    const [unchangedPlacement] = await db
      .select({ endsOn: studentPlacements.endsOn })
      .from(studentPlacements)
      .where(eq(studentPlacements.id, withdrawalStudent.placementId));
    expect(unchangedPlacement.endsOn).toBeNull();

    const pendingBeforeWithdrawal = await peopleRepository.requestSectionTransfer({
      institutionId: school.id,
      actorUserId: teacherUser.id,
      studentId: withdrawalStudent.studentId,
      requestedSectionOfferingId: sectionOfferingB.id,
      requestedOn: '2026-12-24',
    });
    expect(pendingBeforeWithdrawal?.status).toBe('pending');
    await expect(
      peopleRepository.decideSectionTransfer({
        institutionId: school.id,
        actorUserId: principalUser.id,
        requestId: pendingBeforeWithdrawal!.id,
        decision: 'approved',
        effectiveDate: '2026-12-23',
        decidedOn: '2026-12-24',
      }),
    ).rejects.toMatchObject({ code: 'TRANSFER_EFFECTIVE_DATE_IN_PAST' });
    const withdrawn = await peopleRepository.archiveStudent({
      institutionId: school.id,
      actorUserId: adminUser.id,
      studentId: withdrawalStudent.studentId,
      effectiveDate: '2026-12-24',
      reason: 'other',
      otherReason: 'Synthetic withdrawal reason',
    });
    expect(withdrawn?.status).toBe('withdrawn');
    const [withdrawnEnrollment] = await db
      .select({ status: studentEnrollments.status, endsOn: studentEnrollments.endsOn })
      .from(studentEnrollments)
      .where(eq(studentEnrollments.id, withdrawalStudent.enrollmentId));
    const [withdrawnPlacement] = await db
      .select({ endsOn: studentPlacements.endsOn })
      .from(studentPlacements)
      .where(eq(studentPlacements.id, withdrawalStudent.placementId));
    expect(withdrawnEnrollment).toEqual({ status: 'withdrawn', endsOn: '2026-12-24' });
    expect(withdrawnPlacement.endsOn).toBe('2026-12-24');
    const [withdrawalConflictSession] = await db
      .insert(attendanceSessions)
      .values({
        institutionId: school.id,
        classOfferingId: currentOffering.id,
        academicSessionId: currentSession.id,
        schoolClassId: currentClass.id,
        sectionOfferingId: sectionOfferingA.id,
        sectionsEnabled: true,
        attendanceDate: '2026-12-25',
      })
      .returning({ id: attendanceSessions.id });
    await db.insert(attendanceRecords).values({
      institutionId: school.id,
      attendanceSessionId: withdrawalConflictSession.id,
      studentPlacementId: withdrawalConflictStudent.placementId,
      studentId: withdrawalConflictStudent.studentId,
      classOfferingId: currentOffering.id,
      academicSessionId: currentSession.id,
      sectionOfferingId: sectionOfferingA.id,
      status: 'present',
      markedByUserId: teacherUser.id,
    });
    await expect(
      peopleRepository.archiveStudent({
        institutionId: school.id,
        actorUserId: adminUser.id,
        studentId: withdrawalConflictStudent.studentId,
        effectiveDate: '2026-12-24',
        reason: 'family_decision',
      }),
    ).rejects.toMatchObject({ code: 'WITHDRAWAL_AFTER_RECORDED_ATTENDANCE' });
    const [cancelledRequest] = await db
      .select({ status: sectionTransferRequests.status })
      .from(sectionTransferRequests)
      .where(eq(sectionTransferRequests.id, pendingBeforeWithdrawal!.id));
    expect(cancelledRequest.status).toBe('cancelled');
    const [withdrawalAudit] = await db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.institutionId, school.id),
          eq(auditEvents.resourceId, withdrawalStudent.studentId),
          eq(auditEvents.action, 'student.withdraw'),
        ),
      );
    expect(withdrawalAudit.metadata).toMatchObject({
      reason: 'other',
      otherReason: 'Synthetic withdrawal reason',
      effectiveDate: '2026-12-24',
    });
    await expect(
      peopleRepository.archiveStudent({
        institutionId: school.id,
        actorUserId: adminUser.id,
        studentId: withdrawalStudent.studentId,
        effectiveDate: '2026-12-24',
        reason: 'family_relocation',
      }),
    ).rejects.toMatchObject({ code: 'STUDENT_NOT_ACTIVE' });

    const [ambiguousClass] = await db
      .insert(schoolClasses)
      .values({ institutionId: school.id, name: `Class 2 Duplicate ${suffix}`, sortOrder: 2 })
      .returning({ id: schoolClasses.id });
    const ambiguousStudent = await createCurrentStudent('Ambiguous');
    await expect(
      peopleRepository.getPromotionPreview(school.id, ambiguousStudent.studentId),
    ).rejects.toMatchObject({ code: 'PROMOTION_PROGRESSION_UNAVAILABLE' });
    expect(ambiguousClass.id).toBeTruthy();

    await expect(
      peopleRepository.requestSectionTransfer({
        institutionId: school.id,
        actorUserId: adminUser.id,
        studentId: ambiguousStudent.studentId,
        requestedSectionOfferingId: sectionOfferingB.id,
        requestedOn: '2026-12-24',
      }),
    ).rejects.toMatchObject({ code: 'TEACHER_NOT_ASSIGNED_TO_STUDENT' });
    const staleRequest = await peopleRepository.requestSectionTransfer({
      institutionId: school.id,
      actorUserId: teacherUser.id,
      studentId: ambiguousStudent.studentId,
      requestedSectionOfferingId: sectionOfferingB.id,
      requestedOn: '2026-12-24',
    });
    await db
      .update(studentPlacements)
      .set({ endsOn: '2026-12-31' })
      .where(eq(studentPlacements.id, ambiguousStudent.placementId));
    await db.insert(studentPlacements).values({
      institutionId: school.id,
      studentEnrollmentId: ambiguousStudent.enrollmentId,
      studentId: ambiguousStudent.studentId,
      classOfferingId: currentOffering.id,
      schoolClassId: currentClass.id,
      academicSessionId: currentSession.id,
      sectionOfferingId: sectionOfferingB.id,
      sectionsEnabled: true,
      startsOn: '2027-01-01',
      approvedByUserId: principalUser.id,
    });
    await expect(
      peopleRepository.decideSectionTransfer({
        institutionId: school.id,
        actorUserId: principalUser.id,
        requestId: staleRequest!.id,
        decision: 'approved',
        effectiveDate: '2027-02-01',
        decidedOn: '2026-12-24',
      }),
    ).rejects.toMatchObject({ code: 'TRANSFER_REQUEST_STALE' });

    const concurrentLifecycleStudent = await createCurrentStudent('ConcurrentLifecycle');
    const concurrentLifecycleRequest = await peopleRepository.requestSectionTransfer({
      institutionId: school.id,
      actorUserId: teacherUser.id,
      studentId: concurrentLifecycleStudent.studentId,
      requestedSectionOfferingId: sectionOfferingB.id,
      requestedOn: '2026-12-24',
    });
    const lifecycleRace = await Promise.allSettled([
      peopleRepository.decideSectionTransfer({
        institutionId: school.id,
        actorUserId: principalUser.id,
        requestId: concurrentLifecycleRequest!.id,
        decision: 'approved',
        effectiveDate: '2027-01-01',
        decidedOn: '2026-12-24',
      }),
      peopleRepository.archiveStudent({
        institutionId: school.id,
        actorUserId: adminUser.id,
        studentId: concurrentLifecycleStudent.studentId,
        effectiveDate: '2027-01-02',
        reason: 'family_decision',
      }),
    ]);
    expect(lifecycleRace[1].status).toBe('fulfilled');
    if (lifecycleRace[0].status === 'rejected') {
      expect(lifecycleRace[0].reason).toMatchObject({ code: 'STUDENT_NOT_ACTIVE' });
    }
    const [concurrentlyWithdrawn] = await db
      .select({ status: students.status })
      .from(students)
      .where(eq(students.id, concurrentLifecycleStudent.studentId));
    expect(concurrentlyWithdrawn.status).toBe('withdrawn');

    expect(
      await peopleRepository.getPromotionPreview(otherSchool.id, transferStudent.studentId),
    ).toBeUndefined();
    expect(
      await peopleRepository.requestSectionTransfer({
        institutionId: otherSchool.id,
        actorUserId: teacherUser.id,
        studentId: transferStudent.studentId,
        requestedSectionOfferingId: sectionOfferingB.id,
        requestedOn: '2026-12-24',
      }),
    ).toBeUndefined();
    expect(
      await peopleRepository.canTeacherAccessStudent(
        otherSchool.id,
        teacherUser.id,
        transferStudent.studentId,
        '2026-12-24',
      ),
    ).toBe(false);
    expect(
      await peopleRepository.archiveStudent({
        institutionId: otherSchool.id,
        actorUserId: adminUser.id,
        studentId: transferStudent.studentId,
        effectiveDate: '2026-12-24',
        reason: 'family_decision',
      }),
    ).toBeUndefined();
  });
});
