import { and, asc, count, eq, exists, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import {
  academicSessions,
  attendanceCorrections,
  attendanceRecords,
  attendanceSessions,
  auditEvents,
  classOfferings,
  institutionSettings,
  schoolClasses,
  sectionOfferings,
  staff,
  studentPlacements,
  students,
  teacherAssignments,
} from '../../db/schema.js';
import type { AttendanceRepository } from './types.js';

const defaultTransitions = [
  ['present', 'absent'],
  ['present', 'leave'],
  ['present', 'excused'],
  ['absent', 'present'],
  ['absent', 'leave'],
  ['absent', 'excused'],
  ['leave', 'present'],
  ['leave', 'absent'],
  ['leave', 'excused'],
  ['excused', 'present'],
  ['excused', 'absent'],
  ['excused', 'leave'],
];

async function assertTeacherAssignment(
  query: typeof db,
  institutionId: string,
  userId: string,
  classOfferingId: string,
  sectionOfferingId: string | null,
  attendanceDate: string,
) {
  const assignment = await query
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
        eq(teacherAssignments.institutionId, institutionId),
        eq(teacherAssignments.classOfferingId, classOfferingId),
        eq(staff.userId, userId),
        eq(staff.employmentStatus, 'active'),
        lte(teacherAssignments.startsOn, attendanceDate),
        or(isNull(teacherAssignments.endsOn), gte(teacherAssignments.endsOn, attendanceDate)),
        sectionOfferingId
          ? eq(teacherAssignments.sectionOfferingId, sectionOfferingId)
          : isNull(teacherAssignments.sectionOfferingId),
      ),
    )
    .limit(1);
  return assignment.length > 0;
}

