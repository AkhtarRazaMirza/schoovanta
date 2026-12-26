import { Router } from 'express';
import { z } from 'zod';
import { sendError, sendSuccess } from '../../http/responses.js';
import { authRepository } from '../auth/repository.js';
import type { AuthRepository } from '../auth/types.js';
import {
  createRequireInstitution,
  createRequireSession,
  requireAnyPermission,
  type AuthenticatedRequest,
} from '../auth/middleware.js';
import { attendanceRepository } from './repository.js';
import type { AttendanceRepository } from './types.js';

const dateSchema = z.iso.date();
const attendanceStatusSchema = z.enum(['present', 'absent', 'leave', 'excused']);

function institutionLocalDate(timeZone: string, instant = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  return `${byType.get('year')}-${byType.get('month')}-${byType.get('day')}`;
}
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

function databaseCode(error: unknown): string | undefined {
  const value = error as { code?: string; cause?: { code?: string } };
  return value.code ?? value.cause?.code;
}

export function createAttendanceRouter(
  repository: AttendanceRepository = attendanceRepository,
  authRepo: AuthRepository = authRepository,
): Router {
  const router = Router();
  const requireSchool = [createRequireSession(authRepo), createRequireInstitution(authRepo)];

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
        const rows = await repository.listActiveAcademicSessions(auth.institution!.id);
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
        const rows = await repository.listAvailableClasses({
          institutionId: auth.institution!.id,
          userId: auth.user.id,
          academicSessionId: sessionId.data,
          date: date.data,
          assignedClassOnly: auth.institution!.permissions.includes(
            'attendance.mark.assigned_class',
          ),
        });
        sendSuccess(response, rows);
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
        const rows = await repository.listAvailableSections({
          institutionId: auth.institution!.id,
          userId: auth.user.id,
          academicSessionId: sessionId.data,
          date: date.data,
          assignedClassOnly: auth.institution!.permissions.includes(
            'attendance.mark.assigned_class',
          ),
        });
        sendSuccess(response, rows);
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
      const auth = (request as AuthenticatedRequest).auth!;
      const parsedDate =
        request.query.date === undefined
          ? dateSchema.safeParse(institutionLocalDate(auth.institution!.timezone))
          : dateSchema.safeParse(request.query.date);
      if (!parsedDate.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'date must be a valid calendar date.');
        return;
      }
      try {
        const summaries = await repository.listSessions({
          institutionId: auth.institution!.id,
          userId: auth.user.id,
          date: parsedDate.data,
          assignedClassOnly: auth.institution!.permissions.includes(
            'attendance.read.assigned_class',
          ),
          limitedSummary:
            auth.institution!.permissions.includes('attendance.read.limited') &&
            !auth.institution!.permissions.includes('attendance.read'),
        });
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
        const created = await repository.createSession({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          ...parsed.data,
          assignedClassOnly: auth.institution!.permissions.includes(
            'attendance.mark.assigned_class',
          ),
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
        const detail = await repository.getSessionDetail({
          institutionId: auth.institution!.id,
          userId: auth.user.id,
          sessionId: sessionId.data,
          assignedClassOnly: auth.institution!.permissions.includes(
            'attendance.read.assigned_class',
          ),
        });
        if (!detail) {
          sendError(response, 404, 'ATTENDANCE_SESSION_NOT_FOUND', 'Attendance session not found.');
          return;
        }
        sendSuccess(response, detail);
      } catch (error) {
        if ((error as { code?: string }).code === 'ATTENDANCE_SCOPE_DENIED') {
          sendError(
            response,
            403,
            'ATTENDANCE_SCOPE_DENIED',
            'You are not assigned to this class or section on the selected date.',
          );
          return;
        }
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
        const marked = await repository.markRecords({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          sessionId: sessionId.data,
          assignedClassOnly: auth.institution!.permissions.includes(
            'attendance.mark.assigned_class',
          ),
          records: parsed.data.records,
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
        const submitted = await repository.submitSession({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          sessionId: sessionId.data,
          assignedClassOnly: auth.institution!.permissions.includes(
            'attendance.submit.assigned_class',
          ),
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
        const reopened = await repository.reopenSession({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          sessionId: sessionId.data,
          reason: parsed.data.reason,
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
    '/sessions/:sessionId/cancel',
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
          'Provide a valid session ID and a holiday or cancellation reason.',
        );
        return;
      }
      if (!repository.cancelSession) {
        sendError(response, 501, 'NOT_IMPLEMENTED', 'Session cancellation is not configured.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const cancelled = await repository.cancelSession({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          sessionId: sessionId.data,
          reason: parsed.data.reason,
        });
        sendSuccess(response, cancelled);
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === 'ATTENDANCE_SESSION_NOT_FOUND') {
          sendError(response, 404, code, 'Attendance session not found.');
          return;
        }
        if (code === 'ATTENDANCE_SESSION_NOT_CANCELLABLE') {
          sendError(
            response,
            409,
            code,
            'Only draft or reopened attendance sessions can be cancelled.',
          );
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
        const correction = await repository.correctRecord({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          recordId: recordId.data,
          newStatus: parsed.data.newStatus,
          reason: parsed.data.reason,
          assignedClassOnly: auth.institution!.permissions.includes(
            'attendance.correct.assigned_class',
          ),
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

  router.get(
    '/reports/monthly',
    ...requireSchool,
    requireAnyPermission(['report.attendance.read', 'report.attendance.read.assigned_class']),
    async (request, response, next) => {
      const academicSessionId = z.string().uuid().safeParse(request.query.academicSessionId);
      const month = z
        .string()
        .regex(/^\d{4}-\d{2}$/)
        .safeParse(request.query.month);
      if (!academicSessionId.success || !month.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide academicSessionId and month (YYYY-MM).',
        );
        return;
      }
      if (!repository.getMonthlyReport) {
        sendError(response, 503, 'REPORT_UNAVAILABLE', 'Monthly attendance report unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const permissions = auth.institution!.permissions;
        const summary = await repository.getMonthlyReport({
          institutionId: auth.institution!.id,
          userId: auth.user.id,
          academicSessionId: academicSessionId.data,
          monthPrefix: month.data,
          assignedClassOnly:
            permissions.includes('report.attendance.read.assigned_class') &&
            !permissions.includes('report.attendance.read'),
        });
        sendSuccess(response, { month: month.data, summary });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
