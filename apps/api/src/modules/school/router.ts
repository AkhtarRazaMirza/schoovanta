import { Router } from 'express';
import { z } from 'zod';
import { sendError, sendSuccess } from '../../http/responses.js';
import { authRepository } from '../auth/repository.js';
import type { AuthRepository } from '../auth/types.js';
import {
  createRequireInstitution,
  createRequireSession,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth/middleware.js';
import { schoolRepository } from './repository.js';
import type { SchoolRepository } from './types.js';

const sessionIdSchema = z.string().uuid();
const createSchoolClassSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    sortOrder: z.number().int().min(0).max(1000),
  })
  .strict();
const createClassOfferingSchema = z
  .object({
    schoolClassId: z.string().uuid(),
    academicSessionId: z.string().uuid(),
    sectionsEnabled: z.boolean(),
  })
  .strict();
const createSectionSchema = z
  .object({
    classOfferingId: z.string().uuid(),
    code: z.string().trim().min(1).max(40),
    label: z.string().trim().min(1).max(40),
  })
  .strict();
const createAcademicSessionSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
  })
  .strict()
  .refine((value) => value.endsOn >= value.startsOn, {
    message: 'endsOn must be on or after startsOn.',
    path: ['endsOn'],
  });

export function createSchoolRouter(
  repository: SchoolRepository = schoolRepository,
  authRepo: AuthRepository = authRepository,
): Router {
  const router = Router();
  const requireSchool = [createRequireSession(authRepo), createRequireInstitution(authRepo)];

  router.get(
    '/institution',
    ...requireSchool,
    requirePermission('institution.read'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const workspace = await repository.getInstitutionWorkspace(auth.institution!.id);
        if (!workspace) {
          sendError(
            response,
            404,
            'INSTITUTION_NOT_FOUND',
            'The selected school workspace was not found.',
          );
          return;
        }
        sendSuccess(response, workspace);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/settings',
    ...requireSchool,
    requirePermission('institution.manage'),
    async (request, response, next) => {
      const attendancePolicySchema = z
        .object({
          markingWindow: z
            .object({
              opensAt: z
                .string()
                .regex(/^\d{2}:\d{2}$/)
                .optional(),
              closesAt: z
                .string()
                .regex(/^\d{2}:\d{2}$/)
                .optional(),
            })
            .strict()
            .optional(),
          lateCutoff: z
            .string()
            .regex(/^\d{2}:\d{2}$/)
            .nullable()
            .optional(),
          holidays: z
            .object({
              weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
              dates: z.array(z.iso.date()).max(120).optional(),
            })
            .strict()
            .optional(),
          leaveStatuses: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
          excusedEnabled: z.boolean().optional(),
          halfDayEnabled: z.boolean().optional(),
        })
        .strict();
      const calendarPolicySchema = z
        .object({
          workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
          holidays: z
            .array(
              z
                .object({
                  date: z.iso.date(),
                  name: z.string().trim().min(2).max(120),
                })
                .strict(),
            )
            .max(120)
            .optional(),
        })
        .strict();
      const schema = z
        .object({
          name: z.string().trim().min(2).max(180).optional(),
          timezone: z.string().trim().min(2).max(64).optional(),
          locale: z.string().trim().min(2).max(20).optional(),
          currency: z.string().trim().length(3).optional(),
          attendancePolicy: attendancePolicySchema.optional(),
          calendarPolicy: calendarPolicySchema.optional(),
        })
        .strict();
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide valid institution settings.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      if (!repository.updateInstitutionSettings) {
        sendError(response, 503, 'SETTINGS_UNAVAILABLE', 'Settings update is unavailable.');
        return;
      }
      try {
        const updated = await repository.updateInstitutionSettings({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          ...parsed.data,
        });
        if (!updated) {
          sendError(response, 404, 'INSTITUTION_NOT_FOUND', 'Institution not found.');
          return;
        }
        sendSuccess(response, updated);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/academic-sessions',
    ...requireSchool,
    requirePermission('academic_session.manage'),
    async (request, response, next) => {
      const parsed = createAcademicSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid academic session name and date range.',
          parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
        );
        return;
      }

      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await repository.createAcademicSession({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          name: parsed.data.name,
          startsOn: parsed.data.startsOn,
          endsOn: parsed.data.endsOn,
        });
        sendSuccess(response, created, 201);
      } catch (error) {
        const databaseError = error as { code?: string; cause?: { code?: string } };
        const code = databaseError.code ?? databaseError.cause?.code;
        if (code === '23505' || code === '23P01') {
          sendError(
            response,
            409,
            'ACADEMIC_SESSION_CONFLICT',
            'The academic session name or date range conflicts with an existing session.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/academic-sessions',
    ...requireSchool,
    requirePermission('academic_session.read'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const rows = await repository.listAcademicSessions(auth.institution!.id);
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/classes',
    ...requireSchool,
    requirePermission('class_section.manage'),
    async (request, response, next) => {
      const parsed = createSchoolClassSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid class name and sort order.',
          parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await repository.createSchoolClass({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          name: parsed.data.name,
          sortOrder: parsed.data.sortOrder,
        });
        sendSuccess(response, created, 201);
      } catch (error) {
        const databaseError = error as { code?: string; cause?: { code?: string } };
        if ((databaseError.code ?? databaseError.cause?.code) === '23505') {
          sendError(
            response,
            409,
            'CLASS_ALREADY_EXISTS',
            'A class with this name already exists in the school.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/class-offerings',
    ...requireSchool,
    requirePermission('class_section.manage'),
    async (request, response, next) => {
      const parsed = createClassOfferingSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid class and academic session.',
          parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await repository.createClassOffering({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          schoolClassId: parsed.data.schoolClassId,
          academicSessionId: parsed.data.academicSessionId,
          sectionsEnabled: parsed.data.sectionsEnabled,
        });
        sendSuccess(response, created, 201);
      } catch (error) {
        const databaseError = error as { code?: string; cause?: { code?: string } };
        const code = databaseError.code ?? databaseError.cause?.code;
        if (code === '23505') {
          sendError(
            response,
            409,
            'CLASS_OFFERING_ALREADY_EXISTS',
            'This class is already offered in the selected academic session.',
          );
          return;
        }
        if (code === '23503') {
          sendError(
            response,
            404,
            'CLASS_OR_SESSION_NOT_FOUND',
            'The selected class or academic session was not found in this school.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/sections',
    ...requireSchool,
    requirePermission('class_section.manage'),
    async (request, response, next) => {
      const parsed = createSectionSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid class offering, section code and label.',
          parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await repository.createSection({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          classOfferingId: parsed.data.classOfferingId,
          code: parsed.data.code,
          label: parsed.data.label,
        });
        sendSuccess(response, created, 201);
      } catch (error) {
        const databaseError = error as { code?: string; cause?: { code?: string } };
        const code =
          databaseError.code ?? databaseError.cause?.code ?? (error as { code?: string }).code;
        if (code === 'CLASS_OFFERING_NOT_FOUND' || code === '23503') {
          sendError(
            response,
            404,
            'CLASS_OFFERING_NOT_FOUND',
            'The selected class offering was not found in this school.',
          );
          return;
        }
        if (code === 'SECTIONS_DISABLED') {
          sendError(
            response,
            422,
            'SECTIONS_DISABLED',
            'Sections are disabled for this class offering.',
          );
          return;
        }
        if (code === '23505') {
          sendError(
            response,
            409,
            'SECTION_ALREADY_EXISTS',
            'A section with this code or label already exists for the selected class and session.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/classes',
    ...requireSchool,
    requirePermission('class_section.read'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const parsedSessionId =
          request.query.academicSessionId === undefined
            ? undefined
            : sessionIdSchema.safeParse(request.query.academicSessionId);
        if (parsedSessionId && !parsedSessionId.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'academicSessionId must be a valid UUID.');
          return;
        }
        const sessionId = parsedSessionId?.success ? parsedSessionId.data : undefined;
        const rows = await repository.listClasses(auth.institution!.id, sessionId);
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/sections',
    ...requireSchool,
    requirePermission('class_section.read'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const parsedSessionId =
          request.query.academicSessionId === undefined
            ? undefined
            : sessionIdSchema.safeParse(request.query.academicSessionId);
        if (parsedSessionId && !parsedSessionId.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'academicSessionId must be a valid UUID.');
          return;
        }
        const sessionId = parsedSessionId?.success ? parsedSessionId.data : undefined;
        const rows = await repository.listSections(auth.institution!.id, sessionId);
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/academic-sessions/:sessionId',
    ...requireSchool,
    requirePermission('academic_session.manage'),
    async (request, response, next) => {
      const sessionId = sessionIdSchema.safeParse(request.params.sessionId);
      const parsed = z
        .object({
          name: z.string().trim().min(3).max(80).optional(),
          startsOn: z.iso.date().optional(),
          endsOn: z.iso.date().optional(),
        })
        .strict()
        .safeParse(request.body);
      if (!sessionId.success || !parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide valid academic session updates.');
        return;
      }
      if (parsed.data.startsOn && parsed.data.endsOn) {
        if (!parsed.data.startsOn.endsWith('-04-01') || !parsed.data.endsOn.endsWith('-03-31')) {
          sendError(
            response,
            400,
            'VALIDATION_ERROR',
            'Academic years must follow April 1 through March 31.',
          );
          return;
        }
      }
      if (!repository.updateAcademicSession) {
        sendError(response, 503, 'SCHOOL_UNAVAILABLE', 'Academic session update unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.updateAcademicSession({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          sessionId: sessionId.data,
          ...parsed.data,
        });
        if (!res.ok) {
          sendError(
            response,
            res.reason === 'not_found' ? 404 : 409,
            res.reason.toUpperCase(),
            'Academic session cannot be updated.',
          );
          return;
        }
        sendSuccess(response, res.session);
      } catch (error) {
        next(error);
      }
    },
  );

  for (const targetStatus of ['active', 'completed', 'archived'] as const) {
    const actionSegment =
      targetStatus === 'active'
        ? 'activate'
        : targetStatus === 'completed'
          ? 'deactivate'
          : 'archive';
    router.post(
      `/academic-sessions/:sessionId/${actionSegment}`,
      ...requireSchool,
      requirePermission('academic_session.manage'),
      async (request, response, next) => {
        const sessionId = sessionIdSchema.safeParse(request.params.sessionId);
        if (!sessionId.success) {
          sendError(response, 400, 'VALIDATION_ERROR', 'sessionId must be a valid UUID.');
          return;
        }
        if (!repository.transitionAcademicSession) {
          sendError(
            response,
            503,
            'SCHOOL_UNAVAILABLE',
            'Academic session transitions unavailable.',
          );
          return;
        }
        const auth = (request as AuthenticatedRequest).auth!;
        try {
          const res = await repository.transitionAcademicSession({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            sessionId: sessionId.data,
            targetStatus,
          });
          if (!res.ok) {
            sendError(
              response,
              res.reason === 'not_found' ? 404 : 409,
              res.reason.toUpperCase(),
              'Academic session transition is not allowed.',
            );
            return;
          }
          sendSuccess(response, res.session);
        } catch (error) {
          next(error);
        }
      },
    );
  }

  router.patch(
    '/classes/:classId',
    ...requireSchool,
    requirePermission('class_section.manage'),
    async (request, response, next) => {
      const classId = sessionIdSchema.safeParse(request.params.classId);
      const parsed = z
        .object({
          name: z.string().trim().min(1).max(80).optional(),
          sortOrder: z.number().int().min(0).max(500).optional(),
          isActive: z.boolean().optional(),
        })
        .strict()
        .safeParse(request.body);
      if (!classId.success || !parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide valid class updates.');
        return;
      }
      if (!repository.updateSchoolClass) {
        sendError(response, 503, 'SCHOOL_UNAVAILABLE', 'Class update unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const updated = await repository.updateSchoolClass({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          classId: classId.data,
          ...parsed.data,
        });
        if (!updated) {
          sendError(response, 404, 'CLASS_NOT_FOUND', 'Class not found.');
          return;
        }
        sendSuccess(response, updated);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/classes/:classId/deactivate',
    ...requireSchool,
    requirePermission('class_section.manage'),
    async (request, response, next) => {
      const classId = sessionIdSchema.safeParse(request.params.classId);
      if (!classId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'classId must be a valid UUID.');
        return;
      }
      if (!repository.updateSchoolClass) {
        sendError(response, 503, 'SCHOOL_UNAVAILABLE', 'Class deactivation unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const updated = await repository.updateSchoolClass({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          classId: classId.data,
          isActive: false,
        });
        if (!updated) {
          sendError(response, 404, 'CLASS_NOT_FOUND', 'Class not found.');
          return;
        }
        sendSuccess(response, updated);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/sections/:sectionOfferingId',
    ...requireSchool,
    requirePermission('class_section.manage'),
    async (request, response, next) => {
      const sectionOfferingId = sessionIdSchema.safeParse(request.params.sectionOfferingId);
      const parsed = z
        .object({ label: z.string().trim().min(1).max(40) })
        .strict()
        .safeParse(request.body);
      if (!sectionOfferingId.success || !parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid section offering label.');
        return;
      }
      if (!repository.updateSectionOffering) {
        sendError(response, 503, 'SCHOOL_UNAVAILABLE', 'Section update unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.updateSectionOffering({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          sectionOfferingId: sectionOfferingId.data,
          label: parsed.data.label,
        });
        if (!res.ok) {
          sendError(
            response,
            res.reason === 'not_found' ? 404 : 409,
            res.reason.toUpperCase(),
            'Section offering cannot be modified.',
          );
          return;
        }
        sendSuccess(response, res.offering);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/classes/:classId/archive',
    ...requireSchool,
    requirePermission('class_section.manage'),
    async (request, response, next) => {
      const classId = sessionIdSchema.safeParse(request.params.classId);
      if (!classId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'classId must be a valid UUID.');
        return;
      }
      if (!repository.archiveSchoolClass) {
        sendError(response, 503, 'SCHOOL_UNAVAILABLE', 'Class archive unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const archived = await repository.archiveSchoolClass({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          classId: classId.data,
        });
        if (!archived) {
          sendError(response, 404, 'CLASS_NOT_FOUND', 'Class not found.');
          return;
        }
        sendSuccess(response, archived);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/class-offerings/:offeringId',
    ...requireSchool,
    requirePermission('class_section.manage'),
    async (request, response, next) => {
      const offeringId = sessionIdSchema.safeParse(request.params.offeringId);
      const parsed = z.object({ sectionsEnabled: z.boolean() }).strict().safeParse(request.body);
      if (!offeringId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid offeringId and sectionsEnabled boolean.',
        );
        return;
      }
      if (!repository.updateClassOffering) {
        sendError(response, 503, 'SCHOOL_UNAVAILABLE', 'Class offering update unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.updateClassOffering({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          offeringId: offeringId.data,
          sectionsEnabled: parsed.data.sectionsEnabled,
        });
        if (!res.ok) {
          sendError(
            response,
            res.reason === 'not_found' ? 404 : 409,
            res.reason.toUpperCase(),
            'Class offering cannot be modified.',
          );
          return;
        }
        sendSuccess(response, res.offering);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
