import { and, asc, count, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../config/db.js';
import { sendError, sendSuccess } from '../../http/responses.js';
import {
  academicSessions,
  attendanceCorrections,
  attendanceRecords,
  attendanceSessions,
  auditEvents,
  classOfferings,
  institutionSettings,
  sectionOfferings,
  schoolClasses,
  staff,
  studentPlacements,
  students,
  teacherAssignments,
} from '../../db/schema.js';
import {
  createRequireInstitution,
  createRequireSession,
  requireAnyPermission,
  type AuthenticatedRequest,
} from '../auth/middleware.js';

const dateSchema = z.iso.date();
const attendanceStatusSchema = z.enum(['present', 'absent', 'leave', 'excused', 'half_day']);
const createSessionSchema = z
  .object({
    classOfferingId: z.string().uuid(),
    academicSessionId: z.string().uuid(),
    sectionOfferingId: z.string().uuid().nullable().optional(),
    attendanceDate: dateSchema,
  })
  .strict();
const markRecordsSchema = z
  .object({
    records: z
      .array(
        z
          .object({
            studentPlacementId: z.string().uuid(),
            status: attendanceStatusSchema,
            isLate: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1)
      .max(300),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.records.map((record) => record.studentPlacementId)).size ===
      value.records.length,
    {
      path: ['records'],
      message: 'Each student placement can only appear once in a marking request.',
    },
  );
const reopenSchema = z.object({ reason: z.string().trim().min(10).max(1000) }).strict();
const correctionSchema = z
  .object({ newStatus: attendanceStatusSchema, reason: z.string().trim().min(10).max(1000) })
  .strict();
const defaultTransitions = [
  ['present', 'absent'],
  ['present', 'leave'],
  ['present', 'excused'],
  ['present', 'half_day'],
  ['absent', 'present'],
  ['absent', 'leave'],
  ['absent', 'excused'],
  ['leave', 'present'],
  ['leave', 'absent'],
  ['leave', 'excused'],
  ['leave', 'half_day'],
  ['excused', 'present'],
  ['excused', 'absent'],
  ['excused', 'leave'],
  ['half_day', 'present'],
  ['half_day', 'absent'],
  ['half_day', 'leave'],
];

function databaseCode(error: unknown): string | undefined {
  const value = error as { code?: string; cause?: { code?: string } };
  return value.code ?? value.cause?.code;
}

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

export function createAttendanceRouter(): Router {
  const router = Router();
  const requireSchool = [createRequireSession(), createRequireInstitution()];

  router.get(
    '/academic-sessions',
    ...requireSchool,
    requireAnyPermission([
      'attendance.read',
      'attendance.read.limited',
      'attendance.read.assigned_class',
      'attendance.mark.school',
      'attendance.mark.assigned_class',
    ]),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const rows = await db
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
              eq(academicSessions.institutionId, auth.institution!.id),
              eq(academicSessions.status, 'active'),
            ),
          )
          .orderBy(asc(academicSessions.startsOn));
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/available-classes',
    ...requireSchool,
    requireAnyPermission(['attendance.mark.school', 'attendance.mark.assigned_class']),
    async (request, response, next) => {
      const sessionId = z.string().uuid().safeParse(request.query.academicSessionId);
      const date = dateSchema.safeParse(request.query.date);
      if (!sessionId.success || !date.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid academic session and attendance date.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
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
              eq(classOfferings.institutionId, auth.institution!.id),
              eq(classOfferings.academicSessionId, sessionId.data),
            ),
          )
          .orderBy(asc(schoolClasses.sortOrder), asc(schoolClasses.name));
        if (!auth.institution!.permissions.includes('attendance.mark.assigned_class')) {
          sendSuccess(response, rows);
          return;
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
              eq(classOfferings.academicSessionId, sessionId.data),
            ),
          )
          .where(
            and(
              eq(teacherAssignments.institutionId, auth.institution!.id),
              eq(staff.userId, auth.user.id),
              eq(staff.employmentStatus, 'active'),
              lte(teacherAssignments.startsOn, date.data),
              or(isNull(teacherAssignments.endsOn), gte(teacherAssignments.endsOn, date.data)),
            ),
          );
        const allowed = new Set(assignments.map((assignment) => assignment.classOfferingId));
        sendSuccess(
          response,
          rows.filter((row) => allowed.has(row.offeringId)),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/available-sections',
    ...requireSchool,
    requireAnyPermission(['attendance.mark.school', 'attendance.mark.assigned_class']),
    async (request, response, next) => {
      const sessionId = z.string().uuid().safeParse(request.query.academicSessionId);
      const date = dateSchema.safeParse(request.query.date);
      if (!sessionId.success || !date.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid academic session and attendance date.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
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
              eq(sectionOfferings.institutionId, auth.institution!.id),
              eq(sectionOfferings.academicSessionId, sessionId.data),
            ),
          )
          .orderBy(asc(schoolClasses.sortOrder), asc(sectionOfferings.label));
        if (!auth.institution!.permissions.includes('attendance.mark.assigned_class')) {
          sendSuccess(response, rows);
          return;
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
              eq(classOfferings.academicSessionId, sessionId.data),
            ),
          )
          .where(
            and(
              eq(teacherAssignments.institutionId, auth.institution!.id),
              eq(staff.userId, auth.user.id),
              eq(staff.employmentStatus, 'active'),
              lte(teacherAssignments.startsOn, date.data),
              or(isNull(teacherAssignments.endsOn), gte(teacherAssignments.endsOn, date.data)),
              sql`${teacherAssignments.sectionOfferingId} IS NOT NULL`,
            ),
          );
        const allowed = new Set(assignments.map((assignment) => assignment.sectionOfferingId));
        sendSuccess(
          response,
          rows.filter((row) => allowed.has(row.id)),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/sessions',
    ...requireSchool,
    requireAnyPermission([
      'attendance.read',
      'attendance.read.limited',
      'attendance.read.assigned_class',
    ]),
    async (request, response, next) => {
      const parsedDate =
        request.query.date === undefined
          ? dateSchema.safeParse(new Date().toISOString().slice(0, 10))
          : dateSchema.safeParse(request.query.date);
      if (!parsedDate.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'date must be a valid calendar date.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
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
              eq(attendanceSessions.institutionId, auth.institution!.id),
              eq(attendanceSessions.attendanceDate, parsedDate.data),
            ),
          )
          .orderBy(asc(attendanceSessions.schoolClassId), asc(sectionOfferings.label));

        if (auth.institution!.permissions.includes('attendance.read.assigned_class')) {
          const allowed = await Promise.all(
            rows.map((row) =>
              assertTeacherAssignment(
                db,
                auth.institution!.id,
                auth.user.id,
                row.classOfferingId,
                row.sectionOfferingId,
                row.attendanceDate,
              ),
            ),
          );
          rows = rows.filter((_, index) => allowed[index]);
        }
        if (
          auth.institution!.permissions.includes('attendance.read.limited') &&
          !auth.institution!.permissions.includes('attendance.read')
        ) {
          const summaries = await Promise.all(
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
                    eq(attendanceRecords.institutionId, auth.institution!.id),
                    eq(attendanceRecords.attendanceSessionId, row.id),
                  ),
                );
              return { ...row, summary };
            }),
          );
          sendSuccess(response, summaries);
          return;
        }
        const summaries = await Promise.all(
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
                  eq(attendanceRecords.institutionId, auth.institution!.id),
                  eq(attendanceRecords.attendanceSessionId, row.id),
                ),
              );
            return { ...row, summary };
          }),
        );
        sendSuccess(response, summaries);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/sessions',
    ...requireSchool,
    requireAnyPermission(['attendance.mark.school', 'attendance.mark.assigned_class']),
    async (request, response, next) => {
      const parsed = createSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid class, academic session, section and attendance date.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await db.transaction(async (transaction) => {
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
                eq(classOfferings.institutionId, auth.institution!.id),
                eq(classOfferings.id, parsed.data.classOfferingId),
                eq(classOfferings.academicSessionId, parsed.data.academicSessionId),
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
            parsed.data.attendanceDate < offering.sessionStartsOn ||
            parsed.data.attendanceDate > offering.sessionEndsOn
          )
            throw Object.assign(new Error('Date outside active session'), {
              code: 'ATTENDANCE_DATE_OUTSIDE_SESSION',
            });
          if (offering.sectionsEnabled && !parsed.data.sectionOfferingId)
            throw Object.assign(new Error('Section required'), {
              code: 'ATTENDANCE_SECTION_REQUIRED',
            });
          if (!offering.sectionsEnabled && parsed.data.sectionOfferingId)
            throw Object.assign(new Error('Sections disabled'), {
              code: 'ATTENDANCE_SECTIONS_DISABLED',
            });
          if (parsed.data.sectionOfferingId) {
            const [section] = await transaction
              .select({ id: sectionOfferings.id })
              .from(sectionOfferings)
              .where(
                and(
                  eq(sectionOfferings.institutionId, auth.institution!.id),
                  eq(sectionOfferings.id, parsed.data.sectionOfferingId),
                  eq(sectionOfferings.classOfferingId, offering.id),
                  eq(sectionOfferings.academicSessionId, parsed.data.academicSessionId),
                ),
              )
              .limit(1);
            if (!section)
              throw Object.assign(new Error('Section not found'), {
                code: 'ATTENDANCE_SECTION_NOT_FOUND',
              });
          }
          if (auth.institution!.permissions.includes('attendance.mark.assigned_class')) {
            const allowed = await assertTeacherAssignment(
              transaction as unknown as typeof db,
              auth.institution!.id,
              auth.user.id,
              offering.id,
              parsed.data.sectionOfferingId ?? null,
              parsed.data.attendanceDate,
            );
            if (!allowed)
              throw Object.assign(new Error('Teacher assignment missing'), {
                code: 'ATTENDANCE_SCOPE_DENIED',
              });
          }
          const [session] = await transaction
            .insert(attendanceSessions)
            .values({
              institutionId: auth.institution!.id,
              classOfferingId: offering.id,
              academicSessionId: parsed.data.academicSessionId,
              schoolClassId: offering.schoolClassId,
              sectionOfferingId: parsed.data.sectionOfferingId ?? null,
              sectionsEnabled: offering.sectionsEnabled,
              attendanceDate: parsed.data.attendanceDate,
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
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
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
        sendSuccess(response, created, 201);
      } catch (error) {
        const code = (error as { code?: string }).code ?? databaseCode(error);
        if (
          code === 'CLASS_OFFERING_NOT_FOUND' ||
          code === 'ATTENDANCE_SECTION_NOT_FOUND' ||
          code === '23503'
        ) {
          sendError(
            response,
            404,
            code,
            'The selected class, session or section was not found in this school.',
          );
          return;
        }
        if (code === 'ATTENDANCE_DATE_OUTSIDE_SESSION') {
          sendError(
            response,
            422,
            code,
            'Attendance date must fall within an active academic session.',
          );
          return;
        }
        if (code === 'ATTENDANCE_SECTION_REQUIRED' || code === 'ATTENDANCE_SECTIONS_DISABLED') {
          sendError(
            response,
            422,
            code,
            code === 'ATTENDANCE_SECTION_REQUIRED'
              ? 'Select a section for this class.'
              : 'This class does not use sections.',
          );
          return;
        }
        if (code === 'ATTENDANCE_SCOPE_DENIED') {
          sendError(
            response,
            403,
            code,
            'You are not assigned to this class or section on the selected date.',
          );
          return;
        }
        if (code === '23505') {
          sendError(
            response,
            409,
            'ATTENDANCE_SESSION_ALREADY_EXISTS',
            'An attendance session already exists for this class, section and date.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/sessions/:sessionId',
    ...requireSchool,
    requireAnyPermission(['attendance.read', 'attendance.read.assigned_class']),
    async (request, response, next) => {
      const sessionId = z.string().uuid().safeParse(request.params.sessionId);
      if (!sessionId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'sessionId must be a valid UUID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const [session] = await db
          .select()
          .from(attendanceSessions)
          .where(
            and(
              eq(attendanceSessions.institutionId, auth.institution!.id),
              eq(attendanceSessions.id, sessionId.data),
            ),
          )
          .limit(1);
        if (!session) {
          sendError(response, 404, 'ATTENDANCE_SESSION_NOT_FOUND', 'Attendance session not found.');
          return;
        }
        if (auth.institution!.permissions.includes('attendance.read.assigned_class')) {
          const allowed = await assertTeacherAssignment(
            db,
            auth.institution!.id,
            auth.user.id,
            session.classOfferingId,
            session.sectionOfferingId,
            session.attendanceDate,
          );
          if (!allowed) {
            sendError(
              response,
              403,
              'ATTENDANCE_SCOPE_DENIED',
              'You are not assigned to this class or section on the selected date.',
            );
            return;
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
              eq(studentPlacements.institutionId, auth.institution!.id),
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
                  eq(attendanceRecords.institutionId, auth.institution!.id),
                  eq(attendanceRecords.attendanceSessionId, session.id),
                  inArray(
                    attendanceRecords.studentPlacementId,
                    placements.map((placement) => placement.id),
                  ),
                ),
              )
          : [];
        const recordMap = new Map(records.map((record) => [record.studentPlacementId, record]));
        sendSuccess(response, {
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
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/sessions/:sessionId/records',
    ...requireSchool,
    requireAnyPermission(['attendance.mark.school', 'attendance.mark.assigned_class']),
    async (request, response, next) => {
      const sessionId = z.string().uuid().safeParse(request.params.sessionId);
      const parsed = markRecordsSchema.safeParse(request.body);
      if (!sessionId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid attendance session and student marking list.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const marked = await db.transaction(async (transaction) => {
          const [session] = await transaction
            .select()
            .from(attendanceSessions)
            .where(
              and(
                eq(attendanceSessions.institutionId, auth.institution!.id),
                eq(attendanceSessions.id, sessionId.data),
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
          if (auth.institution!.permissions.includes('attendance.mark.assigned_class')) {
            const allowed = await assertTeacherAssignment(
              transaction as unknown as typeof db,
              auth.institution!.id,
              auth.user.id,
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
                eq(studentPlacements.institutionId, auth.institution!.id),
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
          for (const entry of parsed.data.records) {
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
                institutionId: auth.institution!.id,
                attendanceSessionId: session.id,
                studentPlacementId: placement.id,
                studentId: placement.studentId,
                classOfferingId: session.classOfferingId,
                academicSessionId: session.academicSessionId,
                sectionOfferingId: session.sectionOfferingId,
                status: entry.status,
                isLate: entry.isLate,
                markedByUserId: auth.user.id,
              })
              .onConflictDoUpdate({
                target: [
                  attendanceRecords.institutionId,
                  attendanceRecords.attendanceSessionId,
                  attendanceRecords.studentId,
                ],
                set: { status: entry.status, isLate: entry.isLate, markedByUserId: auth.user.id },
              });
          }
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'attendance.records.mark',
            resourceType: 'attendance_session',
            resourceId: session.id,
            metadata: {
              markedCount: parsed.data.records.length,
              statuses: parsed.data.records.reduce<Record<string, number>>((result, entry) => {
                result[entry.status] = (result[entry.status] ?? 0) + 1;
                return result;
              }, {}),
            },
          });
          return { sessionId: session.id, markedCount: parsed.data.records.length };
        });
        sendSuccess(response, marked);
      } catch (error) {
        const code = (error as { code?: string }).code ?? databaseCode(error);
        if (code === 'ATTENDANCE_SESSION_NOT_FOUND') {
          sendError(response, 404, code, 'Attendance session not found.');
          return;
        }
        if (code === 'ATTENDANCE_SESSION_LOCKED') {
          sendError(
            response,
            409,
            code,
            'Submitted or cancelled attendance sessions cannot be edited.',
          );
          return;
        }
        if (code === 'ATTENDANCE_SCOPE_DENIED') {
          sendError(
            response,
            403,
            code,
            'You are not assigned to this class or section on the selected date.',
          );
          return;
        }
        if (code === 'ATTENDANCE_PLACEMENT_NOT_IN_SESSION') {
          sendError(
            response,
            422,
            code,
            'One or more students are not placed in this class and section on the attendance date.',
          );
          return;
        }
        if (code === 'ATTENDANCE_LATE_REQUIRES_PRESENT') {
          sendError(response, 422, code, 'Late marking is only valid for students marked present.');
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/sessions/:sessionId/submit',
    ...requireSchool,
    requireAnyPermission(['attendance.submit.school', 'attendance.submit.assigned_class']),
    async (request, response, next) => {
      const sessionId = z.string().uuid().safeParse(request.params.sessionId);
      if (!sessionId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'sessionId must be a valid UUID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const submitted = await db.transaction(async (transaction) => {
          const [session] = await transaction
            .select()
            .from(attendanceSessions)
            .where(
              and(
                eq(attendanceSessions.institutionId, auth.institution!.id),
                eq(attendanceSessions.id, sessionId.data),
              ),
            )
            .for('update')
            .limit(1);
          if (!session)
            throw Object.assign(new Error('Session not found'), {
              code: 'ATTENDANCE_SESSION_NOT_FOUND',
            });
          if (!['draft', 'reopened'].includes(session.status))
            throw Object.assign(new Error('Session locked'), { code: 'ATTENDANCE_SESSION_LOCKED' });
          if (auth.institution!.permissions.includes('attendance.submit.assigned_class')) {
            const allowed = await assertTeacherAssignment(
              transaction as unknown as typeof db,
              auth.institution!.id,
              auth.user.id,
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
                eq(studentPlacements.institutionId, auth.institution!.id),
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
                    eq(attendanceRecords.institutionId, auth.institution!.id),
                    eq(attendanceRecords.attendanceSessionId, session.id),
                    inArray(
                      attendanceRecords.studentPlacementId,
                      placements.map((placement) => placement.id),
                    ),
                  ),
                )
            : [];
          if (records.length !== placements.length)
            throw Object.assign(new Error('Incomplete roster'), {
              code: 'ATTENDANCE_ROSTER_INCOMPLETE',
            });
          const [updated] = await transaction
            .update(attendanceSessions)
            .set({ status: 'submitted', submittedAt: new Date(), submittedByUserId: auth.user.id })
            .where(eq(attendanceSessions.id, session.id))
            .returning({
              id: attendanceSessions.id,
              status: attendanceSessions.status,
              submittedAt: attendanceSessions.submittedAt,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'attendance.session.submit',
            resourceType: 'attendance_session',
            resourceId: session.id,
            metadata: { rosterCount: placements.length },
          });
          return updated;
        });
        sendSuccess(response, submitted);
      } catch (error) {
        const code = (error as { code?: string }).code ?? databaseCode(error);
        if (code === 'ATTENDANCE_SESSION_NOT_FOUND') {
          sendError(response, 404, code, 'Attendance session not found.');
          return;
        }
        if (code === 'ATTENDANCE_SESSION_LOCKED') {
          sendError(response, 409, code, 'Only draft or reopened sessions can be submitted.');
          return;
        }
        if (code === 'ATTENDANCE_SCOPE_DENIED') {
          sendError(
            response,
            403,
            code,
            'You are not assigned to this class or section on the selected date.',
          );
          return;
        }
        if (code === 'ATTENDANCE_ROSTER_INCOMPLETE') {
          sendError(
            response,
            422,
            code,
            'Mark every active student in the session before submitting attendance.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/sessions/:sessionId/reopen',
    ...requireSchool,
    requireAnyPermission(['attendance.reopen']),
    async (request, response, next) => {
      const sessionId = z.string().uuid().safeParse(request.params.sessionId);
      const parsed = reopenSchema.safeParse(request.body);
      if (!sessionId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid session ID and a reason for reopening.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const reopened = await db.transaction(async (transaction) => {
          const [session] = await transaction
            .select({ id: attendanceSessions.id, status: attendanceSessions.status })
            .from(attendanceSessions)
            .where(
              and(
                eq(attendanceSessions.institutionId, auth.institution!.id),
                eq(attendanceSessions.id, sessionId.data),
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
              reopenedByUserId: auth.user.id,
              reopenReason: parsed.data.reason,
            })
            .where(eq(attendanceSessions.id, session.id))
            .returning({
              id: attendanceSessions.id,
              status: attendanceSessions.status,
              reopenedAt: attendanceSessions.reopenedAt,
              reopenReason: attendanceSessions.reopenReason,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'attendance.session.reopen',
            resourceType: 'attendance_session',
            resourceId: session.id,
            metadata: { reason: parsed.data.reason },
          });
          return updated;
        });
        sendSuccess(response, reopened);
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === 'ATTENDANCE_SESSION_NOT_FOUND') {
          sendError(response, 404, code, 'Attendance session not found.');
          return;
        }
        if (code === 'ATTENDANCE_SESSION_NOT_SUBMITTED') {
          sendError(response, 409, code, 'Only submitted attendance sessions can be reopened.');
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/records/:recordId/corrections',
    ...requireSchool,
    requireAnyPermission(['attendance.correct.school', 'attendance.correct.assigned_class']),
    async (request, response, next) => {
      const recordId = z.string().uuid().safeParse(request.params.recordId);
      const parsed = correctionSchema.safeParse(request.body);
      if (!recordId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid attendance record and correction reason.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const correction = await db.transaction(async (transaction) => {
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
                eq(attendanceRecords.institutionId, auth.institution!.id),
                eq(attendanceRecords.id, recordId.data),
              ),
            )
            .for('update')
            .limit(1);
          if (!record)
            throw Object.assign(new Error('Record not found'), {
              code: 'ATTENDANCE_RECORD_NOT_FOUND',
            });
          if (auth.institution!.permissions.includes('attendance.correct.assigned_class')) {
            const allowed = await assertTeacherAssignment(
              transaction as unknown as typeof db,
              auth.institution!.id,
              auth.user.id,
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
                eq(attendanceSessions.institutionId, auth.institution!.id),
                eq(attendanceSessions.id, record.attendanceSessionId),
              ),
            )
            .for('update')
            .limit(1);
          if (session.status !== 'reopened')
            throw Object.assign(new Error('Session must be reopened'), {
              code: 'ATTENDANCE_SESSION_NOT_REOPENED',
            });
          if (record.status === parsed.data.newStatus)
            throw Object.assign(new Error('No status change'), {
              code: 'ATTENDANCE_CORRECTION_NO_CHANGE',
            });
          const [settings] = await transaction
            .select({ attendancePolicy: institutionSettings.attendancePolicy })
            .from(institutionSettings)
            .where(eq(institutionSettings.institutionId, auth.institution!.id))
            .limit(1);
          const configured = settings?.attendancePolicy?.correctionTransitions;
          const allowedTransitions = configured?.length
            ? configured.map((transition) => `${transition.from}>${transition.to}`)
            : defaultTransitions.map(([from, to]) => `${from}>${to}`);
          if (!allowedTransitions.includes(`${record.status}>${parsed.data.newStatus}`))
            throw Object.assign(new Error('Transition not allowed'), {
              code: 'ATTENDANCE_CORRECTION_TRANSITION_NOT_ALLOWED',
            });
          const [created] = await transaction
            .insert(attendanceCorrections)
            .values({
              institutionId: auth.institution!.id,
              attendanceRecordId: record.id,
              previousStatus: record.status,
              newStatus: parsed.data.newStatus,
              reason: parsed.data.reason,
              correctedByUserId: auth.user.id,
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
              status: parsed.data.newStatus,
              isLate: parsed.data.newStatus === 'present' ? record.isLate : false,
            })
            .where(eq(attendanceRecords.id, record.id));
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'attendance.record.correct',
            resourceType: 'attendance_record',
            resourceId: record.id,
            metadata: {
              correctionId: created.id,
              previousStatus: record.status,
              newStatus: parsed.data.newStatus,
              reason: parsed.data.reason,
            },
          });
          return created;
        });
        sendSuccess(response, correction, 201);
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === 'ATTENDANCE_RECORD_NOT_FOUND') {
          sendError(response, 404, code, 'Attendance record not found.');
          return;
        }
        if (code === 'ATTENDANCE_SCOPE_DENIED') {
          sendError(
            response,
            403,
            code,
            'You are not assigned to this class or section on the attendance date.',
          );
          return;
        }
        if (code === 'ATTENDANCE_SESSION_NOT_REOPENED') {
          sendError(
            response,
            409,
            code,
            'Reopen the submitted attendance session before correcting records.',
          );
          return;
        }
        if (code === 'ATTENDANCE_CORRECTION_NO_CHANGE') {
          sendError(response, 422, code, 'The new status must differ from the current status.');
          return;
        }
        if (code === 'ATTENDANCE_CORRECTION_TRANSITION_NOT_ALLOWED') {
          sendError(
            response,
            422,
            code,
            'This attendance status transition is not allowed by school policy.',
          );
          return;
        }
        next(error);
      }
    },
  );

  return router;
}
