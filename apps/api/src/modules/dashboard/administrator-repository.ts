import { and, count, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import {
  academicSessions,
  attendanceRecords,
  attendanceSessions,
  auditEvents,
  classOfferings,
  feePlans,
  schoolClasses,
  sectionOfferings,
  staff,
  studentEnrollments,
  studentPlacements,
  students,
  users,
} from '../../db/schema.js';
import type { AdministratorDashboardRepository } from './administrator-types.js';

function safeInteger(value: unknown): number {
  const result = Number(value ?? 0);
  if (!Number.isSafeInteger(result))
    throw new Error('Dashboard aggregate exceeded safe integer range.');
  return result;
}

const ACTIVITY_ACTIONS = [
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
  'attendance.session.submit',
  'attendance.session.reopen',
  'attendance.session.cancelled',
  'fees.charge.created',
  'fees.payment.recorded',
  'academic_session.created',
  'academic_session.updated',
  'class.created',
  'class.updated',
] as const;

export const administratorDashboardRepository: AdministratorDashboardRepository = {
  async getSummary({ institutionId, today, permissions }) {
    const can = (permission: string) => permissions.includes(permission);
    const canReadSession = can('academic_session.read');
    const [session] = canReadSession
      ? await db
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
          .limit(1)
      : [];

    const [studentRow] =
      can('student.read') && session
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

    const [staffRow] = can('staff.read')
      ? await db
          .select({ total: count() })
          .from(staff)
          .where(and(eq(staff.institutionId, institutionId), eq(staff.employmentStatus, 'active')))
      : [{ total: 0 }];

    const [classRow] =
      can('class_section.read') && session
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

    const [sectionRow] =
      can('class_section.read') && session
        ? await db
            .select({ total: count() })
            .from(sectionOfferings)
            .where(
              and(
                eq(sectionOfferings.institutionId, institutionId),
                eq(sectionOfferings.academicSessionId, session.id),
              ),
            )
        : [{ total: 0 }];

    let attendance: Awaited<ReturnType<typeof loadAttendance>> | null = null;
    if (can('attendance.read.limited') && session) {
      attendance = await loadAttendance(institutionId, session.id, today);
    }

    const [feePlanRow] = can('fee_plan.read')
      ? await db
          .select({ total: count() })
          .from(feePlans)
          .where(and(eq(feePlans.institutionId, institutionId), eq(feePlans.isActive, true)))
      : [{ total: 0 }];

    const recentActivity = can('audit.read')
      ? await db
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
              inArray(auditEvents.action, [...ACTIVITY_ACTIONS]),
            ),
          )
          .orderBy(desc(auditEvents.createdAt))
          .limit(6)
      : null;

    return {
      generatedAt: new Date().toISOString(),
      academicSession: session ?? null,
      students: can('student.read') ? { total: safeInteger(studentRow?.total) } : null,
      staff: can('staff.read') ? { active: safeInteger(staffRow?.total) } : null,
      academics: can('class_section.read')
        ? {
            classes: safeInteger(classRow?.total),
            sections: session ? safeInteger(sectionRow?.total) : null,
          }
        : null,
      attendance,
      fees: can('fee_plan.read')
        ? {
            activePlans: safeInteger(feePlanRow?.total),
            access: can('fee_ledger.read') ? 'limited_ledger' : 'plan_only',
          }
        : null,
      recentActivity,
    };
  },
};

async function loadAttendance(institutionId: string, sessionId: string, today: string) {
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
        eq(studentPlacements.academicSessionId, sessionId),
        eq(students.status, 'active'),
        lte(studentPlacements.startsOn, today),
        or(isNull(studentPlacements.endsOn), gte(studentPlacements.endsOn, today)),
      ),
    );
  const [records] = await db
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
        eq(attendanceRecords.academicSessionId, sessionId),
        eq(attendanceSessions.attendanceDate, today),
        ne(attendanceSessions.status, 'cancelled'),
        eq(students.status, 'active'),
        lte(studentPlacements.startsOn, today),
        or(isNull(studentPlacements.endsOn), gte(studentPlacements.endsOn, today)),
      ),
    );
  const [registers] = await db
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
        eq(attendanceSessions.academicSessionId, sessionId),
        eq(attendanceSessions.attendanceDate, today),
        ne(attendanceSessions.status, 'cancelled'),
      ),
    );
  const roster = safeInteger(rosterRow?.total);
  return {
    roster,
    present: safeInteger(records?.present),
    absent: safeInteger(records?.absent),
    leave: safeInteger(records?.leave),
    excused: safeInteger(records?.excused),
    unmarked: Math.max(0, roster - safeInteger(records?.total)),
    registers: {
      total: safeInteger(registers?.total),
      submitted: safeInteger(registers?.submitted),
      draft: safeInteger(registers?.draft),
      reopened: safeInteger(registers?.reopened),
    },
  };
}
