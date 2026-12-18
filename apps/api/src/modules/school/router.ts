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

  return router;
}
