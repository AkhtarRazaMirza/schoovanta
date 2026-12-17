import { and, asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../config/db.js';
import { sendError, sendSuccess } from '../../http/responses.js';
import {
  academicSessions,
  auditEvents,
  classOfferings,
  institutionSettings,
  institutions,
  schoolClasses,
  sectionOfferings,
  sections,
} from '../../db/schema.js';
import {
  createRequireInstitution,
  createRequireSession,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth/middleware.js';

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

export function createSchoolRouter(): Router {
  const router = Router();
  const requireSchool = [createRequireSession(), createRequireInstitution()];

  router.get(
    '/institution',
    ...requireSchool,
    requirePermission('institution.read'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const [institution] = await db
          .select({
            id: institutions.id,
            name: institutions.name,
            slug: institutions.slug,
            status: institutions.status,
            timezone: institutions.timezone,
            locale: institutions.locale,
            currency: institutions.currency,
          })
          .from(institutions)
          .where(eq(institutions.id, auth.institution!.id))
          .limit(1);
        if (!institution) {
          sendError(
            response,
            404,
            'INSTITUTION_NOT_FOUND',
            'The selected school workspace was not found.',
          );
          return;
        }
        const [settings] = await db
          .select({
            attendancePolicy: institutionSettings.attendancePolicy,
            calendarPolicy: institutionSettings.calendarPolicy,
          })
          .from(institutionSettings)
          .where(eq(institutionSettings.institutionId, institution.id))
          .limit(1);
        sendSuccess(response, {
          institution,
          settings: settings ?? { attendancePolicy: {}, calendarPolicy: {} },
        });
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
        const created = await db.transaction(async (transaction) => {
          const [session] = await transaction
            .insert(academicSessions)
            .values({
              institutionId: auth.institution!.id,
              name: parsed.data.name,
              startsOn: parsed.data.startsOn,
              endsOn: parsed.data.endsOn,
            })
            .returning({
              id: academicSessions.id,
              name: academicSessions.name,
              startsOn: academicSessions.startsOn,
              endsOn: academicSessions.endsOn,
              status: academicSessions.status,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'academic_session.create',
            resourceType: 'academic_session',
            resourceId: session.id,
            metadata: { name: session.name, startsOn: session.startsOn, endsOn: session.endsOn },
          });
          return session;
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
        const rows = await db
          .select({
            id: academicSessions.id,
            name: academicSessions.name,
            startsOn: academicSessions.startsOn,
            endsOn: academicSessions.endsOn,
            status: academicSessions.status,
            createdAt: academicSessions.createdAt,
          })
          .from(academicSessions)
          .where(eq(academicSessions.institutionId, auth.institution!.id))
          .orderBy(asc(academicSessions.startsOn));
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
        const created = await db.transaction(async (transaction) => {
          const [schoolClass] = await transaction
            .insert(schoolClasses)
            .values({
              institutionId: auth.institution!.id,
              name: parsed.data.name,
              sortOrder: parsed.data.sortOrder,
            })
            .returning({
              id: schoolClasses.id,
              name: schoolClasses.name,
              sortOrder: schoolClasses.sortOrder,
              isActive: schoolClasses.isActive,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'school_class.create',
            resourceType: 'school_class',
            resourceId: schoolClass.id,
            metadata: { name: schoolClass.name, sortOrder: schoolClass.sortOrder },
          });
          return schoolClass;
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
        const created = await db.transaction(async (transaction) => {
          const [offering] = await transaction
            .insert(classOfferings)
            .values({
              institutionId: auth.institution!.id,
              schoolClassId: parsed.data.schoolClassId,
              academicSessionId: parsed.data.academicSessionId,
              sectionsEnabled: parsed.data.sectionsEnabled,
            })
            .returning({
              id: classOfferings.id,
              schoolClassId: classOfferings.schoolClassId,
              academicSessionId: classOfferings.academicSessionId,
              sectionsEnabled: classOfferings.sectionsEnabled,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'class_offering.create',
            resourceType: 'class_offering',
            resourceId: offering.id,
            metadata: {
              schoolClassId: offering.schoolClassId,
              academicSessionId: offering.academicSessionId,
              sectionsEnabled: offering.sectionsEnabled,
            },
          });
          return offering;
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
        const created = await db.transaction(async (transaction) => {
          const [offering] = await transaction
            .select({
              id: classOfferings.id,
              schoolClassId: classOfferings.schoolClassId,
              academicSessionId: classOfferings.academicSessionId,
              sectionsEnabled: classOfferings.sectionsEnabled,
            })
            .from(classOfferings)
            .where(
              and(
                eq(classOfferings.institutionId, auth.institution!.id),
                eq(classOfferings.id, parsed.data.classOfferingId),
              ),
            )
            .for('share')
            .limit(1);
          if (!offering)
            throw Object.assign(new Error('Class offering not found'), {
              code: 'CLASS_OFFERING_NOT_FOUND',
            });
          if (!offering.sectionsEnabled)
            throw Object.assign(new Error('Sections are disabled for this class'), {
              code: 'SECTIONS_DISABLED',
            });

          await transaction
            .insert(sections)
            .values({
              institutionId: auth.institution!.id,
              schoolClassId: offering.schoolClassId,
              code: parsed.data.code,
            })
            .onConflictDoNothing();
          const [section] = await transaction
            .select({ id: sections.id })
            .from(sections)
            .where(
              and(
                eq(sections.institutionId, auth.institution!.id),
                eq(sections.schoolClassId, offering.schoolClassId),
                eq(sections.code, parsed.data.code),
              ),
            )
            .limit(1);
          const [sectionOffering] = await transaction
            .insert(sectionOfferings)
            .values({
              institutionId: auth.institution!.id,
              classOfferingId: offering.id,
              sectionId: section.id,
              schoolClassId: offering.schoolClassId,
              academicSessionId: offering.academicSessionId,
              sectionsEnabled: true,
              label: parsed.data.label,
            })
            .returning({
              id: sectionOfferings.id,
              sectionId: sectionOfferings.sectionId,
              label: sectionOfferings.label,
              academicSessionId: sectionOfferings.academicSessionId,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'section_offering.create',
            resourceType: 'section_offering',
            resourceId: sectionOffering.id,
            metadata: {
              classOfferingId: offering.id,
              sectionCode: parsed.data.code,
              label: sectionOffering.label,
            },
          });
          return sectionOffering;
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
        const rows = await db
          .select({
            id: schoolClasses.id,
            name: schoolClasses.name,
            sortOrder: schoolClasses.sortOrder,
            isActive: schoolClasses.isActive,
            offeringId: classOfferings.id,
            academicSessionId: classOfferings.academicSessionId,
            sectionsEnabled: classOfferings.sectionsEnabled,
          })
          .from(schoolClasses)
          .leftJoin(
            classOfferings,
            and(
              eq(classOfferings.institutionId, schoolClasses.institutionId),
              eq(classOfferings.schoolClassId, schoolClasses.id),
              ...(sessionId ? [eq(classOfferings.academicSessionId, sessionId)] : []),
            ),
          )
          .where(eq(schoolClasses.institutionId, auth.institution!.id))
          .orderBy(asc(schoolClasses.sortOrder), asc(schoolClasses.name));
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
        const rows = await db
          .select({
            id: sectionOfferings.id,
            classOfferingId: sectionOfferings.classOfferingId,
            label: sectionOfferings.label,
            classId: schoolClasses.id,
            className: schoolClasses.name,
            academicSessionId: sectionOfferings.academicSessionId,
            sectionId: sections.id,
            sectionCode: sections.code,
          })
          .from(sectionOfferings)
          .innerJoin(
            schoolClasses,
            and(
              eq(schoolClasses.institutionId, sectionOfferings.institutionId),
              eq(schoolClasses.id, sectionOfferings.schoolClassId),
            ),
          )
          .innerJoin(
            sections,
            and(
              eq(sections.institutionId, sectionOfferings.institutionId),
              eq(sections.id, sectionOfferings.sectionId),
            ),
          )
          .where(
            and(
              eq(sectionOfferings.institutionId, auth.institution!.id),
              ...(parsedSessionId?.success
                ? [eq(sectionOfferings.academicSessionId, parsedSessionId.data)]
                : []),
            ),
          )
          .orderBy(asc(schoolClasses.sortOrder), asc(sectionOfferings.label));
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