export const attendanceRepository: AttendanceRepository = {
  async listActiveAcademicSessions(institutionId) {
    return db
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
          eq(academicSessions.status, 'active'),
        ),
      )
      .orderBy(asc(academicSessions.startsOn));
  },

  async listAvailableClasses(input) {
    const rows = await db
      .select({
        id: schoolClasses.id,
        name: schoolClasses.name,
        offeringId: classOfferings.id,
        sectionsEnabled: classOfferings.sectionsEnabled,
        academicSessionId: classOfferings.academicSessionId,
      })
      .from(classOfferings)
      .innerJoin(
        schoolClasses,
        and(
          eq(schoolClasses.institutionId, classOfferings.institutionId),
          eq(schoolClasses.id, classOfferings.schoolClassId),
        ),
      )
      .where(
        and(
          eq(classOfferings.institutionId, input.institutionId),
          eq(classOfferings.academicSessionId, input.academicSessionId),
        ),
      )
      .orderBy(asc(schoolClasses.sortOrder), asc(schoolClasses.name));

    if (!input.assignedClassOnly) {
      return rows;
    }

    const assignments = await db
      .select({ classOfferingId: teacherAssignments.classOfferingId })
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
          eq(classOfferings.academicSessionId, input.academicSessionId),
        ),
      )
      .where(
        and(
          eq(teacherAssignments.institutionId, input.institutionId),
          eq(staff.userId, input.userId),
          eq(staff.employmentStatus, 'active'),
          lte(teacherAssignments.startsOn, input.date),
          or(isNull(teacherAssignments.endsOn), gte(teacherAssignments.endsOn, input.date)),
        ),
      );
    const allowed = new Set(assignments.map((assignment) => assignment.classOfferingId));
    return rows.filter((row) => allowed.has(row.offeringId));
  },

  async listAvailableSections(input) {
    const rows = await db
      .select({
        id: sectionOfferings.id,
        label: sectionOfferings.label,
        classId: schoolClasses.id,
        className: schoolClasses.name,
        academicSessionId: sectionOfferings.academicSessionId,
        classOfferingId: sectionOfferings.classOfferingId,
      })
      .from(sectionOfferings)
      .innerJoin(
        schoolClasses,
        and(
          eq(schoolClasses.institutionId, sectionOfferings.institutionId),
          eq(schoolClasses.id, sectionOfferings.schoolClassId),
        ),
      )
      .where(
        and(
          eq(sectionOfferings.institutionId, input.institutionId),
          eq(sectionOfferings.academicSessionId, input.academicSessionId),
        ),
      )
      .orderBy(asc(schoolClasses.sortOrder), asc(sectionOfferings.label));

    if (!input.assignedClassOnly) {
      return rows;
    }

    const assignments = await db
      .select({ sectionOfferingId: teacherAssignments.sectionOfferingId })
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
          eq(classOfferings.academicSessionId, input.academicSessionId),
        ),
      )
      .where(
        and(
          eq(teacherAssignments.institutionId, input.institutionId),
          eq(staff.userId, input.userId),
          eq(staff.employmentStatus, 'active'),
          lte(teacherAssignments.startsOn, input.date),
          or(isNull(teacherAssignments.endsOn), gte(teacherAssignments.endsOn, input.date)),
          sql`${teacherAssignments.sectionOfferingId} IS NOT NULL`,
        ),
      );
    const allowed = new Set(assignments.map((assignment) => assignment.sectionOfferingId));
    return rows.filter((row) => allowed.has(row.id));
  },

  async listSessions(input) {
    let rows = await db
      .select({
        id: attendanceSessions.id,
        classOfferingId: attendanceSessions.classOfferingId,
        schoolClassId: attendanceSessions.schoolClassId,
        className: sql<string>`(SELECT name FROM school_classes c WHERE c.institution_id = ${attendanceSessions.institutionId} AND c.id = ${attendanceSessions.schoolClassId})`,
        academicSessionId: attendanceSessions.academicSessionId,
        attendanceDate: attendanceSessions.attendanceDate,
        sectionOfferingId: attendanceSessions.sectionOfferingId,
        sectionLabel: sectionOfferings.label,
        status: attendanceSessions.status,
      })
      .from(attendanceSessions)
      .leftJoin(
        sectionOfferings,
        and(
          eq(sectionOfferings.institutionId, attendanceSessions.institutionId),
          eq(sectionOfferings.id, attendanceSessions.sectionOfferingId),
        ),
      )
      .where(
        and(
          eq(attendanceSessions.institutionId, input.institutionId),
          eq(attendanceSessions.attendanceDate, input.date),
        ),
      )
      .orderBy(asc(attendanceSessions.schoolClassId), asc(sectionOfferings.label));

    if (input.assignedClassOnly) {
      const allowed = await Promise.all(
        rows.map((row) =>
          assertTeacherAssignment(
            db,
            input.institutionId,
            input.userId,
            row.classOfferingId,
            row.sectionOfferingId,
            row.attendanceDate,
          ),
        ),
      );
      rows = rows.filter((_, index) => allowed[index]);
    }

    if (input.limitedSummary) {
      return Promise.all(
        rows.map(async (row) => {
          const [summary] = await db
            .select({
              total: count(),
              present: sql<number>`count(*) FILTER (WHERE ${attendanceRecords.status} = 'present')::int`,
              absent: sql<number>`count(*) FILTER (WHERE ${attendanceRecords.status} = 'absent')::int`,
            })
            .from(attendanceRecords)
            .where(
              and(
                eq(attendanceRecords.institutionId, input.institutionId),
                eq(attendanceRecords.attendanceSessionId, row.id),
              ),
            );
          return { ...row, summary };
        }),
      );
    }

    return Promise.all(
      rows.map(async (row) => {
        const [summary] = await db
          .select({
            total: count(),
            present: sql<number>`count(*) FILTER (WHERE ${attendanceRecords.status} = 'present')::int`,
            absent: sql<number>`count(*) FILTER (WHERE ${attendanceRecords.status} = 'absent')::int`,
            leave: sql<number>`count(*) FILTER (WHERE ${attendanceRecords.status} = 'leave')::int`,
            excused: sql<number>`count(*) FILTER (WHERE ${attendanceRecords.status} = 'excused')::int`,
            halfDay: sql<number>`count(*) FILTER (WHERE ${attendanceRecords.status} = 'half_day')::int`,
          })
          .from(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.institutionId, input.institutionId),
              eq(attendanceRecords.attendanceSessionId, row.id),
            ),
          );
        return { ...row, summary };
      }),
    );
  },

  async createSession(input) {
    return db.transaction(async (transaction) => {
      const [offering] = await transaction
        .select({
          id: classOfferings.id,
          schoolClassId: classOfferings.schoolClassId,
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
        throw Object.assign(new Error('Class offering not found'), {
          code: 'CLASS_OFFERING_NOT_FOUND',
        });
      if (
        offering.sessionStatus !== 'active' ||
        input.attendanceDate < offering.sessionStartsOn ||
        input.attendanceDate > offering.sessionEndsOn
      )
        throw Object.assign(new Error('Date outside active session'), {
          code: 'ATTENDANCE_DATE_OUTSIDE_SESSION',
        });
      if (offering.sectionsEnabled && !input.sectionOfferingId)
        throw Object.assign(new Error('Section required'), {
          code: 'ATTENDANCE_SECTION_REQUIRED',
        });
      if (!offering.sectionsEnabled && input.sectionOfferingId)
        throw Object.assign(new Error('Sections disabled'), {
          code: 'ATTENDANCE_SECTIONS_DISABLED',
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
              eq(sectionOfferings.academicSessionId, input.academicSessionId),
            ),
          )
          .limit(1);
        if (!section)
          throw Object.assign(new Error('Section not found'), {
            code: 'ATTENDANCE_SECTION_NOT_FOUND',
          });
      }
      if (input.assignedClassOnly) {
        const allowed = await assertTeacherAssignment(
          transaction as unknown as typeof db,
          input.institutionId,
          input.actorUserId,
          offering.id,
          input.sectionOfferingId ?? null,
          input.attendanceDate,
        );
        if (!allowed)
          throw Object.assign(new Error('Teacher assignment missing'), {
            code: 'ATTENDANCE_SCOPE_DENIED',
          });
      }
      const [session] = await transaction
        .insert(attendanceSessions)
        .values({
          institutionId: input.institutionId,
          classOfferingId: offering.id,
          academicSessionId: input.academicSessionId,
          schoolClassId: offering.schoolClassId,
          sectionOfferingId: input.sectionOfferingId ?? null,
          sectionsEnabled: offering.sectionsEnabled,
          attendanceDate: input.attendanceDate,
        })
        .returning({
          id: attendanceSessions.id,
          classOfferingId: attendanceSessions.classOfferingId,
          academicSessionId: attendanceSessions.academicSessionId,
          schoolClassId: attendanceSessions.schoolClassId,
          sectionOfferingId: attendanceSessions.sectionOfferingId,
          attendanceDate: attendanceSessions.attendanceDate,
          status: attendanceSessions.status,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'attendance.session.create',
        resourceType: 'attendance_session',
        resourceId: session.id,
        metadata: {
          attendanceDate: session.attendanceDate,
          classOfferingId: session.classOfferingId,
          sectionOfferingId: session.sectionOfferingId,
        },
      });
      return session;
    });
  },

  async getSessionDetail(input) {
    const [session] = await db
      .select()
      .from(attendanceSessions)
      .where(
        and(
          eq(attendanceSessions.institutionId, input.institutionId),
          eq(attendanceSessions.id, input.sessionId),
        ),
      )
      .limit(1);
    if (!session) {
      return undefined;
    }
    if (input.assignedClassOnly) {
      const allowed = await assertTeacherAssignment(
        db,
        input.institutionId,
        input.userId,
        session.classOfferingId,
        session.sectionOfferingId,
        session.attendanceDate,
      );
      if (!allowed) {
        throw Object.assign(new Error('Teacher assignment missing'), {
          code: 'ATTENDANCE_SCOPE_DENIED',
        });
      }
    }
    const placements = await db
      .select({
        id: studentPlacements.id,
        studentId: studentPlacements.studentId,
        fullName: students.fullName,
        admissionNumber: students.admissionNumber,
        sectionOfferingId: studentPlacements.sectionOfferingId,
      })
      .from(studentPlacements)
      .innerJoin(
        students,
        and(
          eq(students.institutionId, studentPlacements.institutionId),
          eq(students.id, studentPlacements.studentId),
        ),
      )
      .where(
        and(
          eq(studentPlacements.institutionId, input.institutionId),
          eq(studentPlacements.classOfferingId, session.classOfferingId),
          eq(studentPlacements.academicSessionId, session.academicSessionId),
          session.sectionOfferingId
            ? eq(studentPlacements.sectionOfferingId, session.sectionOfferingId)
            : isNull(studentPlacements.sectionOfferingId),
          lte(studentPlacements.startsOn, session.attendanceDate),
          or(
            isNull(studentPlacements.endsOn),
            gte(studentPlacements.endsOn, session.attendanceDate),
          ),
        ),
      )
      .orderBy(asc(students.fullName));
    const records = placements.length
      ? await db
          .select({
            id: attendanceRecords.id,
            studentPlacementId: attendanceRecords.studentPlacementId,
            status: attendanceRecords.status,
            isLate: attendanceRecords.isLate,
            markedByUserId: attendanceRecords.markedByUserId,
          })
          .from(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.institutionId, input.institutionId),
              eq(attendanceRecords.attendanceSessionId, session.id),
              inArray(
                attendanceRecords.studentPlacementId,
                placements.map((placement) => placement.id),
              ),
            ),
          )
      : [];
    const recordMap = new Map(records.map((record) => [record.studentPlacementId, record]));
    return {
      session,
      roster: placements.map((placement) => ({
        ...placement,
        attendance: recordMap.get(placement.id) ?? null,
      })),
      summary: {
        rosterCount: placements.length,
        markedCount: records.length,
        unmarkedCount: placements.length - records.length,
      },
    };
  },

  async markRecords(input) {
    return db.transaction(async (transaction) => {
      const [session] = await transaction
        .select()
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.institutionId, input.institutionId),
            eq(attendanceSessions.id, input.sessionId),
          ),
        )
        .for('update')
        .limit(1);
      if (!session)
        throw Object.assign(new Error('Session not found'), {
          code: 'ATTENDANCE_SESSION_NOT_FOUND',
        });
      if (session.status !== 'draft')
        throw Object.assign(new Error('Session locked'), { code: 'ATTENDANCE_SESSION_LOCKED' });
      if (input.assignedClassOnly) {
        const allowed = await assertTeacherAssignment(
          transaction as unknown as typeof db,
          input.institutionId,
          input.actorUserId,
          session.classOfferingId,
          session.sectionOfferingId,
          session.attendanceDate,
        );
        if (!allowed)
          throw Object.assign(new Error('Teacher assignment missing'), {
            code: 'ATTENDANCE_SCOPE_DENIED',
          });
      }
      const placements = await transaction
        .select({
          id: studentPlacements.id,
          studentId: studentPlacements.studentId,
          classOfferingId: studentPlacements.classOfferingId,
          academicSessionId: studentPlacements.academicSessionId,
          sectionOfferingId: studentPlacements.sectionOfferingId,
        })
        .from(studentPlacements)
        .innerJoin(
          students,
          and(
            eq(students.institutionId, studentPlacements.institutionId),
            eq(students.id, studentPlacements.studentId),
          ),
        )
        .where(
          and(
            eq(studentPlacements.institutionId, input.institutionId),
            eq(studentPlacements.classOfferingId, session.classOfferingId),
            eq(studentPlacements.academicSessionId, session.academicSessionId),
            session.sectionOfferingId
              ? eq(studentPlacements.sectionOfferingId, session.sectionOfferingId)
              : isNull(studentPlacements.sectionOfferingId),
            lte(studentPlacements.startsOn, session.attendanceDate),
            or(
              isNull(studentPlacements.endsOn),
              gte(studentPlacements.endsOn, session.attendanceDate),
            ),
          ),
        );
      const placementMap = new Map(placements.map((placement) => [placement.id, placement]));
      for (const entry of input.records) {
        const placement = placementMap.get(entry.studentPlacementId);
        if (!placement)
          throw Object.assign(new Error('Placement outside session'), {
            code: 'ATTENDANCE_PLACEMENT_NOT_IN_SESSION',
          });
        if (entry.isLate && entry.status !== 'present')
          throw Object.assign(new Error('Late requires present'), {
            code: 'ATTENDANCE_LATE_REQUIRES_PRESENT',
          });
        await transaction
          .insert(attendanceRecords)
          .values({
            institutionId: input.institutionId,
            attendanceSessionId: session.id,
            studentPlacementId: placement.id,
            studentId: placement.studentId,
            classOfferingId: session.classOfferingId,
            academicSessionId: session.academicSessionId,
            sectionOfferingId: session.sectionOfferingId,
            status: entry.status,
            isLate: entry.isLate,
            markedByUserId: input.actorUserId,
          })
          .onConflictDoUpdate({
            target: [
              attendanceRecords.institutionId,
              attendanceRecords.attendanceSessionId,
              attendanceRecords.studentId,
            ],
            set: { status: entry.status, isLate: entry.isLate, markedByUserId: input.actorUserId },
          });
      }
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'attendance.records.mark',
        resourceType: 'attendance_session',
        resourceId: session.id,
        metadata: {
          markedCount: input.records.length,
          statuses: input.records.reduce<Record<string, number>>((result, entry) => {
            result[entry.status] = (result[entry.status] ?? 0) + 1;
            return result;
          }, {}),
        },
      });
      return { sessionId: session.id, markedCount: input.records.length };
    });
  },

  async submitSession(input) {
    return db.transaction(async (transaction) => {
      const [session] = await transaction
        .select()
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.institutionId, input.institutionId),
            eq(attendanceSessions.id, input.sessionId),
          ),
        )
        .for('update')
        .limit(1);
      if (!session)
        throw Object.assign(new Error('Session not found'), {
          code: 'ATTENDANCE_SESSION_NOT_FOUND',
        });
      if (input.assignedClassOnly) {
        const allowed = await assertTeacherAssignment(
          transaction as unknown as typeof db,
          input.institutionId,
          input.actorUserId,
          session.classOfferingId,
          session.sectionOfferingId,
          session.attendanceDate,
        );
        if (!allowed)
          throw Object.assign(new Error('Teacher assignment missing'), {
            code: 'ATTENDANCE_SCOPE_DENIED',
          });
      }
      if (session.status === 'submitted') {
        return {
          id: session.id,
          status: session.status,
          submittedAt: session.submittedAt,
          idempotentReplay: true,
        };
      }
      if (!['draft', 'reopened'].includes(session.status))
        throw Object.assign(new Error('Session locked'), { code: 'ATTENDANCE_SESSION_LOCKED' });
      const placements = await transaction
        .select({ id: studentPlacements.id })
        .from(studentPlacements)
        .innerJoin(
          students,
          and(
            eq(students.institutionId, studentPlacements.institutionId),
            eq(students.id, studentPlacements.studentId),
          ),
        )
        .where(
          and(
            eq(studentPlacements.institutionId, input.institutionId),
            eq(studentPlacements.classOfferingId, session.classOfferingId),
            eq(studentPlacements.academicSessionId, session.academicSessionId),
            session.sectionOfferingId
              ? eq(studentPlacements.sectionOfferingId, session.sectionOfferingId)
              : isNull(studentPlacements.sectionOfferingId),
            lte(studentPlacements.startsOn, session.attendanceDate),
            or(
              isNull(studentPlacements.endsOn),
              gte(studentPlacements.endsOn, session.attendanceDate),
            ),
          ),
        );
      const records = placements.length
        ? await transaction
            .select({ studentPlacementId: attendanceRecords.studentPlacementId })
            .from(attendanceRecords)
            .where(
              and(
                eq(attendanceRecords.institutionId, input.institutionId),
                eq(attendanceRecords.attendanceSessionId, session.id),
                inArray(
                  attendanceRecords.studentPlacementId,
                  placements.map((placement) => placement.id),
                ),
              ),
            )
        : [];
      const unmarkedCount = Math.max(0, placements.length - records.length);
      const [updated] = await transaction
        .update(attendanceSessions)
        .set({ status: 'submitted', submittedAt: new Date(), submittedByUserId: input.actorUserId })
        .where(eq(attendanceSessions.id, session.id))
        .returning({
          id: attendanceSessions.id,
          status: attendanceSessions.status,
          submittedAt: attendanceSessions.submittedAt,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'attendance.session.submit',
        resourceType: 'attendance_session',
        resourceId: session.id,
        metadata: { rosterCount: placements.length, unmarkedCount },
      });
      if (unmarkedCount > 0) {
        await transaction.insert(auditEvents).values({
          institutionId: input.institutionId,
          actorUserId: input.actorUserId,
          action: 'attendance.session.unmarked_alert',
          resourceType: 'attendance_session',
          resourceId: session.id,
          metadata: {
            unmarkedCount,
            notifyRoles: ['principal', 'teacher'],
            attendanceDate: session.attendanceDate,
          },
        });
      }
      return { ...updated, unmarkedCount, idempotentReplay: false };
    });
  },

  async reopenSession(input) {
    return db.transaction(async (transaction) => {
      const [session] = await transaction
        .select({ id: attendanceSessions.id, status: attendanceSessions.status })
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.institutionId, input.institutionId),
            eq(attendanceSessions.id, input.sessionId),
          ),
        )
        .for('update')
        .limit(1);
      if (!session)
        throw Object.assign(new Error('Session not found'), {
          code: 'ATTENDANCE_SESSION_NOT_FOUND',
        });
      if (session.status !== 'submitted')
        throw Object.assign(new Error('Session not submitted'), {
          code: 'ATTENDANCE_SESSION_NOT_SUBMITTED',
        });
      const [updated] = await transaction
        .update(attendanceSessions)
        .set({
          status: 'reopened',
          reopenedAt: new Date(),
          reopenedByUserId: input.actorUserId,
          reopenReason: input.reason,
        })
        .where(eq(attendanceSessions.id, session.id))
        .returning({
          id: attendanceSessions.id,
          status: attendanceSessions.status,
          reopenedAt: attendanceSessions.reopenedAt,
          reopenReason: attendanceSessions.reopenReason,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'attendance.session.reopen',
        resourceType: 'attendance_session',
        resourceId: session.id,
        metadata: { reason: input.reason },
      });
      return updated;
    });
  },

  async cancelSession(input) {
    return db.transaction(async (transaction) => {
      const [session] = await transaction
        .select({ id: attendanceSessions.id, status: attendanceSessions.status })
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.institutionId, input.institutionId),
            eq(attendanceSessions.id, input.sessionId),
          ),
        )
        .for('update')
        .limit(1);
      if (!session) {
        throw Object.assign(new Error('Session not found'), {
          code: 'ATTENDANCE_SESSION_NOT_FOUND',
        });
      }
      if (session.status !== 'draft' && session.status !== 'reopened') {
        throw Object.assign(new Error('Only draft or reopened sessions can be cancelled'), {
          code: 'ATTENDANCE_SESSION_NOT_CANCELLABLE',
        });
      }
      const [updated] = await transaction
        .update(attendanceSessions)
        .set({
          status: 'cancelled',
          reopenReason: input.reason,
        })
        .where(eq(attendanceSessions.id, session.id))
        .returning({
          id: attendanceSessions.id,
          status: attendanceSessions.status,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'attendance.session.cancelled',
        resourceType: 'attendance_session',
        resourceId: session.id,
        metadata: { reason: input.reason },
      });
      return updated;
    });
  },

  async correctRecord(input) {
    return db.transaction(async (transaction) => {
      const [record] = await transaction
        .select({
          id: attendanceRecords.id,
          status: attendanceRecords.status,
          isLate: attendanceRecords.isLate,
          attendanceSessionId: attendanceRecords.attendanceSessionId,
          classOfferingId: attendanceRecords.classOfferingId,
          sectionOfferingId: attendanceRecords.sectionOfferingId,
          attendanceDate: attendanceSessions.attendanceDate,
        })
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
            eq(attendanceRecords.id, input.recordId),
          ),
        )
        .for('update')
        .limit(1);
      if (!record)
        throw Object.assign(new Error('Record not found'), {
          code: 'ATTENDANCE_RECORD_NOT_FOUND',
        });
      if (input.assignedClassOnly) {
        const allowed = await assertTeacherAssignment(
          transaction as unknown as typeof db,
          input.institutionId,
          input.actorUserId,
          record.classOfferingId,
          record.sectionOfferingId,
          record.attendanceDate,
        );
        if (!allowed)
          throw Object.assign(new Error('Teacher assignment missing'), {
            code: 'ATTENDANCE_SCOPE_DENIED',
          });
      }
      const [session] = await transaction
        .select({ status: attendanceSessions.status })
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.institutionId, input.institutionId),
            eq(attendanceSessions.id, record.attendanceSessionId),
          ),
        )
        .for('update')
        .limit(1);
      if (session.status !== 'reopened')
        throw Object.assign(new Error('Session must be reopened'), {
          code: 'ATTENDANCE_SESSION_NOT_REOPENED',
        });
      if (record.status === input.newStatus)
        throw Object.assign(new Error('No status change'), {
          code: 'ATTENDANCE_CORRECTION_NO_CHANGE',
        });
      const [settings] = await transaction
        .select({ attendancePolicy: institutionSettings.attendancePolicy })
        .from(institutionSettings)
        .where(eq(institutionSettings.institutionId, input.institutionId))
        .limit(1);
      const configured = settings?.attendancePolicy?.correctionTransitions;
      const allowedTransitions = configured?.length
        ? configured.map((transition) => `${transition.from}>${transition.to}`)
        : defaultTransitions.map(([from, to]) => `${from}>${to}`);
      if (!allowedTransitions.includes(`${record.status}>${input.newStatus}`))
        throw Object.assign(new Error('Transition not allowed'), {
          code: 'ATTENDANCE_CORRECTION_TRANSITION_NOT_ALLOWED',
        });
      const [created] = await transaction
        .insert(attendanceCorrections)
        .values({
          institutionId: input.institutionId,
          attendanceRecordId: record.id,
          previousStatus: record.status,
          newStatus: input.newStatus,
          reason: input.reason,
          correctedByUserId: input.actorUserId,
        })
        .returning({
          id: attendanceCorrections.id,
          previousStatus: attendanceCorrections.previousStatus,
          newStatus: attendanceCorrections.newStatus,
          reason: attendanceCorrections.reason,
          createdAt: attendanceCorrections.createdAt,
        });
      await transaction
        .update(attendanceRecords)
        .set({
          status: input.newStatus,
          isLate: input.newStatus === 'present' ? record.isLate : false,
        })
        .where(eq(attendanceRecords.id, record.id));
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'attendance.record.correct',
        resourceType: 'attendance_record',
        resourceId: record.id,
        metadata: {
          correctionId: created.id,
          previousStatus: record.status,
          newStatus: input.newStatus,
          reason: input.reason,
        },
      });
      return created;
    });
  },

  async getMonthlyReport({
    institutionId,
    userId,
    academicSessionId,
    monthPrefix,
    assignedClassOnly,
  }) {
    const teacherAssignmentExists = exists(
      db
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
            eq(teacherAssignments.institutionId, institutionId),
            eq(teacherAssignments.classOfferingId, attendanceSessions.classOfferingId),
            eq(teacherAssignments.sectionsEnabled, attendanceSessions.sectionsEnabled),
            eq(staff.userId, userId),
            eq(staff.employmentStatus, 'active'),
            lte(teacherAssignments.startsOn, attendanceSessions.attendanceDate),
            or(
              isNull(teacherAssignments.endsOn),
              gte(teacherAssignments.endsOn, attendanceSessions.attendanceDate),
            ),
            or(
              and(
                eq(attendanceSessions.sectionsEnabled, true),
                eq(teacherAssignments.sectionOfferingId, attendanceSessions.sectionOfferingId),
              ),
              and(
                eq(attendanceSessions.sectionsEnabled, false),
                isNull(teacherAssignments.sectionOfferingId),
              ),
            ),
          ),
        ),
    );

    const rows = await db
      .select({
        status: attendanceRecords.status,
        count: sql<number>`COUNT(*)::int`,
      })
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
          eq(attendanceRecords.institutionId, institutionId),
          eq(attendanceRecords.academicSessionId, academicSessionId),
          ne(attendanceSessions.status, 'cancelled'),
          sql`${attendanceSessions.attendanceDate}::text LIKE ${`${monthPrefix}%`}`,
          assignedClassOnly ? teacherAssignmentExists : undefined,
        ),
      )
      .groupBy(attendanceRecords.status);
    return rows;
  },
};
