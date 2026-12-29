import { and, asc, desc, eq, gt, gte, ilike, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { suspendMembershipForStaffArchive } from '../institutions/staff-membership-lifecycle.js';
import {
  academicSessions,
  attendanceRecords,
  attendanceSessions,
  auditEvents,
  classOfferings,
  emailDeliveryOutbox,
  guardianContacts,
  guardianRelationships,
  institutionInvitations,
  institutionMemberships,
  schoolClasses,
  sectionOfferings,
  sectionTransferRequests,
  staff,
  studentEnrollments,
  studentPlacements,
  students,
  teacherAssignments,
  users,
} from '../../db/schema.js';
import type {
  GuardianVerificationMethod,
  PeopleRepository,
  PromotionPreviewResult,
  SectionTransferRequestResult,
  VerifyGuardianRelationshipInput,
} from './types.js';

export const peopleRepository: PeopleRepository = {
  async listAvailableStaffUsers(institutionId) {
    return db
      .select({ id: users.id, email: users.email, fullName: users.fullName })
      .from(institutionMemberships)
      .innerJoin(users, eq(users.id, institutionMemberships.userId))
      .leftJoin(
        staff,
        and(
          eq(staff.institutionId, institutionMemberships.institutionId),
          eq(staff.userId, institutionMemberships.userId),
        ),
      )
      .where(
        and(
          eq(institutionMemberships.institutionId, institutionId),
          eq(institutionMemberships.status, 'active'),
          sql`${institutionMemberships.revokedAt} IS NULL`,
          eq(users.isActive, true),
          isNull(staff.id),
        ),
      )
      .orderBy(asc(users.fullName));
  },

  async listStaff(institutionId) {
    return db
      .select({
        id: staff.id,
        userId: staff.userId,
        fullName: staff.fullName,
        designation: staff.designation,
        department: staff.department,
        employmentStatus: staff.employmentStatus,
        phone: staff.phone,
        createdAt: staff.createdAt,
      })
      .from(staff)
      .where(eq(staff.institutionId, institutionId))
      .orderBy(asc(staff.fullName));
  },

  async createStaff(input) {
    return db.transaction(async (transaction) => {
      if (input.userId) {
        const [membership] = await transaction
          .select({ id: institutionMemberships.id })
          .from(institutionMemberships)
          .where(
            and(
              eq(institutionMemberships.institutionId, input.institutionId),
              eq(institutionMemberships.userId, input.userId),
              eq(institutionMemberships.status, 'active'),
              sql`${institutionMemberships.revokedAt} IS NULL`,
            ),
          )
          .limit(1);
        if (!membership)
          throw Object.assign(new Error('User is not an active school member'), {
            code: 'STAFF_USER_MEMBERSHIP_REQUIRED',
          });
      }
      const [record] = await transaction
        .insert(staff)
        .values({
          institutionId: input.institutionId,
          userId: input.userId,
          fullName: input.fullName,
          designation: input.designation,
          department: input.department,
          phone: input.phone,
        })
        .returning({
          id: staff.id,
          userId: staff.userId,
          fullName: staff.fullName,
          designation: staff.designation,
          department: staff.department,
          employmentStatus: staff.employmentStatus,
          phone: staff.phone,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'staff.create',
        resourceType: 'staff',
        resourceId: record.id,
        metadata: {
          userId: record.userId,
          designation: record.designation,
          department: record.department,
        },
      });
      return record;
    });
  },

  async updateStaff(input) {
    return db.transaction(async (transaction) => {
      const [existing] = await transaction
        .select({
          id: staff.id,
          userId: staff.userId,
          employmentStatus: staff.employmentStatus,
        })
        .from(staff)
        .where(and(eq(staff.institutionId, input.institutionId), eq(staff.id, input.staffId)))
        .for('update')
        .limit(1);
      if (!existing) throw Object.assign(new Error('Staff not found'), { code: 'STAFF_NOT_FOUND' });
      if (Object.hasOwn(input, 'userId') && input.userId !== existing.userId) {
        const [activeAssignment] = await transaction
          .select({ id: teacherAssignments.id })
          .from(teacherAssignments)
          .where(
            and(
              eq(teacherAssignments.institutionId, input.institutionId),
              eq(teacherAssignments.staffId, existing.id),
              or(
                sql`${teacherAssignments.endsOn} IS NULL`,
                gte(teacherAssignments.endsOn, new Date().toISOString().slice(0, 10)),
              ),
            ),
          )
          .limit(1);
        if (activeAssignment)
          throw Object.assign(new Error('Staff has assignments'), {
            code: 'STAFF_HAS_ASSIGNMENTS',
          });
      }
      if (input.userId) {
        const [membership] = await transaction
          .select({ id: institutionMemberships.id })
          .from(institutionMemberships)
          .where(
            and(
              eq(institutionMemberships.institutionId, input.institutionId),
              eq(institutionMemberships.userId, input.userId),
              eq(institutionMemberships.status, 'active'),
              sql`${institutionMemberships.revokedAt} IS NULL`,
            ),
          )
          .limit(1);
        if (!membership)
          throw Object.assign(new Error('User is not an active school member'), {
            code: 'STAFF_USER_MEMBERSHIP_REQUIRED',
          });
      }
      const changes: Record<string, unknown> = {};
      const changedFields: string[] = [];
      for (const key of ['userId', 'fullName', 'designation', 'department', 'phone'] as const) {
        if (input[key] !== undefined) {
          changes[key] = input[key];
          changedFields.push(key);
        }
      }
      const [record] = await transaction
        .update(staff)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(staff.id, existing.id))
        .returning({
          id: staff.id,
          userId: staff.userId,
          fullName: staff.fullName,
          designation: staff.designation,
          department: staff.department,
          employmentStatus: staff.employmentStatus,
          phone: staff.phone,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'staff.update',
        resourceType: 'staff',
        resourceId: record.id,
        metadata: { changedFields },
      });
      return record;
    });
  },

  async archiveStaff(input) {
    return db.transaction(async (transaction) => {
      const [record] = await transaction
        .select({ id: staff.id, userId: staff.userId, employmentStatus: staff.employmentStatus })
        .from(staff)
        .where(and(eq(staff.institutionId, input.institutionId), eq(staff.id, input.staffId)))
        .for('update')
        .limit(1);
      if (!record) throw Object.assign(new Error('Staff not found'), { code: 'STAFF_NOT_FOUND' });
      if (record.employmentStatus !== 'active')
        throw Object.assign(new Error('Staff not active'), { code: 'STAFF_NOT_ACTIVE' });
      const futureAssignments = await transaction
        .select({ id: teacherAssignments.id })
        .from(teacherAssignments)
        .where(
          and(
            eq(teacherAssignments.institutionId, input.institutionId),
            eq(teacherAssignments.staffId, record.id),
            sql`${teacherAssignments.startsOn} > ${input.effectiveDate}`,
            or(
              sql`${teacherAssignments.endsOn} IS NULL`,
              sql`${teacherAssignments.endsOn} > ${input.effectiveDate}`,
            ),
          ),
        );
      if (futureAssignments.length)
        throw Object.assign(new Error('Future assignments exist'), {
          code: 'STAFF_FUTURE_ASSIGNMENTS',
        });
      if (record.userId) {
        await suspendMembershipForStaffArchive(transaction, {
          institutionId: input.institutionId,
          userId: record.userId,
          actorUserId: input.actorUserId,
          now: new Date(),
        });
      }
      await transaction
        .update(teacherAssignments)
        .set({ endsOn: input.effectiveDate })
        .where(
          and(
            eq(teacherAssignments.institutionId, input.institutionId),
            eq(teacherAssignments.staffId, record.id),
            lte(teacherAssignments.startsOn, input.effectiveDate),
            or(
              sql`${teacherAssignments.endsOn} IS NULL`,
              sql`${teacherAssignments.endsOn} > ${input.effectiveDate}`,
            ),
          ),
        );
      const [updated] = await transaction
        .update(staff)
        .set({ employmentStatus: 'inactive', updatedAt: new Date() })
        .where(eq(staff.id, record.id))
        .returning({
          id: staff.id,
          fullName: staff.fullName,
          employmentStatus: staff.employmentStatus,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'staff.archive',
        resourceType: 'staff',
        resourceId: updated.id,
        metadata: { effectiveDate: input.effectiveDate },
      });
      return updated;
    });
  },

  async listTeacherAssignments(institutionId, staffId) {
    const filters = [eq(teacherAssignments.institutionId, institutionId)];
    if (staffId) filters.push(eq(teacherAssignments.staffId, staffId));
    return db
      .select({
        id: teacherAssignments.id,
        staffId: teacherAssignments.staffId,
        staffName: staff.fullName,
        userId: staff.userId,
        designation: staff.designation,
        classOfferingId: teacherAssignments.classOfferingId,
        className: schoolClasses.name,
        academicSessionId: classOfferings.academicSessionId,
        sectionOfferingId: teacherAssignments.sectionOfferingId,
        sectionLabel: sectionOfferings.label,
        startsOn: teacherAssignments.startsOn,
        endsOn: teacherAssignments.endsOn,
        cancelledAt: teacherAssignments.cancelledAt,
        cancellationReason: teacherAssignments.cancellationReason,
        archivedAt: teacherAssignments.archivedAt,
      })
      .from(teacherAssignments)
      .innerJoin(
        staff,
        and(
          eq(staff.institutionId, teacherAssignments.institutionId),
          eq(staff.id, teacherAssignments.staffId),
        ),
      )
      .innerJoin(
        classOfferings,
        and(
          eq(classOfferings.institutionId, teacherAssignments.institutionId),
          eq(classOfferings.id, teacherAssignments.classOfferingId),
        ),
      )
      .innerJoin(
        schoolClasses,
        and(
          eq(schoolClasses.institutionId, classOfferings.institutionId),
          eq(schoolClasses.id, classOfferings.schoolClassId),
        ),
      )
      .leftJoin(
        sectionOfferings,
        and(
          eq(sectionOfferings.institutionId, teacherAssignments.institutionId),
          eq(sectionOfferings.id, teacherAssignments.sectionOfferingId),
        ),
      )
      .where(and(...filters))
      .orderBy(asc(staff.fullName), asc(teacherAssignments.startsOn));
  },

  async createTeacherAssignment(input) {
    return db.transaction(async (transaction) => {
      const [teacher] = await transaction
        .select({
          id: staff.id,
          userId: staff.userId,
          employmentStatus: staff.employmentStatus,
        })
        .from(staff)
        .where(and(eq(staff.institutionId, input.institutionId), eq(staff.id, input.staffId)))
        .for('share')
        .limit(1);
      if (!teacher || !teacher.userId || teacher.employmentStatus !== 'active')
        throw Object.assign(new Error('Active linked teacher not found'), {
          code: 'TEACHER_STAFF_NOT_ASSIGNABLE',
        });
      const [offering] = await transaction
        .select({
          id: classOfferings.id,
          schoolClassId: classOfferings.schoolClassId,
          sectionsEnabled: classOfferings.sectionsEnabled,
          sessionStartsOn: academicSessions.startsOn,
          sessionEndsOn: academicSessions.endsOn,
        })
        .from(classOfferings)
        .innerJoin(
          academicSessions,
          and(
            eq(academicSessions.institutionId, classOfferings.institutionId),
            eq(academicSessions.id, classOfferings.academicSessionId),
          ),
        )
        .where(
          and(
            eq(classOfferings.institutionId, input.institutionId),
            eq(classOfferings.id, input.classOfferingId),
          ),
        )
        .for('share')
        .limit(1);
      if (!offering)
        throw Object.assign(new Error('Class offering not found'), {
          code: 'CLASS_OFFERING_NOT_FOUND',
        });
      if (
        input.startsOn < offering.sessionStartsOn ||
        input.startsOn > offering.sessionEndsOn ||
        (input.endsOn && input.endsOn > offering.sessionEndsOn)
      )
        throw Object.assign(new Error('Dates outside session'), {
          code: 'TEACHER_ASSIGNMENT_DATE_OUTSIDE_SESSION',
        });
      if (offering.sectionsEnabled && !input.sectionOfferingId)
        throw Object.assign(new Error('Section required'), {
          code: 'TEACHER_ASSIGNMENT_SECTION_REQUIRED',
        });
      if (!offering.sectionsEnabled && input.sectionOfferingId)
        throw Object.assign(new Error('Sections disabled'), {
          code: 'TEACHER_ASSIGNMENT_SECTIONS_DISABLED',
        });
      if (input.sectionOfferingId) {
        const [section] = await transaction
          .select({ id: sectionOfferings.id })
          .from(sectionOfferings)
          .where(
            and(
              eq(sectionOfferings.institutionId, input.institutionId),
              eq(sectionOfferings.id, input.sectionOfferingId),
              eq(sectionOfferings.classOfferingId, offering.id),
            ),
          )
          .limit(1);
        if (!section)
          throw Object.assign(new Error('Section not found'), {
            code: 'SECTION_OFFERING_NOT_FOUND',
          });
      }
      const [assignment] = await transaction
        .insert(teacherAssignments)
        .values({
          institutionId: input.institutionId,
          staffId: teacher.id,
          classOfferingId: offering.id,
          sectionOfferingId: input.sectionOfferingId ?? null,
          sectionsEnabled: offering.sectionsEnabled,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          createdByUserId: input.actorUserId,
        })
        .returning({
          id: teacherAssignments.id,
          staffId: teacherAssignments.staffId,
          classOfferingId: teacherAssignments.classOfferingId,
          sectionOfferingId: teacherAssignments.sectionOfferingId,
          startsOn: teacherAssignments.startsOn,
          endsOn: teacherAssignments.endsOn,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'teacher_assignment.create',
        resourceType: 'teacher_assignment',
        resourceId: assignment.id,
        metadata: {
          staffId: assignment.staffId,
          classOfferingId: assignment.classOfferingId,
          sectionOfferingId: assignment.sectionOfferingId,
          startsOn: assignment.startsOn,
          endsOn: assignment.endsOn,
        },
      });
      return assignment;
    });
  },

  async endTeacherAssignment(input) {
    return db.transaction(async (transaction) => {
      const [assignment] = await transaction
        .select({
          id: teacherAssignments.id,
          startsOn: teacherAssignments.startsOn,
          endsOn: teacherAssignments.endsOn,
          cancelledAt: teacherAssignments.cancelledAt,
        })
        .from(teacherAssignments)
        .where(
          and(
            eq(teacherAssignments.institutionId, input.institutionId),
            eq(teacherAssignments.id, input.assignmentId),
          ),
        )
        .for('update')
        .limit(1);
      if (!assignment)
        throw Object.assign(new Error('Assignment not found'), {
          code: 'TEACHER_ASSIGNMENT_NOT_FOUND',
        });
      if (assignment.cancelledAt)
        throw Object.assign(new Error('Assignment is cancelled'), {
          code: 'TEACHER_ASSIGNMENT_ALREADY_CANCELLED',
        });
      if (
        input.endsOn < assignment.startsOn ||
        (assignment.endsOn && input.endsOn > assignment.endsOn)
      )
        throw Object.assign(new Error('Invalid assignment end date'), {
          code: 'TEACHER_ASSIGNMENT_END_DATE_INVALID',
        });
      const [result] = await transaction
        .update(teacherAssignments)
        .set({ endsOn: input.endsOn })
        .where(eq(teacherAssignments.id, assignment.id))
        .returning({ id: teacherAssignments.id, endsOn: teacherAssignments.endsOn });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'teacher_assignment.end',
        resourceType: 'teacher_assignment',
        resourceId: assignment.id,
        metadata: { endsOn: result.endsOn },
      });
      return result;
    });
  },

  async cancelTeacherAssignment(input) {
    return db.transaction(async (transaction) => {
      const [assignment] = await transaction
        .select({
          id: teacherAssignments.id,
          startsOn: teacherAssignments.startsOn,
          endsOn: teacherAssignments.endsOn,
          cancelledAt: teacherAssignments.cancelledAt,
        })
        .from(teacherAssignments)
        .where(
          and(
            eq(teacherAssignments.institutionId, input.institutionId),
            eq(teacherAssignments.id, input.assignmentId),
          ),
        )
        .for('update')
        .limit(1);
      if (!assignment)
        throw Object.assign(new Error('Assignment not found'), {
          code: 'TEACHER_ASSIGNMENT_NOT_FOUND',
        });
      if (assignment.cancelledAt)
        throw Object.assign(new Error('Assignment is already cancelled'), {
          code: 'TEACHER_ASSIGNMENT_ALREADY_CANCELLED',
        });
      const [dateRow] = await transaction
        .select({ currentDate: sql<string>`CURRENT_DATE::text` })
        .from(teacherAssignments)
        .where(eq(teacherAssignments.id, assignment.id))
        .limit(1);
      if (assignment.startsOn <= dateRow.currentDate)
        throw Object.assign(new Error('Only upcoming assignments can be cancelled'), {
          code: 'TEACHER_ASSIGNMENT_NOT_UPCOMING',
        });
      const [result] = await transaction
        .update(teacherAssignments)
        .set({
          cancelledAt: sql`now()`,
          cancelledByUserId: input.actorUserId,
          cancellationReason: input.reason,
        })
        .where(
          and(
            eq(teacherAssignments.institutionId, input.institutionId),
            eq(teacherAssignments.id, assignment.id),
            isNull(teacherAssignments.cancelledAt),
          ),
        )
        .returning({
          id: teacherAssignments.id,
          cancelledAt: teacherAssignments.cancelledAt,
          cancellationReason: teacherAssignments.cancellationReason,
        });
      if (!result?.cancelledAt || !result.cancellationReason)
        throw Object.assign(new Error('Assignment is already cancelled'), {
          code: 'TEACHER_ASSIGNMENT_ALREADY_CANCELLED',
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'teacher_assignment.cancel',
        resourceType: 'teacher_assignment',
        resourceId: assignment.id,
        metadata: {
          startsOn: assignment.startsOn,
          endsOn: assignment.endsOn,
          reason: input.reason,
        },
      });
      return {
        ...result,
        cancelledAt: result.cancelledAt!,
        cancellationReason: result.cancellationReason!,
      };
    });
  },

  async archiveTeacherAssignment(input) {
    return db.transaction(async (transaction) => {
      const [assignment] = await transaction
        .select({
          id: teacherAssignments.id,
          startsOn: teacherAssignments.startsOn,
          endsOn: teacherAssignments.endsOn,
          cancelledAt: teacherAssignments.cancelledAt,
          archivedAt: teacherAssignments.archivedAt,
        })
        .from(teacherAssignments)
        .where(
          and(
            eq(teacherAssignments.institutionId, input.institutionId),
            eq(teacherAssignments.id, input.assignmentId),
          ),
        )
        .for('update')
        .limit(1);
      if (!assignment)
        throw Object.assign(new Error('Assignment not found'), {
          code: 'TEACHER_ASSIGNMENT_NOT_FOUND',
        });
      if (assignment.archivedAt)
        throw Object.assign(new Error('Assignment is already archived'), {
          code: 'TEACHER_ASSIGNMENT_ALREADY_ARCHIVED',
        });
      const [dateRow] = await transaction
        .select({ currentDate: sql<string>`CURRENT_DATE::text` })
        .from(teacherAssignments)
        .where(eq(teacherAssignments.id, assignment.id))
        .limit(1);
      const isHistorical =
        Boolean(assignment.cancelledAt) ||
        Boolean(assignment.endsOn && assignment.endsOn <= dateRow.currentDate);
      if (!isHistorical)
        throw Object.assign(new Error('Only ended or cancelled assignments can be archived'), {
          code: 'TEACHER_ASSIGNMENT_NOT_HISTORICAL',
        });
      const [result] = await transaction
        .update(teacherAssignments)
        .set({ archivedAt: sql`now()`, archivedByUserId: input.actorUserId })
        .where(
          and(
            eq(teacherAssignments.institutionId, input.institutionId),
            eq(teacherAssignments.id, assignment.id),
            isNull(teacherAssignments.archivedAt),
          ),
        )
        .returning({ id: teacherAssignments.id, archivedAt: teacherAssignments.archivedAt });
      if (!result?.archivedAt)
        throw Object.assign(new Error('Assignment is already archived'), {
          code: 'TEACHER_ASSIGNMENT_ALREADY_ARCHIVED',
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'teacher_assignment.archive',
        resourceType: 'teacher_assignment',
        resourceId: assignment.id,
        metadata: {
          startsOn: assignment.startsOn,
          endsOn: assignment.endsOn,
          cancelledAt: assignment.cancelledAt,
        },
      });
      return { ...result, archivedAt: result.archivedAt! };
    });
  },

  async createStudent(input) {
    return db.transaction(async (transaction) => {
      const [offering] = await transaction
        .select({
          id: classOfferings.id,
          schoolClassId: classOfferings.schoolClassId,
          academicSessionId: classOfferings.academicSessionId,
          sectionsEnabled: classOfferings.sectionsEnabled,
          sessionStartsOn: academicSessions.startsOn,
          sessionEndsOn: academicSessions.endsOn,
          sessionStatus: academicSessions.status,
        })
        .from(classOfferings)
        .innerJoin(
          academicSessions,
          and(
            eq(academicSessions.institutionId, classOfferings.institutionId),
            eq(academicSessions.id, classOfferings.academicSessionId),
          ),
        )
        .where(
          and(
            eq(classOfferings.institutionId, input.institutionId),
            eq(classOfferings.id, input.classOfferingId),
            eq(classOfferings.academicSessionId, input.academicSessionId),
          ),
        )
        .for('share')
        .limit(1);

      if (!offering)
        throw Object.assign(new Error('Offering not found'), {
          code: 'CLASS_OFFERING_NOT_FOUND',
        });
      if (offering.sessionStatus === 'archived' || offering.sessionStatus === 'completed') {
        throw Object.assign(new Error('Session is closed'), {
          code: 'ACADEMIC_SESSION_CLOSED',
        });
      }
      if (
        input.placementStartsOn < offering.sessionStartsOn ||
        input.placementStartsOn > offering.sessionEndsOn
      ) {
        throw Object.assign(new Error('Dates outside academic session'), {
          code: 'DATE_OUTSIDE_ACADEMIC_SESSION',
        });
      }
      if (offering.sectionsEnabled && !input.sectionOfferingId) {
        throw Object.assign(new Error('Section required'), { code: 'SECTION_REQUIRED' });
      }
      if (!offering.sectionsEnabled && input.sectionOfferingId) {
        throw Object.assign(new Error('Sections disabled'), { code: 'SECTIONS_DISABLED' });
      }

      let sectionOffering: { id: string } | undefined;
      if (input.sectionOfferingId) {
        const [section] = await transaction
          .select({ id: sectionOfferings.id })
          .from(sectionOfferings)
          .where(
            and(
              eq(sectionOfferings.institutionId, input.institutionId),
              eq(sectionOfferings.id, input.sectionOfferingId),
              eq(sectionOfferings.classOfferingId, offering.id),
              eq(sectionOfferings.schoolClassId, offering.schoolClassId),
              eq(sectionOfferings.academicSessionId, offering.academicSessionId),
            ),
          )
          .limit(1);
        if (!section)
          throw Object.assign(new Error('Section offering not found'), {
            code: 'SECTION_OFFERING_NOT_FOUND',
          });
        sectionOffering = section;
      }

      const [student] = await transaction
        .insert(students)
        .values({
          institutionId: input.institutionId,
          admissionNumber: input.admissionNumber,
          fullName: input.fullName,
          dateOfBirth: input.dateOfBirth,
          admissionDate: input.admissionDate,
        })
        .returning({
          id: students.id,
          admissionNumber: students.admissionNumber,
          fullName: students.fullName,
          dateOfBirth: students.dateOfBirth,
          admissionDate: students.admissionDate,
          status: students.status,
          createdAt: students.createdAt,
        });

      const [enrollment] = await transaction
        .insert(studentEnrollments)
        .values({
          institutionId: input.institutionId,
          studentId: student.id,
          classOfferingId: offering.id,
          schoolClassId: offering.schoolClassId,
          academicSessionId: offering.academicSessionId,
          startsOn: input.placementStartsOn,
          createdByUserId: input.actorUserId,
        })
        .returning({ id: studentEnrollments.id, status: studentEnrollments.status });

      const [placement] = await transaction
        .insert(studentPlacements)
        .values({
          institutionId: input.institutionId,
          studentEnrollmentId: enrollment.id,
          studentId: student.id,
          classOfferingId: offering.id,
          schoolClassId: offering.schoolClassId,
          academicSessionId: offering.academicSessionId,
          sectionOfferingId: sectionOffering?.id,
          sectionsEnabled: offering.sectionsEnabled,
          startsOn: input.placementStartsOn,
          approvedByUserId: input.actorUserId,
        })
        .returning({ id: studentPlacements.id });

      let guardian: { id: string; fullName: string } | undefined;
      if (input.guardian) {
        const [contact] = await transaction
          .insert(guardianContacts)
          .values({
            institutionId: input.institutionId,
            fullName: input.guardian.fullName,
            phone: input.guardian.phone,
            email: input.guardian.email,
          })
          .returning({ id: guardianContacts.id, fullName: guardianContacts.fullName });
        await transaction.insert(guardianRelationships).values({
          institutionId: input.institutionId,
          studentId: student.id,
          guardianContactId: contact.id,
          relationship: input.guardian.relationship,
          isPrimary: true,
        });
        guardian = contact;
      }

      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'student.admit',
        resourceType: 'student',
        resourceId: student.id,
        metadata: {
          enrollmentId: enrollment.id,
          placementId: placement.id,
          academicSessionId: offering.academicSessionId,
          classOfferingId: offering.id,
          sectionOfferingId: sectionOffering?.id ?? null,
          guardianLinked: Boolean(guardian),
        },
      });

      return { ...student, enrollment, placement, guardian: guardian ?? null };
    });
  },

  async getPromotionPreview(institutionId, studentId) {
    const [student] = await db
      .select({ id: students.id, status: students.status })
      .from(students)
      .where(and(eq(students.institutionId, institutionId), eq(students.id, studentId)))
      .limit(1);
    if (!student) return undefined;
    if (student.status !== 'active') {
      throw Object.assign(new Error('Only active students can be promoted'), {
        code: 'STUDENT_NOT_ACTIVE',
      });
    }

    const currentRows = await db
      .select({
        enrollmentId: studentEnrollments.id,
        academicSessionId: academicSessions.id,
        academicSessionName: academicSessions.name,
        academicSessionStartsOn: academicSessions.startsOn,
        academicSessionEndsOn: academicSessions.endsOn,
        academicSessionStatus: academicSessions.status,
        schoolClassId: schoolClasses.id,
        className: schoolClasses.name,
        classSortOrder: schoolClasses.sortOrder,
      })
      .from(studentEnrollments)
      .innerJoin(
        academicSessions,
        and(
          eq(academicSessions.institutionId, studentEnrollments.institutionId),
          eq(academicSessions.id, studentEnrollments.academicSessionId),
        ),
      )
      .innerJoin(
        schoolClasses,
        and(
          eq(schoolClasses.institutionId, studentEnrollments.institutionId),
          eq(schoolClasses.id, studentEnrollments.schoolClassId),
        ),
      )
      .where(
        and(
          eq(studentEnrollments.institutionId, institutionId),
          eq(studentEnrollments.studentId, studentId),
          eq(studentEnrollments.status, 'active'),
          isNull(studentEnrollments.endsOn),
        ),
      )
      .orderBy(desc(studentEnrollments.startsOn))
      .limit(2);
    const current = currentRows[0];
    if (currentRows.length > 1) {
      throw Object.assign(new Error('Student has multiple active enrolments'), {
        code: 'MULTIPLE_ACTIVE_ENROLLMENTS',
      });
    }
    if (!current) {
      throw Object.assign(new Error('No current active enrolment was found'), {
        code: 'CURRENT_ENROLLMENT_NOT_FOUND',
      });
    }
    if (
      current.academicSessionStatus === 'planned' ||
      current.academicSessionStatus === 'archived'
    ) {
      throw Object.assign(new Error('Promotion is unavailable from this academic session'), {
        code: 'PROMOTION_SESSION_UNAVAILABLE',
      });
    }

    const [nextSession] = await db
      .select({
        id: academicSessions.id,
        name: academicSessions.name,
        startsOn: academicSessions.startsOn,
        endsOn: academicSessions.endsOn,
        status: academicSessions.status,
      })
      .from(academicSessions)
      .where(
        and(
          eq(academicSessions.institutionId, institutionId),
          gt(academicSessions.startsOn, current.academicSessionStartsOn),
        ),
      )
      .orderBy(asc(academicSessions.startsOn))
      .limit(1);
    if (!nextSession || nextSession.status === 'completed' || nextSession.status === 'archived') {
      throw Object.assign(new Error('The next academic session is not configured for promotion'), {
        code: 'PROMOTION_SESSION_UNAVAILABLE',
      });
    }

    const nextClasses = await db
      .select({
        id: schoolClasses.id,
        name: schoolClasses.name,
        sortOrder: schoolClasses.sortOrder,
      })
      .from(schoolClasses)
      .where(
        and(
          eq(schoolClasses.institutionId, institutionId),
          eq(schoolClasses.isActive, true),
          gt(schoolClasses.sortOrder, current.classSortOrder),
        ),
      )
      .orderBy(asc(schoolClasses.sortOrder), asc(schoolClasses.name))
      .limit(2);
    const nextClass = nextClasses[0];
    if (!nextClass || (nextClasses[1] && nextClasses[1].sortOrder === nextClass.sortOrder)) {
      throw Object.assign(new Error('The next class progression is missing or ambiguous'), {
        code: 'PROMOTION_PROGRESSION_UNAVAILABLE',
      });
    }

    const [targetClassOffering] = await db
      .select({ id: classOfferings.id, sectionsEnabled: classOfferings.sectionsEnabled })
      .from(classOfferings)
      .where(
        and(
          eq(classOfferings.institutionId, institutionId),
          eq(classOfferings.schoolClassId, nextClass.id),
          eq(classOfferings.academicSessionId, nextSession.id),
        ),
      )
      .limit(1);
    if (!targetClassOffering) {
      throw Object.assign(new Error('The next class is not offered in the next academic session'), {
        code: 'PROMOTION_OFFERING_UNAVAILABLE',
      });
    }

    const availableSections = targetClassOffering.sectionsEnabled
      ? await db
          .select({ id: sectionOfferings.id, label: sectionOfferings.label })
          .from(sectionOfferings)
          .where(
            and(
              eq(sectionOfferings.institutionId, institutionId),
              eq(sectionOfferings.classOfferingId, targetClassOffering.id),
            ),
          )
          .orderBy(asc(sectionOfferings.label))
      : [];
    if (targetClassOffering.sectionsEnabled && availableSections.length === 0) {
      throw Object.assign(
        new Error('The next class has sections enabled but no sections configured'),
        {
          code: 'PROMOTION_SECTIONS_UNAVAILABLE',
        },
      );
    }

    return {
      studentId,
      currentEnrollment: {
        id: current.enrollmentId,
        academicSessionId: current.academicSessionId,
        academicSessionName: current.academicSessionName,
        academicSessionEndsOn: current.academicSessionEndsOn,
        schoolClassId: current.schoolClassId,
        className: current.className,
        classSortOrder: current.classSortOrder,
      },
      nextAcademicSession: {
        id: nextSession.id,
        name: nextSession.name,
        startsOn: nextSession.startsOn,
        endsOn: nextSession.endsOn,
      },
      nextClass,
      targetClassOffering,
      availableSections,
    } satisfies PromotionPreviewResult;
  },

  async promoteStudent(input) {
    return db.transaction(async (transaction) => {
      const [student] = await transaction
        .select({ id: students.id, status: students.status })
        .from(students)
        .where(
          and(eq(students.institutionId, input.institutionId), eq(students.id, input.studentId)),
        )
        .for('update')
        .limit(1);
      if (!student) return undefined;
      if (student.status !== 'active') {
        throw Object.assign(new Error('Only active students can be promoted'), {
          code: 'STUDENT_NOT_ACTIVE',
        });
      }

      const currentRows = await transaction
        .select({
          enrollmentId: studentEnrollments.id,
          academicSessionId: academicSessions.id,
          sessionStartsOn: academicSessions.startsOn,
          sessionEndsOn: academicSessions.endsOn,
          sessionStatus: academicSessions.status,
          schoolClassId: schoolClasses.id,
          classSortOrder: schoolClasses.sortOrder,
        })
        .from(studentEnrollments)
        .innerJoin(
          academicSessions,
          and(
            eq(academicSessions.institutionId, studentEnrollments.institutionId),
            eq(academicSessions.id, studentEnrollments.academicSessionId),
          ),
        )
        .innerJoin(
          schoolClasses,
          and(
            eq(schoolClasses.institutionId, studentEnrollments.institutionId),
            eq(schoolClasses.id, studentEnrollments.schoolClassId),
          ),
        )
        .where(
          and(
            eq(studentEnrollments.institutionId, input.institutionId),
            eq(studentEnrollments.studentId, input.studentId),
            eq(studentEnrollments.status, 'active'),
            isNull(studentEnrollments.endsOn),
          ),
        )
        .for('update')
        .limit(2);
      const current = currentRows[0];
      if (currentRows.length > 1) {
        throw Object.assign(new Error('Student has multiple active enrolments'), {
          code: 'MULTIPLE_ACTIVE_ENROLLMENTS',
        });
      }
      if (!current) {
        throw Object.assign(new Error('No current active enrolment was found'), {
          code: 'CURRENT_ENROLLMENT_NOT_FOUND',
        });
      }
      if (current.sessionStatus === 'planned' || current.sessionStatus === 'archived') {
        throw Object.assign(new Error('Promotion is unavailable from this academic session'), {
          code: 'PROMOTION_SESSION_UNAVAILABLE',
        });
      }

      const [nextSession] = await transaction
        .select({
          id: academicSessions.id,
          startsOn: academicSessions.startsOn,
          endsOn: academicSessions.endsOn,
          status: academicSessions.status,
        })
        .from(academicSessions)
        .where(
          and(
            eq(academicSessions.institutionId, input.institutionId),
            gt(academicSessions.startsOn, current.sessionStartsOn),
          ),
        )
        .orderBy(asc(academicSessions.startsOn))
        .limit(1);
      if (!nextSession || nextSession.status === 'completed' || nextSession.status === 'archived') {
        throw Object.assign(new Error('The next academic session is not available'), {
          code: 'PROMOTION_SESSION_UNAVAILABLE',
        });
      }

      const nextClasses = await transaction
        .select({ id: schoolClasses.id, sortOrder: schoolClasses.sortOrder })
        .from(schoolClasses)
        .where(
          and(
            eq(schoolClasses.institutionId, input.institutionId),
            eq(schoolClasses.isActive, true),
            gt(schoolClasses.sortOrder, current.classSortOrder),
          ),
        )
        .orderBy(asc(schoolClasses.sortOrder), asc(schoolClasses.name))
        .limit(2);
      const nextClass = nextClasses[0];
      if (!nextClass || (nextClasses[1] && nextClasses[1].sortOrder === nextClass.sortOrder)) {
        throw Object.assign(new Error('The next class progression is missing or ambiguous'), {
          code: 'PROMOTION_PROGRESSION_UNAVAILABLE',
        });
      }

      const [targetOffering] = await transaction
        .select({
          id: classOfferings.id,
          schoolClassId: classOfferings.schoolClassId,
          sectionsEnabled: classOfferings.sectionsEnabled,
        })
        .from(classOfferings)
        .where(
          and(
            eq(classOfferings.institutionId, input.institutionId),
            eq(classOfferings.id, input.targetClassOfferingId),
            eq(classOfferings.schoolClassId, nextClass.id),
            eq(classOfferings.academicSessionId, nextSession.id),
          ),
        )
        .for('share')
        .limit(1);
      if (!targetOffering) {
        throw Object.assign(new Error('Selected offering is not the configured next class'), {
          code: 'PROMOTION_OFFERING_INVALID',
        });
      }
      if (targetOffering.sectionsEnabled && !input.sectionOfferingId) {
        throw Object.assign(new Error('Select a target section for this class'), {
          code: 'SECTION_REQUIRED',
        });
      }
      if (!targetOffering.sectionsEnabled && input.sectionOfferingId) {
        throw Object.assign(new Error('This class does not use sections'), {
          code: 'SECTIONS_DISABLED',
        });
      }

      if (input.sectionOfferingId) {
        const [section] = await transaction
          .select({ id: sectionOfferings.id })
          .from(sectionOfferings)
          .where(
            and(
              eq(sectionOfferings.institutionId, input.institutionId),
              eq(sectionOfferings.id, input.sectionOfferingId),
              eq(sectionOfferings.classOfferingId, targetOffering.id),
              eq(sectionOfferings.schoolClassId, targetOffering.schoolClassId),
              eq(sectionOfferings.academicSessionId, nextSession.id),
            ),
          )
          .limit(1);
        if (!section) {
          throw Object.assign(
            new Error('Selected section does not belong to the target class offering'),
            {
              code: 'SECTION_OFFERING_NOT_FOUND',
            },
          );
        }
      }

      const [currentPlacement] = await transaction
        .select({ id: studentPlacements.id, startsOn: studentPlacements.startsOn })
        .from(studentPlacements)
        .where(
          and(
            eq(studentPlacements.institutionId, input.institutionId),
            eq(studentPlacements.studentEnrollmentId, current.enrollmentId),
            eq(studentPlacements.studentId, input.studentId),
            isNull(studentPlacements.endsOn),
          ),
        )
        .for('update')
        .limit(1);
      if (!currentPlacement || current.sessionEndsOn < currentPlacement.startsOn) {
        throw Object.assign(new Error('Current placement cannot be closed for promotion'), {
          code: 'CURRENT_PLACEMENT_INVALID',
        });
      }

      const [existing] = await transaction
        .select({ id: studentEnrollments.id })
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.institutionId, input.institutionId),
            eq(studentEnrollments.studentId, input.studentId),
            eq(studentEnrollments.academicSessionId, nextSession.id),
          ),
        )
        .limit(1);
      if (existing) {
        throw Object.assign(new Error('Student already has an enrolment in the target session'), {
          code: 'STUDENT_ALREADY_ENROLLED_IN_SESSION',
        });
      }

      await transaction
        .update(studentEnrollments)
        .set({ status: 'completed', endsOn: current.sessionEndsOn })
        .where(eq(studentEnrollments.id, current.enrollmentId));
      await transaction
        .update(studentPlacements)
        .set({ endsOn: current.sessionEndsOn })
        .where(eq(studentPlacements.id, currentPlacement.id));
      const cancelledTransfers = await transaction
        .update(sectionTransferRequests)
        .set({
          status: 'cancelled',
          decisionByUserId: input.actorUserId,
          decisionReason: 'Student promoted to the next academic session',
          decidedAt: new Date(),
        })
        .where(
          and(
            eq(sectionTransferRequests.institutionId, input.institutionId),
            eq(sectionTransferRequests.studentId, input.studentId),
            eq(sectionTransferRequests.status, 'pending'),
          ),
        )
        .returning({ id: sectionTransferRequests.id });

      const [enrollment] = await transaction
        .insert(studentEnrollments)
        .values({
          institutionId: input.institutionId,
          studentId: input.studentId,
          classOfferingId: targetOffering.id,
          schoolClassId: targetOffering.schoolClassId,
          academicSessionId: nextSession.id,
          startsOn: nextSession.startsOn,
          createdByUserId: input.actorUserId,
        })
        .returning({ id: studentEnrollments.id });
      const [placement] = await transaction
        .insert(studentPlacements)
        .values({
          institutionId: input.institutionId,
          studentEnrollmentId: enrollment.id,
          studentId: input.studentId,
          classOfferingId: targetOffering.id,
          schoolClassId: targetOffering.schoolClassId,
          academicSessionId: nextSession.id,
          sectionOfferingId: input.sectionOfferingId,
          sectionsEnabled: targetOffering.sectionsEnabled,
          startsOn: nextSession.startsOn,
          approvedByUserId: input.actorUserId,
        })
        .returning({ id: studentPlacements.id });

      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'student.promote',
        resourceType: 'student',
        resourceId: input.studentId,
        metadata: {
          previousEnrollmentId: current.enrollmentId,
          previousPlacementId: currentPlacement.id,
          enrollmentId: enrollment.id,
          placementId: placement.id,
          academicSessionId: nextSession.id,
          schoolClassId: targetOffering.schoolClassId,
          sectionOfferingId: input.sectionOfferingId ?? null,
          startsOn: nextSession.startsOn,
          cancelledTransferRequestIds: cancelledTransfers.map((transfer) => transfer.id),
        },
      });

      return {
        studentId: input.studentId,
        enrollmentId: enrollment.id,
        placementId: placement.id,
        academicSessionId: nextSession.id,
        schoolClassId: targetOffering.schoolClassId,
        sectionOfferingId: input.sectionOfferingId ?? null,
        startsOn: nextSession.startsOn,
      };
    });
  },

  async listStudents(input) {
    const { institutionId, q, academicSessionId, classOfferingId, status, page, pageSize } = input;
    const studentFilters = [eq(students.institutionId, institutionId)];
    const enrollmentFilters = [eq(studentEnrollments.institutionId, institutionId)];
    if (status) studentFilters.push(eq(students.status, status));
    if (q)
      studentFilters.push(
        or(ilike(students.fullName, `%${q}%`), ilike(students.admissionNumber, `%${q}%`))!,
      );
    if (academicSessionId)
      enrollmentFilters.push(eq(studentEnrollments.academicSessionId, academicSessionId));
    if (classOfferingId)
      enrollmentFilters.push(eq(studentEnrollments.classOfferingId, classOfferingId));

    // Rank enrolments before joining so a student appears exactly once in the directory.
    // Prefer a current active enrolment, then the most recent historical enrolment.
    const rankedEnrollments = db
      .select({
        id: studentEnrollments.id,
        studentId: studentEnrollments.studentId,
        academicSessionId: studentEnrollments.academicSessionId,
        classOfferingId: studentEnrollments.classOfferingId,
        schoolClassId: studentEnrollments.schoolClassId,
        status: studentEnrollments.status,
        rowNumber: sql<number>`row_number() over (
          partition by ${studentEnrollments.studentId}
          order by
            case when ${studentEnrollments.status} = 'active' and ${studentEnrollments.endsOn} is null then 0 else 1 end,
            ${studentEnrollments.startsOn} desc,
            ${studentEnrollments.createdAt} desc,
            ${studentEnrollments.id} asc
        )`.as('row_number'),
      })
      .from(studentEnrollments)
      .where(and(...enrollmentFilters))
      .as('ranked_student_enrollments');

    const directoryFilters = [...studentFilters];
    if (academicSessionId || classOfferingId)
      directoryFilters.push(sql`${rankedEnrollments.id} IS NOT NULL`);

    const baseQuery = db
      .select({
        id: students.id,
        admissionNumber: students.admissionNumber,
        fullName: students.fullName,
        dateOfBirth: students.dateOfBirth,
        admissionDate: students.admissionDate,
        status: students.status,
        enrollmentId: rankedEnrollments.id,
        academicSessionId: rankedEnrollments.academicSessionId,
        classOfferingId: rankedEnrollments.classOfferingId,
        schoolClassId: rankedEnrollments.schoolClassId,
        className: schoolClasses.name,
        enrollmentStatus: rankedEnrollments.status,
        sectionOfferingId: studentPlacements.sectionOfferingId,
        sectionLabel: sectionOfferings.label,
      })
      .from(students)
      .leftJoin(
        rankedEnrollments,
        and(eq(rankedEnrollments.studentId, students.id), eq(rankedEnrollments.rowNumber, 1)),
      )
      .leftJoin(
        schoolClasses,
        and(
          eq(schoolClasses.institutionId, students.institutionId),
          eq(schoolClasses.id, rankedEnrollments.schoolClassId),
        ),
      )
      .leftJoin(
        studentPlacements,
        and(
          eq(studentPlacements.institutionId, students.institutionId),
          eq(studentPlacements.studentEnrollmentId, rankedEnrollments.id),
          sql`${studentPlacements.endsOn} IS NULL`,
        ),
      )
      .leftJoin(
        sectionOfferings,
        and(
          eq(sectionOfferings.institutionId, students.institutionId),
          eq(sectionOfferings.id, studentPlacements.sectionOfferingId),
        ),
      )
      .where(and(...directoryFilters));

    const rows = await baseQuery
      .orderBy(asc(students.fullName), asc(students.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(students)
      .leftJoin(
        rankedEnrollments,
        and(eq(rankedEnrollments.studentId, students.id), eq(rankedEnrollments.rowNumber, 1)),
      )
      .where(and(...directoryFilters));

    return { rows, total: count };
  },

  async canTeacherAccessStudent(institutionId, actorUserId, studentId, onDate) {
    const [assignment] = await db
      .select({ id: teacherAssignments.id })
      .from(studentPlacements)
      .innerJoin(
        teacherAssignments,
        and(
          eq(teacherAssignments.institutionId, studentPlacements.institutionId),
          eq(teacherAssignments.classOfferingId, studentPlacements.classOfferingId),
          sql`${teacherAssignments.sectionOfferingId} IS NOT DISTINCT FROM ${studentPlacements.sectionOfferingId}`,
        ),
      )
      .innerJoin(
        staff,
        and(
          eq(staff.institutionId, teacherAssignments.institutionId),
          eq(staff.id, teacherAssignments.staffId),
        ),
      )
      .where(
        and(
          eq(studentPlacements.institutionId, institutionId),
          eq(studentPlacements.studentId, studentId),
          lte(studentPlacements.startsOn, onDate),
          or(isNull(studentPlacements.endsOn), gte(studentPlacements.endsOn, onDate)),
          eq(staff.userId, actorUserId),
          eq(staff.employmentStatus, 'active'),
          lte(teacherAssignments.startsOn, onDate),
          or(isNull(teacherAssignments.endsOn), gte(teacherAssignments.endsOn, onDate)),
        ),
      )
      .limit(1);
    return Boolean(assignment);
  },

  async getStudentDetail(institutionId, studentId, includeGuardians) {
    const [student] = await db
      .select({
        id: students.id,
        admissionNumber: students.admissionNumber,
        fullName: students.fullName,
        dateOfBirth: students.dateOfBirth,
        admissionDate: students.admissionDate,
        status: students.status,
        createdAt: students.createdAt,
        updatedAt: students.updatedAt,
      })
      .from(students)
      .where(and(eq(students.institutionId, institutionId), eq(students.id, studentId)))
      .limit(1);
    if (!student) return undefined;

    const enrollments = await db
      .select({
        id: studentEnrollments.id,
        academicSessionId: studentEnrollments.academicSessionId,
        academicSessionName: academicSessions.name,
        classOfferingId: studentEnrollments.classOfferingId,
        className: schoolClasses.name,
        status: studentEnrollments.status,
        startsOn: studentEnrollments.startsOn,
        endsOn: studentEnrollments.endsOn,
        placementId: studentPlacements.id,
        sectionOfferingId: studentPlacements.sectionOfferingId,
        sectionLabel: sectionOfferings.label,
        placementStartsOn: studentPlacements.startsOn,
        placementEndsOn: studentPlacements.endsOn,
      })
      .from(studentEnrollments)
      .innerJoin(
        academicSessions,
        and(
          eq(academicSessions.institutionId, studentEnrollments.institutionId),
          eq(academicSessions.id, studentEnrollments.academicSessionId),
        ),
      )
      .innerJoin(
        schoolClasses,
        and(
          eq(schoolClasses.institutionId, studentEnrollments.institutionId),
          eq(schoolClasses.id, studentEnrollments.schoolClassId),
        ),
      )
      .leftJoin(
        studentPlacements,
        and(
          eq(studentPlacements.institutionId, studentEnrollments.institutionId),
          eq(studentPlacements.studentEnrollmentId, studentEnrollments.id),
        ),
      )
      .leftJoin(
        sectionOfferings,
        and(
          eq(sectionOfferings.institutionId, studentPlacements.institutionId),
          eq(sectionOfferings.id, studentPlacements.sectionOfferingId),
        ),
      )
      .where(
        and(
          eq(studentEnrollments.institutionId, institutionId),
          eq(studentEnrollments.studentId, student.id),
        ),
      )
      .orderBy(desc(studentEnrollments.startsOn), desc(studentPlacements.startsOn));

    const guardians = includeGuardians
      ? await db
          .select({
            relationshipId: guardianRelationships.id,
            relationship: guardianRelationships.relationship,
            isPrimary: guardianRelationships.isPrimary,
            verifiedAt: guardianRelationships.verifiedAt,
            verificationMethod: guardianRelationships.verificationMethod,
            verifiedByUserId: guardianRelationships.verifiedByUserId,
            id: guardianContacts.id,
            fullName: guardianContacts.fullName,
            phone: guardianContacts.phone,
            email: guardianContacts.email,
          })
          .from(guardianRelationships)
          .innerJoin(
            guardianContacts,
            and(
              eq(guardianContacts.institutionId, guardianRelationships.institutionId),
              eq(guardianContacts.id, guardianRelationships.guardianContactId),
            ),
          )
          .where(
            and(
              eq(guardianRelationships.institutionId, institutionId),
              eq(guardianRelationships.studentId, student.id),
            ),
          )
          .orderBy(desc(guardianRelationships.isPrimary), asc(guardianContacts.fullName))
      : [];

    return {
      ...student,
      enrollments,
      guardians: guardians.map((guardian) => ({
        ...guardian,
        verificationMethod: guardian.verificationMethod as GuardianVerificationMethod | null,
      })),
    };
  },

  async listStudentGuardians(institutionId, studentId) {
    const [student] = await db
      .select({ id: students.id })
      .from(students)
      .where(and(eq(students.institutionId, institutionId), eq(students.id, studentId)))
      .limit(1);
    if (!student) return undefined;

    return db
      .select({
        relationshipId: guardianRelationships.id,
        relationship: guardianRelationships.relationship,
        isPrimary: guardianRelationships.isPrimary,
        verifiedAt: guardianRelationships.verifiedAt,
        verificationMethod: guardianRelationships.verificationMethod,
        verifiedByUserId: guardianRelationships.verifiedByUserId,
        id: guardianContacts.id,
        fullName: guardianContacts.fullName,
        phone: guardianContacts.phone,
        email: guardianContacts.email,
      })
      .from(guardianRelationships)
      .innerJoin(
        guardianContacts,
        and(
          eq(guardianContacts.institutionId, guardianRelationships.institutionId),
          eq(guardianContacts.id, guardianRelationships.guardianContactId),
        ),
      )
      .where(
        and(
          eq(guardianRelationships.institutionId, institutionId),
          eq(guardianRelationships.studentId, student.id),
        ),
      )
      .orderBy(desc(guardianRelationships.isPrimary), asc(guardianContacts.fullName))
      .then((rows) =>
        rows.map((guardian) => ({
          ...guardian,
          verificationMethod: guardian.verificationMethod as GuardianVerificationMethod | null,
        })),
      );
  },
  async verifyGuardianRelationship(input) {
    return db.transaction(async (transaction) => {
      const [relationship] = await transaction
        .select({
          id: guardianRelationships.id,
          verifiedAt: guardianRelationships.verifiedAt,
          verifiedByUserId: guardianRelationships.verifiedByUserId,
          verificationMethod: guardianRelationships.verificationMethod,
        })
        .from(guardianRelationships)
        .where(
          and(
            eq(guardianRelationships.institutionId, input.institutionId),
            eq(guardianRelationships.studentId, input.studentId),
            eq(guardianRelationships.id, input.relationshipId),
          ),
        )
        .for('update')
        .limit(1);

      if (!relationship) return undefined;
      if (relationship.verifiedAt) {
        return {
          relationshipId: relationship.id,
          verifiedAt: relationship.verifiedAt,
          verifiedByUserId: relationship.verifiedByUserId,
          verificationMethod: relationship.verificationMethod as
            VerifyGuardianRelationshipInput['verificationMethod'] | null,
          alreadyVerified: true,
        };
      }

      const verifiedAt = new Date();
      const [updated] = await transaction
        .update(guardianRelationships)
        .set({
          verifiedAt,
          verifiedByUserId: input.actorUserId,
          verificationMethod: input.verificationMethod,
        })
        .where(
          and(
            eq(guardianRelationships.institutionId, input.institutionId),
            eq(guardianRelationships.studentId, input.studentId),
            eq(guardianRelationships.id, input.relationshipId),
          ),
        )
        .returning({
          id: guardianRelationships.id,
          verifiedAt: guardianRelationships.verifiedAt,
          verifiedByUserId: guardianRelationships.verifiedByUserId,
          verificationMethod: guardianRelationships.verificationMethod,
        });

      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'guardian.relationship.verified',
        resourceType: 'guardian_relationship',
        resourceId: updated.id,
        metadata: {
          studentId: input.studentId,
          relationshipId: updated.id,
          verificationMethod: input.verificationMethod,
        },
      });

      return {
        relationshipId: updated.id,
        verifiedAt: updated.verifiedAt!,
        verifiedByUserId: updated.verifiedByUserId,
        verificationMethod:
          updated.verificationMethod as VerifyGuardianRelationshipInput['verificationMethod'],
        alreadyVerified: false,
      };
    });
  },

  async attachGuardian(input) {
    return db.transaction(async (transaction) => {
      const [student] = await transaction
        .select({ id: students.id })
        .from(students)
        .where(
          and(eq(students.institutionId, input.institutionId), eq(students.id, input.studentId)),
        )
        .for('update')
        .limit(1);
      if (!student) return undefined;

      if (input.isPrimary) {
        await transaction
          .update(guardianRelationships)
          .set({ isPrimary: false })
          .where(
            and(
              eq(guardianRelationships.institutionId, input.institutionId),
              eq(guardianRelationships.studentId, student.id),
              eq(guardianRelationships.isPrimary, true),
            ),
          );
      }

      const [contact] = await transaction
        .insert(guardianContacts)
        .values({
          institutionId: input.institutionId,
          fullName: input.fullName,
          phone: input.phone,
          email: input.email,
        })
        .returning({
          id: guardianContacts.id,
          fullName: guardianContacts.fullName,
          phone: guardianContacts.phone,
          email: guardianContacts.email,
        });
      const [relationship] = await transaction
        .insert(guardianRelationships)
        .values({
          institutionId: input.institutionId,
          studentId: student.id,
          guardianContactId: contact.id,
          relationship: input.relationship,
          isPrimary: input.isPrimary,
        })
        .returning({
          id: guardianRelationships.id,
          relationship: guardianRelationships.relationship,
          isPrimary: guardianRelationships.isPrimary,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'guardian.attach',
        resourceType: 'student',
        resourceId: student.id,
        metadata: {
          guardianContactId: contact.id,
          relationshipId: relationship.id,
          isPrimary: relationship.isPrimary,
        },
      });
      return { ...contact, ...relationship };
    });
  },

  async updateStudent(input) {
    return db.transaction(async (transaction) => {
      const [existing] = await transaction
        .select({ id: students.id, updatedAt: students.updatedAt })
        .from(students)
        .where(
          and(eq(students.institutionId, input.institutionId), eq(students.id, input.studentId)),
        )
        .for('update')
        .limit(1);
      if (!existing) return undefined;
      if (
        input.expectedUpdatedAt &&
        existing.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime()
      ) {
        throw Object.assign(new Error('Student record changed since it was loaded'), {
          code: 'STUDENT_UPDATE_CONFLICT',
        });
      }

      const changes: Record<string, unknown> = {};
      const changedFields: string[] = [];
      for (const key of ['admissionNumber', 'fullName', 'dateOfBirth'] as const) {
        if (input[key] !== undefined) {
          changes[key] = input[key];
          changedFields.push(key);
        }
      }
      const [student] = await transaction
        .update(students)
        .set({
          ...changes,
          updatedAt: new Date(),
        })
        .where(
          and(eq(students.institutionId, input.institutionId), eq(students.id, input.studentId)),
        )
        .returning({
          id: students.id,
          admissionNumber: students.admissionNumber,
          fullName: students.fullName,
          dateOfBirth: students.dateOfBirth,
          admissionDate: students.admissionDate,
          status: students.status,
          updatedAt: students.updatedAt,
        });
      if (!student) return undefined;
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'student.update',
        resourceType: 'student',
        resourceId: student.id,
        metadata: { changedFields },
      });
      return student;
    });
  },

  async requestSectionTransfer(input) {
    return db.transaction(async (transaction) => {
      const [student] = await transaction
        .select({ id: students.id, fullName: students.fullName, status: students.status })
        .from(students)
        .where(
          and(eq(students.institutionId, input.institutionId), eq(students.id, input.studentId)),
        )
        .for('update')
        .limit(1);
      if (!student) return undefined;
      if (student.status !== 'active') {
        throw Object.assign(new Error('Only active students can request a section transfer'), {
          code: 'STUDENT_NOT_ACTIVE',
        });
      }

      const [placement] = await transaction
        .select({
          id: studentPlacements.id,
          studentEnrollmentId: studentPlacements.studentEnrollmentId,
          classOfferingId: studentPlacements.classOfferingId,
          schoolClassId: studentPlacements.schoolClassId,
          academicSessionId: studentPlacements.academicSessionId,
          sectionOfferingId: studentPlacements.sectionOfferingId,
          sectionsEnabled: studentPlacements.sectionsEnabled,
          startsOn: studentPlacements.startsOn,
          currentSectionLabel: sectionOfferings.label,
          sessionStatus: academicSessions.status,
        })
        .from(studentPlacements)
        .innerJoin(
          sectionOfferings,
          and(
            eq(sectionOfferings.institutionId, studentPlacements.institutionId),
            eq(sectionOfferings.id, studentPlacements.sectionOfferingId),
          ),
        )
        .innerJoin(
          academicSessions,
          and(
            eq(academicSessions.institutionId, studentPlacements.institutionId),
            eq(academicSessions.id, studentPlacements.academicSessionId),
          ),
        )
        .where(
          and(
            eq(studentPlacements.institutionId, input.institutionId),
            eq(studentPlacements.studentId, input.studentId),
            lte(studentPlacements.startsOn, input.requestedOn),
            isNull(studentPlacements.endsOn),
            lte(academicSessions.startsOn, input.requestedOn),
            gte(academicSessions.endsOn, input.requestedOn),
          ),
        )
        .for('update')
        .limit(1);
      if (!placement || !placement.sectionsEnabled || !placement.sectionOfferingId) {
        throw Object.assign(new Error('Student has no current section placement to transfer'), {
          code: 'CURRENT_SECTION_PLACEMENT_NOT_FOUND',
        });
      }
      if (placement.sessionStatus !== 'active') {
        throw Object.assign(
          new Error('Section transfers are available only in an active academic session'),
          {
            code: 'TRANSFER_SESSION_CLOSED',
          },
        );
      }

      const [assignment] = await transaction
        .select({ id: teacherAssignments.id })
        .from(teacherAssignments)
        .innerJoin(
          staff,
          and(
            eq(staff.institutionId, teacherAssignments.institutionId),
            eq(staff.id, teacherAssignments.staffId),
          ),
        )
        .where(
          and(
            eq(teacherAssignments.institutionId, input.institutionId),
            eq(staff.userId, input.actorUserId),
            eq(staff.employmentStatus, 'active'),
            eq(teacherAssignments.classOfferingId, placement.classOfferingId),
            eq(teacherAssignments.sectionOfferingId, placement.sectionOfferingId),
            lte(teacherAssignments.startsOn, input.requestedOn),
            or(
              isNull(teacherAssignments.endsOn),
              gte(teacherAssignments.endsOn, input.requestedOn),
            ),
          ),
        )
        .limit(1);
      if (!assignment) {
        throw Object.assign(new Error('Teacher is not assigned to the student current section'), {
          code: 'TEACHER_NOT_ASSIGNED_TO_STUDENT',
        });
      }

      const [targetSection] = await transaction
        .select({ id: sectionOfferings.id, label: sectionOfferings.label })
        .from(sectionOfferings)
        .where(
          and(
            eq(sectionOfferings.institutionId, input.institutionId),
            eq(sectionOfferings.id, input.requestedSectionOfferingId),
            eq(sectionOfferings.classOfferingId, placement.classOfferingId),
            eq(sectionOfferings.schoolClassId, placement.schoolClassId),
            eq(sectionOfferings.academicSessionId, placement.academicSessionId),
          ),
        )
        .limit(1);
      if (!targetSection) {
        throw Object.assign(new Error('Destination section is not in the current class offering'), {
          code: 'TRANSFER_DESTINATION_INVALID',
        });
      }
      if (targetSection.id === placement.sectionOfferingId) {
        throw Object.assign(new Error('Student is already assigned to the requested section'), {
          code: 'TRANSFER_DESTINATION_UNCHANGED',
        });
      }

      const [pending] = await transaction
        .select({ id: sectionTransferRequests.id })
        .from(sectionTransferRequests)
        .where(
          and(
            eq(sectionTransferRequests.institutionId, input.institutionId),
            eq(sectionTransferRequests.currentPlacementId, placement.id),
            eq(sectionTransferRequests.status, 'pending'),
          ),
        )
        .limit(1);
      if (pending) {
        throw Object.assign(new Error('A transfer request is already pending for this placement'), {
          code: 'TRANSFER_REQUEST_ALREADY_PENDING',
        });
      }

      const [created] = await transaction
        .insert(sectionTransferRequests)
        .values({
          institutionId: input.institutionId,
          studentId: student.id,
          schoolClassId: placement.schoolClassId,
          classOfferingId: placement.classOfferingId,
          academicSessionId: placement.academicSessionId,
          currentPlacementId: placement.id,
          currentSectionOfferingId: placement.sectionOfferingId,
          requestedSectionOfferingId: targetSection.id,
          requestedByUserId: input.actorUserId,
          requestReason: input.requestReason,
        })
        .returning({
          id: sectionTransferRequests.id,
          createdAt: sectionTransferRequests.createdAt,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'student.transfer.requested',
        resourceType: 'student',
        resourceId: student.id,
        metadata: {
          transferRequestId: created.id,
          currentPlacementId: placement.id,
          currentSectionOfferingId: placement.sectionOfferingId,
          requestedSectionOfferingId: targetSection.id,
          requestReason: input.requestReason ?? null,
        },
      });
      return {
        id: created.id,
        studentId: student.id,
        studentName: student.fullName,
        currentPlacementId: placement.id,
        currentSectionOfferingId: placement.sectionOfferingId,
        currentSectionLabel: placement.currentSectionLabel,
        requestedSectionOfferingId: targetSection.id,
        requestedSectionLabel: targetSection.label,
        status: 'pending',
        requestReason: input.requestReason ?? null,
        requestedByUserId: input.actorUserId,
        createdAt: created.createdAt,
        decisionByUserId: null,
        decisionReason: null,
        approvedEffectiveDate: null,
        decidedAt: null,
        resultingPlacementId: null,
      } satisfies SectionTransferRequestResult;
    });
  },

  async listSectionTransferRequests(institutionId, status = 'pending') {
    const rows = await db
      .select({
        id: sectionTransferRequests.id,
        studentId: sectionTransferRequests.studentId,
        studentName: students.fullName,
        currentPlacementId: sectionTransferRequests.currentPlacementId,
        currentSectionOfferingId: sectionTransferRequests.currentSectionOfferingId,
        requestedSectionOfferingId: sectionTransferRequests.requestedSectionOfferingId,
        status: sectionTransferRequests.status,
        requestReason: sectionTransferRequests.requestReason,
        requestedByUserId: sectionTransferRequests.requestedByUserId,
        createdAt: sectionTransferRequests.createdAt,
        decisionByUserId: sectionTransferRequests.decisionByUserId,
        decisionReason: sectionTransferRequests.decisionReason,
        approvedEffectiveDate: sectionTransferRequests.approvedEffectiveDate,
        decidedAt: sectionTransferRequests.decidedAt,
        resultingPlacementId: sectionTransferRequests.resultingPlacementId,
      })
      .from(sectionTransferRequests)
      .innerJoin(
        students,
        and(
          eq(students.institutionId, sectionTransferRequests.institutionId),
          eq(students.id, sectionTransferRequests.studentId),
        ),
      )
      .where(
        and(
          eq(sectionTransferRequests.institutionId, institutionId),
          eq(sectionTransferRequests.status, status),
        ),
      )
      .orderBy(asc(sectionTransferRequests.createdAt), asc(sectionTransferRequests.id));
    if (rows.length === 0) return [];
    const sectionIds = [
      ...new Set(
        rows.flatMap((row) => [row.currentSectionOfferingId, row.requestedSectionOfferingId]),
      ),
    ];
    const sections = await db
      .select({ id: sectionOfferings.id, label: sectionOfferings.label })
      .from(sectionOfferings)
      .where(
        and(
          eq(sectionOfferings.institutionId, institutionId),
          inArray(sectionOfferings.id, sectionIds),
        ),
      );
    const labels = new Map(sections.map((section) => [section.id, section.label]));
    return rows.map((row) => ({
      ...row,
      currentSectionLabel: labels.get(row.currentSectionOfferingId) ?? 'Unavailable section',
      requestedSectionLabel: labels.get(row.requestedSectionOfferingId) ?? 'Unavailable section',
    })) as SectionTransferRequestResult[];
  },

  async decideSectionTransfer(input) {
    const requestId = await db.transaction(async (transaction) => {
      const [candidate] = await transaction
        .select({ studentId: sectionTransferRequests.studentId })
        .from(sectionTransferRequests)
        .where(
          and(
            eq(sectionTransferRequests.institutionId, input.institutionId),
            eq(sectionTransferRequests.id, input.requestId),
          ),
        )
        .limit(1);
      if (!candidate) return undefined;

      // Keep the lifecycle lock order consistent: student first, then request, then placement.
      const [student] = await transaction
        .select({ id: students.id, status: students.status })
        .from(students)
        .where(
          and(
            eq(students.institutionId, input.institutionId),
            eq(students.id, candidate.studentId),
          ),
        )
        .for('update')
        .limit(1);
      if (!student || student.status !== 'active') {
        throw Object.assign(new Error('Student is no longer active'), {
          code: 'STUDENT_NOT_ACTIVE',
        });
      }

      const [transfer] = await transaction
        .select()
        .from(sectionTransferRequests)
        .where(
          and(
            eq(sectionTransferRequests.institutionId, input.institutionId),
            eq(sectionTransferRequests.id, input.requestId),
            eq(sectionTransferRequests.studentId, candidate.studentId),
          ),
        )
        .for('update')
        .limit(1);
      if (!transfer) return undefined;
      if (transfer.status !== 'pending') {
        throw Object.assign(new Error('Transfer request has already been decided'), {
          code: 'TRANSFER_REQUEST_NOT_PENDING',
        });
      }

      if (input.decision === 'rejected') {
        await transaction
          .update(sectionTransferRequests)
          .set({
            status: 'rejected',
            decisionByUserId: input.actorUserId,
            decisionReason: input.decisionReason,
            decidedAt: new Date(),
          })
          .where(eq(sectionTransferRequests.id, transfer.id));
        await transaction.insert(auditEvents).values({
          institutionId: input.institutionId,
          actorUserId: input.actorUserId,
          action: 'student.transfer.rejected',
          resourceType: 'student',
          resourceId: student.id,
          metadata: {
            transferRequestId: transfer.id,
            decisionReason: input.decisionReason ?? null,
          },
        });
        return transfer.id;
      }

      if (!input.effectiveDate) {
        throw Object.assign(new Error('Approval requires an explicit effective date'), {
          code: 'TRANSFER_EFFECTIVE_DATE_REQUIRED',
        });
      }
      if (input.effectiveDate < input.decidedOn) {
        throw Object.assign(new Error('Retroactive transfer dates are not supported'), {
          code: 'TRANSFER_EFFECTIVE_DATE_IN_PAST',
        });
      }

      const [currentPlacement] = await transaction
        .select({
          id: studentPlacements.id,
          studentEnrollmentId: studentPlacements.studentEnrollmentId,
          studentId: studentPlacements.studentId,
          classOfferingId: studentPlacements.classOfferingId,
          schoolClassId: studentPlacements.schoolClassId,
          academicSessionId: studentPlacements.academicSessionId,
          sectionOfferingId: studentPlacements.sectionOfferingId,
          sectionsEnabled: studentPlacements.sectionsEnabled,
          startsOn: studentPlacements.startsOn,
          sessionStartsOn: academicSessions.startsOn,
          sessionEndsOn: academicSessions.endsOn,
          sessionStatus: academicSessions.status,
        })
        .from(studentPlacements)
        .innerJoin(
          academicSessions,
          and(
            eq(academicSessions.institutionId, studentPlacements.institutionId),
            eq(academicSessions.id, studentPlacements.academicSessionId),
          ),
        )
        .where(
          and(
            eq(studentPlacements.institutionId, input.institutionId),
            eq(studentPlacements.id, transfer.currentPlacementId),
            eq(studentPlacements.studentId, transfer.studentId),
            isNull(studentPlacements.endsOn),
          ),
        )
        .for('update')
        .limit(1);
      if (
        !currentPlacement ||
        currentPlacement.sectionOfferingId !== transfer.currentSectionOfferingId
      ) {
        throw Object.assign(
          new Error('Student placement changed after this request was submitted'),
          {
            code: 'TRANSFER_REQUEST_STALE',
          },
        );
      }
      if (
        currentPlacement.sessionStatus !== 'active' ||
        input.effectiveDate <= currentPlacement.startsOn ||
        input.effectiveDate > currentPlacement.sessionEndsOn
      ) {
        throw Object.assign(new Error('Effective date is outside the valid transfer window'), {
          code: 'TRANSFER_EFFECTIVE_DATE_INVALID',
        });
      }

      const [targetSection] = await transaction
        .select({ id: sectionOfferings.id })
        .from(sectionOfferings)
        .where(
          and(
            eq(sectionOfferings.institutionId, input.institutionId),
            eq(sectionOfferings.id, transfer.requestedSectionOfferingId),
            eq(sectionOfferings.classOfferingId, currentPlacement.classOfferingId),
            eq(sectionOfferings.schoolClassId, currentPlacement.schoolClassId),
            eq(sectionOfferings.academicSessionId, currentPlacement.academicSessionId),
          ),
        )
        .limit(1);
      if (!targetSection) {
        throw Object.assign(new Error('Requested destination section is no longer available'), {
          code: 'TRANSFER_DESTINATION_INVALID',
        });
      }

      const [conflictingAttendance] = await transaction
        .select({ id: attendanceRecords.id })
        .from(attendanceRecords)
        .innerJoin(
          attendanceSessions,
          and(
            eq(attendanceSessions.institutionId, attendanceRecords.institutionId),
            eq(attendanceSessions.id, attendanceRecords.attendanceSessionId),
          ),
        )
        .where(
          and(
            eq(attendanceRecords.institutionId, input.institutionId),
            eq(attendanceRecords.studentPlacementId, currentPlacement.id),
            gte(attendanceSessions.attendanceDate, input.effectiveDate),
          ),
        )
        .limit(1);
      if (conflictingAttendance) {
        throw Object.assign(
          new Error('Existing attendance is recorded on or after the transfer effective date'),
          {
            code: 'TRANSFER_ATTENDANCE_CONFLICT',
          },
        );
      }

      const previousDay = new Date(`${input.effectiveDate}T00:00:00.000Z`);
      previousDay.setUTCDate(previousDay.getUTCDate() - 1);
      const oldPlacementEnd = previousDay.toISOString().slice(0, 10);
      await transaction
        .update(studentPlacements)
        .set({ endsOn: oldPlacementEnd })
        .where(eq(studentPlacements.id, currentPlacement.id));
      const [newPlacement] = await transaction
        .insert(studentPlacements)
        .values({
          institutionId: input.institutionId,
          studentEnrollmentId: currentPlacement.studentEnrollmentId,
          studentId: transfer.studentId,
          classOfferingId: currentPlacement.classOfferingId,
          schoolClassId: currentPlacement.schoolClassId,
          academicSessionId: currentPlacement.academicSessionId,
          sectionOfferingId: targetSection.id,
          sectionsEnabled: true,
          startsOn: input.effectiveDate,
          approvedByUserId: input.actorUserId,
        })
        .returning({ id: studentPlacements.id });
      await transaction
        .update(sectionTransferRequests)
        .set({
          status: 'approved',
          decisionByUserId: input.actorUserId,
          decisionReason: input.decisionReason,
          approvedEffectiveDate: input.effectiveDate,
          decidedAt: new Date(),
          resultingPlacementId: newPlacement.id,
        })
        .where(eq(sectionTransferRequests.id, transfer.id));
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'student.transfer.approved',
        resourceType: 'student',
        resourceId: transfer.studentId,
        metadata: {
          transferRequestId: transfer.id,
          previousPlacementId: currentPlacement.id,
          resultingPlacementId: newPlacement.id,
          previousSectionOfferingId: currentPlacement.sectionOfferingId,
          requestedSectionOfferingId: targetSection.id,
          effectiveDate: input.effectiveDate,
          previousPlacementEndsOn: oldPlacementEnd,
          decisionReason: input.decisionReason ?? null,
        },
      });
      return transfer.id;
    });
    if (!requestId) return undefined;
    const status = input.decision === 'approved' ? 'approved' : 'rejected';
    const rows = await this.listSectionTransferRequests(input.institutionId, status);
    return rows.find((row) => row.id === requestId);
  },

  async archiveStudent(input) {
    if (input.reason === 'other' && !input.otherReason?.trim()) {
      throw Object.assign(new Error('An explanation is required for the other withdrawal reason'), {
        code: 'WITHDRAWAL_REASON_REQUIRED',
      });
    }
    if (input.reason !== 'other' && input.otherReason !== undefined) {
      throw Object.assign(
        new Error('Other withdrawal explanation is only valid for the other reason'),
        {
          code: 'WITHDRAWAL_REASON_INVALID',
        },
      );
    }
    return db.transaction(async (transaction) => {
      const [student] = await transaction
        .select({ id: students.id, fullName: students.fullName, status: students.status })
        .from(students)
        .where(
          and(eq(students.institutionId, input.institutionId), eq(students.id, input.studentId)),
        )
        .for('update')
        .limit(1);
      if (!student) return undefined;
      if (student.status !== 'active')
        throw Object.assign(new Error('Student is already inactive'), {
          code: 'STUDENT_NOT_ACTIVE',
        });

      const activeEnrollments = await transaction
        .select({ id: studentEnrollments.id, startsOn: studentEnrollments.startsOn })
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.institutionId, input.institutionId),
            eq(studentEnrollments.studentId, student.id),
            eq(studentEnrollments.status, 'active'),
            sql`${studentEnrollments.endsOn} IS NULL`,
          ),
        )
        .for('update');
      const currentPlacements = await transaction
        .select({ id: studentPlacements.id, startsOn: studentPlacements.startsOn })
        .from(studentPlacements)
        .where(
          and(
            eq(studentPlacements.institutionId, input.institutionId),
            eq(studentPlacements.studentId, student.id),
            sql`${studentPlacements.endsOn} IS NULL`,
          ),
        )
        .for('update');
      if (
        activeEnrollments.some((enrollment) => input.effectiveDate < enrollment.startsOn) ||
        currentPlacements.some((placement) => input.effectiveDate < placement.startsOn)
      ) {
        throw Object.assign(new Error('Archive date precedes active enrollment or placement'), {
          code: 'ARCHIVE_DATE_BEFORE_ENROLLMENT',
        });
      }

      if (currentPlacements.length > 0) {
        const [attendanceAfterWithdrawal] = await transaction
          .select({ id: attendanceRecords.id })
          .from(attendanceRecords)
          .innerJoin(
            attendanceSessions,
            and(
              eq(attendanceSessions.institutionId, attendanceRecords.institutionId),
              eq(attendanceSessions.id, attendanceRecords.attendanceSessionId),
            ),
          )
          .where(
            and(
              eq(attendanceRecords.institutionId, input.institutionId),
              inArray(
                attendanceRecords.studentPlacementId,
                currentPlacements.map((placement) => placement.id),
              ),
              gt(attendanceSessions.attendanceDate, input.effectiveDate),
            ),
          )
          .limit(1);
        if (attendanceAfterWithdrawal) {
          throw Object.assign(
            new Error('Attendance is already recorded after the withdrawal effective date'),
            {
              code: 'WITHDRAWAL_AFTER_RECORDED_ATTENDANCE',
            },
          );
        }
      }

      await transaction
        .update(studentEnrollments)
        .set({ status: 'withdrawn', endsOn: input.effectiveDate })
        .where(
          and(
            eq(studentEnrollments.institutionId, input.institutionId),
            eq(studentEnrollments.studentId, student.id),
            eq(studentEnrollments.status, 'active'),
            sql`${studentEnrollments.endsOn} IS NULL`,
          ),
        );
      await transaction
        .update(studentPlacements)
        .set({ endsOn: input.effectiveDate })
        .where(
          and(
            eq(studentPlacements.institutionId, input.institutionId),
            eq(studentPlacements.studentId, student.id),
            sql`${studentPlacements.endsOn} IS NULL`,
          ),
        );

      const cancelledTransfers = await transaction
        .update(sectionTransferRequests)
        .set({
          status: 'cancelled',
          decisionByUserId: input.actorUserId,
          decisionReason: 'Student withdrawn',
          decidedAt: new Date(),
        })
        .where(
          and(
            eq(sectionTransferRequests.institutionId, input.institutionId),
            eq(sectionTransferRequests.studentId, student.id),
            eq(sectionTransferRequests.status, 'pending'),
          ),
        )
        .returning({ id: sectionTransferRequests.id });

      const [updated] = await transaction
        .update(students)
        .set({ status: 'withdrawn', updatedAt: new Date() })
        .where(and(eq(students.institutionId, input.institutionId), eq(students.id, student.id)))
        .returning({ id: students.id, fullName: students.fullName, status: students.status });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'student.withdraw',
        resourceType: 'student',
        resourceId: student.id,
        metadata: {
          status: updated.status,
          effectiveDate: input.effectiveDate,
          reason: input.reason,
          otherReason: input.otherReason ?? null,
          closedEnrollmentCount: activeEnrollments.length,
          cancelledTransferRequestIds: cancelledTransfers.map((transfer) => transfer.id),
        },
      });
      return updated;
    });
  },

  async listStaffInvitations(institutionId, now) {
    const rows = await db
      .select({
        id: institutionInvitations.id,
        invitedEmail: institutionInvitations.invitedEmail,
        intendedRole: institutionInvitations.intendedRole,
        createdAt: institutionInvitations.createdAt,
        expiresAt: institutionInvitations.expiresAt,
        acceptedAt: institutionInvitations.acceptedAt,
        revokedAt: institutionInvitations.revokedAt,
      })
      .from(institutionInvitations)
      .where(
        and(
          eq(institutionInvitations.institutionId, institutionId),
          ne(institutionInvitations.intendedRole, 'school_owner'),
        ),
      )
      .orderBy(desc(institutionInvitations.createdAt));
    return rows.map((row) => ({
      ...row,
      status: row.acceptedAt
        ? ('accepted' as const)
        : row.revokedAt
          ? ('revoked' as const)
          : row.expiresAt <= now
            ? ('expired' as const)
            : ('pending' as const),
    }));
  },

  async revokeStaffInvitation(input) {
    return db.transaction(async (tx) => {
      const [invitation] = await tx
        .select({
          id: institutionInvitations.id,
          acceptedAt: institutionInvitations.acceptedAt,
          revokedAt: institutionInvitations.revokedAt,
          expiresAt: institutionInvitations.expiresAt,
        })
        .from(institutionInvitations)
        .where(
          and(
            eq(institutionInvitations.id, input.invitationId),
            eq(institutionInvitations.institutionId, input.institutionId),
          ),
        )
        .for('update')
        .limit(1);
      if (!invitation) return 'not_found' as const;
      if (invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= input.now)
        return 'not_pending' as const;
      await tx
        .update(institutionInvitations)
        .set({ revokedAt: input.now })
        .where(eq(institutionInvitations.id, invitation.id));
      await tx.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'people.staff.invitation_revoked',
        resourceType: 'institution_invitation',
        resourceId: invitation.id,
        metadata: {},
      });
      return 'revoked' as const;
    });
  },

  async reissueStaffInvitation(input) {
    return db.transaction(async (tx) => {
      const [invitation] = await tx
        .select({
          id: institutionInvitations.id,
          invitedEmail: institutionInvitations.invitedEmail,
          intendedRole: institutionInvitations.intendedRole,
          acceptedAt: institutionInvitations.acceptedAt,
          revokedAt: institutionInvitations.revokedAt,
          expiresAt: institutionInvitations.expiresAt,
        })
        .from(institutionInvitations)
        .where(
          and(
            eq(institutionInvitations.id, input.invitationId),
            eq(institutionInvitations.institutionId, input.institutionId),
          ),
        )
        .for('update')
        .limit(1);
      if (!invitation) return { ok: false as const, reason: 'not_found' as const };
      if (invitation.acceptedAt) return { ok: false as const, reason: 'accepted' as const };
      if (!invitation.revokedAt && invitation.expiresAt > input.now)
        return { ok: false as const, reason: 'pending' as const };

      const [activePending] = await tx
        .select({ id: institutionInvitations.id })
        .from(institutionInvitations)
        .where(
          and(
            eq(institutionInvitations.institutionId, input.institutionId),
            eq(institutionInvitations.invitedEmail, invitation.invitedEmail),
            eq(institutionInvitations.intendedRole, invitation.intendedRole),
            isNull(institutionInvitations.acceptedAt),
            isNull(institutionInvitations.revokedAt),
            gt(institutionInvitations.expiresAt, input.now),
          ),
        )
        .limit(1);
      if (activePending) return { ok: false as const, reason: 'pending' as const };

      const replaced = await tx
        .update(institutionInvitations)
        .set({ revokedAt: input.now })
        .where(
          and(
            eq(institutionInvitations.institutionId, input.institutionId),
            eq(institutionInvitations.invitedEmail, invitation.invitedEmail),
            eq(institutionInvitations.intendedRole, invitation.intendedRole),
            isNull(institutionInvitations.acceptedAt),
            isNull(institutionInvitations.revokedAt),
          ),
        )
        .returning({ id: institutionInvitations.id });
      for (const previous of replaced) {
        await tx.insert(auditEvents).values({
          institutionId: input.institutionId,
          actorUserId: input.actorUserId,
          action: 'people.staff.invitation_replaced',
          resourceType: 'institution_invitation',
          resourceId: previous.id,
          metadata: { replacementInvitationId: input.newInvitationId },
        });
      }

      const expiresAt = new Date(input.now.getTime() + 24 * 60 * 60 * 1000);
      const [created] = await tx
        .insert(institutionInvitations)
        .values({
          id: input.newInvitationId,
          institutionId: input.institutionId,
          invitedEmail: invitation.invitedEmail,
          intendedRole: invitation.intendedRole,
          tokenHash: input.tokenHash,
          expiresAt,
          createdByUserId: input.actorUserId,
          createdAt: input.now,
        })
        .returning({ id: institutionInvitations.id });

      await tx.insert(emailDeliveryOutbox).values({
        invitationId: created.id,
        recipientEmail: invitation.invitedEmail,
        encryptedPayload: input.encryptedOutbox.ciphertext,
        keyVersion: input.encryptedOutbox.keyVersion,
        iv: input.encryptedOutbox.iv,
        authTag: input.encryptedOutbox.authTag,
        providerIdempotencyKey: input.providerIdempotencyKey,
        status: 'pending',
        nextAttemptAt: input.now,
        createdAt: input.now,
        updatedAt: input.now,
      });
      await tx.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'people.staff.invitation_reissued',
        resourceType: 'institution_invitation',
        resourceId: created.id,
        metadata: { replacesInvitationId: invitation.id, intendedRole: invitation.intendedRole },
      });
      return { ok: true as const, invitationId: created.id };
    });
  },

  async inviteStaffMember(input) {
    return db.transaction(async (tx) => {
      const normalizedEmail = input.invitedEmail.trim().toLowerCase();
      const replaced = await tx
        .update(institutionInvitations)
        .set({ revokedAt: input.now })
        .where(
          and(
            eq(institutionInvitations.institutionId, input.institutionId),
            eq(institutionInvitations.invitedEmail, normalizedEmail),
            eq(institutionInvitations.intendedRole, input.intendedRole),
            isNull(institutionInvitations.acceptedAt),
            isNull(institutionInvitations.revokedAt),
          ),
        )
        .returning({ id: institutionInvitations.id });
      for (const previous of replaced) {
        await tx.insert(auditEvents).values({
          institutionId: input.institutionId,
          actorUserId: input.actorUserId,
          action: 'people.staff.invitation_replaced',
          resourceType: 'institution_invitation',
          resourceId: previous.id,
          metadata: { replacementInvitationId: input.invitationId },
        });
      }

      const expiresAt = new Date(input.now.getTime() + 24 * 60 * 60 * 1000);
      const [created] = await tx
        .insert(institutionInvitations)
        .values({
          id: input.invitationId,
          institutionId: input.institutionId,
          invitedEmail: normalizedEmail,
          intendedRole: input.intendedRole,
          tokenHash: input.tokenHash,
          expiresAt,
          createdByUserId: input.actorUserId,
          createdAt: input.now,
        })
        .returning({ id: institutionInvitations.id });

      await tx.insert(emailDeliveryOutbox).values({
        invitationId: created.id,
        recipientEmail: normalizedEmail,
        encryptedPayload: input.encryptedOutbox.ciphertext,
        keyVersion: input.encryptedOutbox.keyVersion,
        iv: input.encryptedOutbox.iv,
        authTag: input.encryptedOutbox.authTag,
        providerIdempotencyKey: input.providerIdempotencyKey,
        status: 'pending',
        nextAttemptAt: input.now,
        createdAt: input.now,
        updatedAt: input.now,
      });

      await tx.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'people.staff.invited',
        resourceType: 'institution_invitation',
        resourceId: created.id,
        metadata: { intendedRole: input.intendedRole },
      });

      return { invitationId: created.id };
    });
  },
};
