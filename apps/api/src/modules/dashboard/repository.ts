import { and, count, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import {
  academicSessions,
  attendanceRecords,
  attendanceSessions,
  auditEvents,
  classOfferings,
  feePayments,
  feeRecords,
  staff,
  schoolClasses,
  studentEnrollments,
  studentPlacements,
  students,
  users,
} from '../../db/schema.js';
import type { SchoolOwnerDashboardRepository, SchoolOwnerDashboardSummary } from './types.js';

function safeInteger(value: unknown): number {
  const result = Number(value ?? 0);
  if (!Number.isSafeInteger(result))
    throw new Error('Dashboard aggregate exceeded safe integer range.');
  return result;
}

const OWNER_ACTIVITY_ACTIONS = [
  'student.admit',
  'student.update',
  'student.promote',
  'student.withdraw',
  'student.transfer.approved',
  'staff.create',
  'staff.update',
  'staff.archive',
  'people.staff.invited',
  'people.staff.invitation_revoked',
  'fees.charge.created',
  'fees.payment.recorded',
  'attendance.session.submit',
  'attendance.session.reopen',
  'attendance.session.cancelled',
] as const;

export const schoolOwnerDashboardRepository: SchoolOwnerDashboardRepository = {
  async getSummary({ institutionId, today }) {
    const [session] = await db
      .select({
        id: academicSessions.id,
        name: academicSessions.name,
        startsOn: academicSessions.startsOn,
        endsOn: academicSessions.endsOn,
      })
      .from(academicSessions)
      .where(
        and(
          eq(academicSessions.institutionId, institutionId),
          eq(academicSessions.status, 'active'),
        ),
      )
      .orderBy(desc(academicSessions.startsOn))
      .limit(1);

    const [studentRow] = session
      ? await db
          .select({ total: count() })
          .from(students)
          .innerJoin(
            studentEnrollments,
            and(
              eq(studentEnrollments.institutionId, students.institutionId),
              eq(studentEnrollments.studentId, students.id),
              eq(studentEnrollments.academicSessionId, session.id),
              eq(studentEnrollments.status, 'active'),
            ),
          )
          .where(and(eq(students.institutionId, institutionId), eq(students.status, 'active')))
      : [{ total: 0 }];

    const [staffRow] = await db
      .select({ total: count() })
      .from(staff)
      .where(and(eq(staff.institutionId, institutionId), eq(staff.employmentStatus, 'active')));

    const [classRow] = session
      ? await db
          .select({ total: count() })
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
              eq(classOfferings.institutionId, institutionId),
              eq(classOfferings.academicSessionId, session.id),
              eq(schoolClasses.isActive, true),
            ),
          )
      : [{ total: 0 }];

    let fees: SchoolOwnerDashboardSummary['fees'] = null;
    if (session) {
      const [chargedRow] = await db
        .select({ total: sql<string>`COALESCE(SUM(${feeRecords.amountPaise}), 0)::bigint` })
        .from(feeRecords)
        .where(
          and(
            eq(feeRecords.institutionId, institutionId),
            eq(feeRecords.academicSessionId, session.id),
          ),
        );
      const [collectedRow] = await db
        .select({ total: sql<string>`COALESCE(SUM(${feePayments.amountPaise}), 0)::bigint` })
        .from(feePayments)
        .innerJoin(
          feeRecords,
          and(
            eq(feeRecords.institutionId, feePayments.institutionId),
            eq(feeRecords.id, feePayments.feeRecordId),
            eq(feeRecords.academicSessionId, session.id),
          ),
        )
        .where(and(eq(feePayments.institutionId, institutionId), eq(feePayments.status, 'posted')));
      const totalChargedPaise = safeInteger(chargedRow?.total);
      const totalCollectedPaise = safeInteger(collectedRow?.total);
      fees = {
        totalChargedPaise,
        totalCollectedPaise,
        outstandingPaise: totalChargedPaise - totalCollectedPaise,
      };
    }

    let attendance: SchoolOwnerDashboardSummary['attendance'] = {
      roster: 0,
      present: 0,
      absent: 0,
      leave: 0,
      excused: 0,
      unmarked: 0,
      registers: { total: 0, submitted: 0, draft: 0, reopened: 0 },
    };
    if (session) {
      const [rosterRow] = await db
        .select({ total: count() })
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
            eq(studentPlacements.institutionId, institutionId),
            eq(studentPlacements.academicSessionId, session.id),
            eq(students.status, 'active'),
            lte(studentPlacements.startsOn, today),
            or(isNull(studentPlacements.endsOn), gte(studentPlacements.endsOn, today)),
          ),
        );

      const [recordRow] = await db
        .select({
          present: sql<number>`COUNT(*) FILTER (WHERE ${attendanceRecords.status} = 'present')::int`,
          absent: sql<number>`COUNT(*) FILTER (WHERE ${attendanceRecords.status} = 'absent')::int`,
          leave: sql<number>`COUNT(*) FILTER (WHERE ${attendanceRecords.status} = 'leave')::int`,
          excused: sql<number>`COUNT(*) FILTER (WHERE ${attendanceRecords.status} = 'excused')::int`,
          total: count(),
        })
        .from(attendanceRecords)
        .innerJoin(
          attendanceSessions,
          and(
            eq(attendanceSessions.institutionId, attendanceRecords.institutionId),
            eq(attendanceSessions.id, attendanceRecords.attendanceSessionId),
          ),
        )
        .innerJoin(
          studentPlacements,
          and(
            eq(studentPlacements.institutionId, attendanceRecords.institutionId),
            eq(studentPlacements.id, attendanceRecords.studentPlacementId),
          ),
        )
        .innerJoin(
          students,
          and(
            eq(students.institutionId, attendanceRecords.institutionId),
            eq(students.id, attendanceRecords.studentId),
          ),
        )
        .where(
          and(
            eq(attendanceRecords.institutionId, institutionId),
            eq(attendanceRecords.academicSessionId, session.id),
            eq(attendanceSessions.attendanceDate, today),
            ne(attendanceSessions.status, 'cancelled'),
            eq(students.status, 'active'),
            lte(studentPlacements.startsOn, today),
            or(isNull(studentPlacements.endsOn), gte(studentPlacements.endsOn, today)),
          ),
        );

      const [registerRow] = await db
        .select({
          total: count(),
          submitted: sql<number>`COUNT(*) FILTER (WHERE ${attendanceSessions.status} = 'submitted')::int`,
          draft: sql<number>`COUNT(*) FILTER (WHERE ${attendanceSessions.status} = 'draft')::int`,
          reopened: sql<number>`COUNT(*) FILTER (WHERE ${attendanceSessions.status} = 'reopened')::int`,
        })
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.institutionId, institutionId),
            eq(attendanceSessions.academicSessionId, session.id),
            eq(attendanceSessions.attendanceDate, today),
            ne(attendanceSessions.status, 'cancelled'),
          ),
        );

      const roster = safeInteger(rosterRow?.total);
      const present = safeInteger(recordRow?.present);
      const absent = safeInteger(recordRow?.absent);
      const leave = safeInteger(recordRow?.leave);
      const excused = safeInteger(recordRow?.excused);
      const marked = safeInteger(recordRow?.total);
      attendance = {
        roster,
        present,
        absent,
        leave,
        excused,
        unmarked: Math.max(0, roster - marked),
        registers: {
          total: safeInteger(registerRow?.total),
          submitted: safeInteger(registerRow?.submitted),
          draft: safeInteger(registerRow?.draft),
          reopened: safeInteger(registerRow?.reopened),
        },
      };
    }

    const recentActivity = await db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        resourceType: auditEvents.resourceType,
        actorName: users.fullName,
        createdAt: auditEvents.createdAt,
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorUserId))
      .where(
        and(
          eq(auditEvents.institutionId, institutionId),
          inArray(auditEvents.action, [...OWNER_ACTIVITY_ACTIONS]),
        ),
      )
      .orderBy(desc(auditEvents.createdAt))
      .limit(8);

    return {
      academicSession: session ?? null,
      students: { total: safeInteger(studentRow?.total) },
      staff: { active: safeInteger(staffRow?.total) },
      academics: { classes: safeInteger(classRow?.total) },
      attendance,
      fees,
      recentActivity,
    };
  },
};
