import { and, asc, desc, eq, gte, ilike, isNull, lte, or, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../config/db.js';
import { sendError, sendSuccess } from '../../http/responses.js';
import {
  academicSessions,
  auditEvents,
  classOfferings,
  guardianContacts,
  guardianRelationships,
  schoolClasses,
  sectionOfferings,
  staff,
  teacherAssignments,
  institutionMemberships,
  users,
  studentEnrollments,
  studentPlacements,
  students,
} from '../../db/schema.js';
import {
  createRequireInstitution,
  createRequireSession,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth/middleware.js';

const dateSchema = z.iso.date();
const guardianSchema = z
  .object({
    fullName: z.string().trim().min(2).max(180),
    phone: z.string().trim().min(6).max(32).optional(),
    email: z.string().trim().email().max(254).optional(),
    relationship: z.string().trim().min(2).max(60),
  })
  .strict();

const createStudentSchema = z
  .object({
    admissionNumber: z.string().trim().min(1).max(64).optional(),
    fullName: z.string().trim().min(2).max(180),
    dateOfBirth: dateSchema.optional(),
    admissionDate: dateSchema,
    academicSessionId: z.string().uuid(),
    classOfferingId: z.string().uuid(),
    sectionOfferingId: z.string().uuid().optional(),
    placementStartsOn: dateSchema,
    guardian: guardianSchema.optional(),
  })
  .strict()
  .refine((value) => value.placementStartsOn >= value.admissionDate, {
    message: 'Placement cannot start before the admission date.',
    path: ['placementStartsOn'],
  })
  .refine((value) => !value.dateOfBirth || value.dateOfBirth <= value.admissionDate, {
    message: 'Date of birth cannot be after the admission date.',
    path: ['dateOfBirth'],
  });

const attachGuardianSchema = guardianSchema
  .extend({ isPrimary: z.boolean().default(false) })
  .strict();

const updateStudentSchema = z
  .object({
    admissionNumber: z.string().trim().min(1).max(64).nullable().optional(),
    fullName: z.string().trim().min(2).max(180).optional(),
    dateOfBirth: dateSchema.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one student field to update.',
  });

const archiveStudentSchema = z.object({ effectiveDate: dateSchema }).strict();
const createStaffSchema = z
  .object({
    userId: z.string().uuid().optional(),
    fullName: z.string().trim().min(2).max(180),
    designation: z.string().trim().max(100).optional(),
    department: z.string().trim().max(100).optional(),
    phone: z.string().trim().max(32).optional(),
  })
  .strict();
const updateStaffSchema = z
  .object({
    userId: z.string().uuid().nullable().optional(),
    fullName: z.string().trim().min(2).max(180).optional(),
    designation: z.string().trim().max(100).nullable().optional(),
    department: z.string().trim().max(100).nullable().optional(),
    phone: z.string().trim().max(32).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one staff field to update.',
  });
const createTeacherAssignmentSchema = z
  .object({
    staffId: z.string().uuid(),
    classOfferingId: z.string().uuid(),
    sectionOfferingId: z.string().uuid().nullable().optional(),
    startsOn: dateSchema,
    endsOn: dateSchema.optional(),
  })
  .strict()
  .refine((value) => !value.endsOn || value.endsOn >= value.startsOn, {
    path: ['endsOn'],
    message: 'endsOn must be on or after startsOn.',
  });
const endTeacherAssignmentSchema = z.object({ endsOn: dateSchema }).strict();

const listQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    academicSessionId: z.string().uuid().optional(),
    classOfferingId: z.string().uuid().optional(),
    status: z.enum(['active', 'inactive', 'withdrawn', 'graduated']).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

function databaseCode(error: unknown): string | undefined {
  const failure = error as {
    code?: string;
    cause?: { code?: string; constraint?: string };
    constraint?: string;
  };
  return failure.code ?? failure.cause?.code;
}

export function createPeopleRouter(): Router {
  const router = Router();
  const requireSchool = [createRequireSession(), createRequireInstitution()];

  router.get(
    '/available-staff-users',
    ...requireSchool,
    requirePermission('staff.create'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const rows = await db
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
              eq(institutionMemberships.institutionId, auth.institution!.id),
              eq(institutionMemberships.status, 'active'),
              sql`${institutionMemberships.revokedAt} IS NULL`,
              eq(users.isActive, true),
              isNull(staff.id),
            ),
          )
          .orderBy(asc(users.fullName));
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/staff',
    ...requireSchool,
    requirePermission('staff.read'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const rows = await db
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
          .where(eq(staff.institutionId, auth.institution!.id))
          .orderBy(asc(staff.fullName));
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/staff',
    ...requireSchool,
    requirePermission('staff.create'),
    async (request, response, next) => {
      const parsed = createStaffSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide valid staff details.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await db.transaction(async (transaction) => {
          if (parsed.data.userId) {
            const [membership] = await transaction
              .select({ id: institutionMemberships.id })
              .from(institutionMemberships)
              .where(
                and(
                  eq(institutionMemberships.institutionId, auth.institution!.id),
                  eq(institutionMemberships.userId, parsed.data.userId),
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
            .values({ institutionId: auth.institution!.id, ...parsed.data })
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
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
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
        sendSuccess(response, created, 201);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === 'STAFF_USER_MEMBERSHIP_REQUIRED') {
          sendError(response, 422, code, 'Link staff to an active user membership in this school.');
          return;
        }
        if (code === 'STAFF_HAS_ASSIGNMENTS') {
          sendError(
            response,
            409,
            code,
            'End existing teaching assignments before changing the linked user account.',
          );
          return;
        }
        if (code === '23505') {
          sendError(
            response,
            409,
            'STAFF_CONFLICT',
            'This user is already linked to a staff record in this school.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.patch(
    '/staff/:staffId',
    ...requireSchool,
    requirePermission('staff.update'),
    async (request, response, next) => {
      const staffId = z.string().uuid().safeParse(request.params.staffId);
      const parsed = updateStaffSchema.safeParse(request.body);
      if (!staffId.success || !parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid staff ID and update fields.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const updated = await db.transaction(async (transaction) => {
          const [existing] = await transaction
            .select({
              id: staff.id,
              userId: staff.userId,
              employmentStatus: staff.employmentStatus,
            })
            .from(staff)
            .where(and(eq(staff.institutionId, auth.institution!.id), eq(staff.id, staffId.data)))
            .for('update')
            .limit(1);
          if (!existing)
            throw Object.assign(new Error('Staff not found'), { code: 'STAFF_NOT_FOUND' });
          if (Object.hasOwn(parsed.data, 'userId') && parsed.data.userId !== existing.userId) {
            const [activeAssignment] = await transaction
              .select({ id: teacherAssignments.id })
              .from(teacherAssignments)
              .where(
                and(
                  eq(teacherAssignments.institutionId, auth.institution!.id),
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
          if (parsed.data.userId) {
            const [membership] = await transaction
              .select({ id: institutionMemberships.id })
              .from(institutionMemberships)
              .where(
                and(
                  eq(institutionMemberships.institutionId, auth.institution!.id),
                  eq(institutionMemberships.userId, parsed.data.userId),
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
            .update(staff)
            .set({ ...parsed.data, updatedAt: new Date() })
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
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'staff.update',
            resourceType: 'staff',
            resourceId: record.id,
            metadata: { changedFields: Object.keys(parsed.data) },
          });
          return record;
        });
        sendSuccess(response, updated);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === 'STAFF_NOT_FOUND') {
          sendError(response, 404, code, 'Staff record not found.');
          return;
        }
        if (code === 'STAFF_USER_MEMBERSHIP_REQUIRED') {
          sendError(response, 422, code, 'Link staff to an active user membership in this school.');
          return;
        }
        if (code === '23505') {
          sendError(
            response,
            409,
            'STAFF_CONFLICT',
            'This user is already linked to a staff record in this school.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/staff/:staffId/archive',
    ...requireSchool,
    requirePermission('staff.archive'),
    async (request, response, next) => {
      const staffId = z.string().uuid().safeParse(request.params.staffId);
      const parsed = archiveStudentSchema.safeParse(request.body);
      if (!staffId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid staff ID and effective date.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const archived = await db.transaction(async (transaction) => {
          const [record] = await transaction
            .select({ id: staff.id, employmentStatus: staff.employmentStatus })
            .from(staff)
            .where(and(eq(staff.institutionId, auth.institution!.id), eq(staff.id, staffId.data)))
            .for('update')
            .limit(1);
          if (!record)
            throw Object.assign(new Error('Staff not found'), { code: 'STAFF_NOT_FOUND' });
          if (record.employmentStatus !== 'active')
            throw Object.assign(new Error('Staff not active'), { code: 'STAFF_NOT_ACTIVE' });
          const futureAssignments = await transaction
            .select({ id: teacherAssignments.id })
            .from(teacherAssignments)
            .where(
              and(
                eq(teacherAssignments.institutionId, auth.institution!.id),
                eq(teacherAssignments.staffId, record.id),
                sql`${teacherAssignments.startsOn} > ${parsed.data.effectiveDate}`,
                or(
                  sql`${teacherAssignments.endsOn} IS NULL`,
                  sql`${teacherAssignments.endsOn} > ${parsed.data.effectiveDate}`,
                ),
              ),
            );
          if (futureAssignments.length)
            throw Object.assign(new Error('Future assignments exist'), {
              code: 'STAFF_FUTURE_ASSIGNMENTS',
            });
          await transaction
            .update(teacherAssignments)
            .set({ endsOn: parsed.data.effectiveDate })
            .where(
              and(
                eq(teacherAssignments.institutionId, auth.institution!.id),
                eq(teacherAssignments.staffId, record.id),
                lte(teacherAssignments.startsOn, parsed.data.effectiveDate),
                or(
                  sql`${teacherAssignments.endsOn} IS NULL`,
                  sql`${teacherAssignments.endsOn} > ${parsed.data.effectiveDate}`,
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
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'staff.archive',
            resourceType: 'staff',
            resourceId: updated.id,
            metadata: { effectiveDate: parsed.data.effectiveDate },
          });
          return updated;
        });
        sendSuccess(response, archived);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === 'STAFF_NOT_FOUND') {
          sendError(response, 404, code, 'Staff record not found.');
          return;
        }
        if (code === 'STAFF_NOT_ACTIVE') {
          sendError(response, 409, code, 'Only active staff records can be archived.');
          return;
        }
        if (code === 'STAFF_FUTURE_ASSIGNMENTS') {
          sendError(
            response,
            409,
            code,
            'End or cancel future teaching assignments before archiving this staff member.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/teacher-assignments',
    ...requireSchool,
    requirePermission('teacher_assignment.read'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      const staffId =
        request.query.staffId === undefined
          ? undefined
          : z.string().uuid().safeParse(request.query.staffId);
      if (staffId && !staffId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'staffId must be a valid UUID.');
        return;
      }
      try {
        const filters = [eq(teacherAssignments.institutionId, auth.institution!.id)];
        if (staffId?.success) filters.push(eq(teacherAssignments.staffId, staffId.data));
        const rows = await db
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
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/teacher-assignments',
    ...requireSchool,
    requirePermission('teacher_assignment.manage'),
    async (request, response, next) => {
      const parsed = createTeacherAssignmentSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide valid teacher, class, section and assignment dates.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await db.transaction(async (transaction) => {
          const [teacher] = await transaction
            .select({
              id: staff.id,
              userId: staff.userId,
              employmentStatus: staff.employmentStatus,
            })
            .from(staff)
            .where(
              and(eq(staff.institutionId, auth.institution!.id), eq(staff.id, parsed.data.staffId)),
            )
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
          if (
            parsed.data.startsOn < offering.sessionStartsOn ||
            parsed.data.startsOn > offering.sessionEndsOn ||
            (parsed.data.endsOn && parsed.data.endsOn > offering.sessionEndsOn)
          )
            throw Object.assign(new Error('Dates outside session'), {
              code: 'TEACHER_ASSIGNMENT_DATE_OUTSIDE_SESSION',
            });
          if (offering.sectionsEnabled && !parsed.data.sectionOfferingId)
            throw Object.assign(new Error('Section required'), {
              code: 'TEACHER_ASSIGNMENT_SECTION_REQUIRED',
            });
          if (!offering.sectionsEnabled && parsed.data.sectionOfferingId)
            throw Object.assign(new Error('Sections disabled'), {
              code: 'TEACHER_ASSIGNMENT_SECTIONS_DISABLED',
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
              institutionId: auth.institution!.id,
              staffId: teacher.id,
              classOfferingId: offering.id,
              sectionOfferingId: parsed.data.sectionOfferingId ?? null,
              sectionsEnabled: offering.sectionsEnabled,
              startsOn: parsed.data.startsOn,
              endsOn: parsed.data.endsOn,
              createdByUserId: auth.user.id,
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
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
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
        sendSuccess(response, created, 201);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === 'TEACHER_STAFF_NOT_ASSIGNABLE') {
          sendError(
            response,
            422,
            code,
            'Select an active staff record linked to a school user account.',
          );
          return;
        }
        if (
          code === 'CLASS_OFFERING_NOT_FOUND' ||
          code === 'SECTION_OFFERING_NOT_FOUND' ||
          code === '23503'
        ) {
          sendError(
            response,
            404,
            code,
            'The selected class or section was not found in this school.',
          );
          return;
        }
        if (code === 'TEACHER_ASSIGNMENT_DATE_OUTSIDE_SESSION') {
          sendError(response, 422, code, 'Assignment dates must fall within the academic session.');
          return;
        }
        if (
          code === 'TEACHER_ASSIGNMENT_SECTION_REQUIRED' ||
          code === 'TEACHER_ASSIGNMENT_SECTIONS_DISABLED'
        ) {
          sendError(
            response,
            422,
            code,
            code === 'TEACHER_ASSIGNMENT_SECTION_REQUIRED'
              ? 'Select a section for this class.'
              : 'This class does not use sections.',
          );
          return;
        }
        if (code === '23P01') {
          sendError(
            response,
            409,
            'TEACHER_ASSIGNMENT_OVERLAP',
            'This teacher already has an overlapping assignment for the selected class and section.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/teacher-assignments/:assignmentId/end',
    ...requireSchool,
    requirePermission('teacher_assignment.manage'),
    async (request, response, next) => {
      const assignmentId = z.string().uuid().safeParse(request.params.assignmentId);
      const parsed = endTeacherAssignmentSchema.safeParse(request.body);
      if (!assignmentId.success || !parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid assignment ID and end date.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const updated = await db.transaction(async (transaction) => {
          const [assignment] = await transaction
            .select({
              id: teacherAssignments.id,
              startsOn: teacherAssignments.startsOn,
              endsOn: teacherAssignments.endsOn,
            })
            .from(teacherAssignments)
            .where(
              and(
                eq(teacherAssignments.institutionId, auth.institution!.id),
                eq(teacherAssignments.id, assignmentId.data),
              ),
            )
            .for('update')
            .limit(1);
          if (!assignment)
            throw Object.assign(new Error('Assignment not found'), {
              code: 'TEACHER_ASSIGNMENT_NOT_FOUND',
            });
          if (
            parsed.data.endsOn < assignment.startsOn ||
            (assignment.endsOn && parsed.data.endsOn > assignment.endsOn)
          )
            throw Object.assign(new Error('Invalid assignment end date'), {
              code: 'TEACHER_ASSIGNMENT_END_DATE_INVALID',
            });
          const [result] = await transaction
            .update(teacherAssignments)
            .set({ endsOn: parsed.data.endsOn })
            .where(eq(teacherAssignments.id, assignment.id))
            .returning({ id: teacherAssignments.id, endsOn: teacherAssignments.endsOn });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'teacher_assignment.end',
            resourceType: 'teacher_assignment',
            resourceId: assignment.id,
            metadata: { endsOn: result.endsOn },
          });
          return result;
        });
        sendSuccess(response, updated);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === 'TEACHER_ASSIGNMENT_NOT_FOUND') {
          sendError(response, 404, code, 'Teacher assignment not found.');
          return;
        }
        if (code === 'TEACHER_ASSIGNMENT_END_DATE_INVALID') {
          sendError(
            response,
            422,
            code,
            'Assignment end date must be within its current assignment range.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/students',
    ...requireSchool,
    requirePermission('student.create'),
    async (request, response, next) => {
      const parsed = createStudentSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide valid student, enrollment and placement details.',
          parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
        );
        return;
      }

      const auth = (request as AuthenticatedRequest).auth!;
      const input = parsed.data;
      if (input.guardian && !auth.institution!.permissions.includes('guardian.create')) {
        sendError(
          response,
          403,
          'FORBIDDEN',
          'You do not have permission to create guardian records.',
        );
        return;
      }
      try {
        const created = await db.transaction(async (transaction) => {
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
                eq(classOfferings.institutionId, auth.institution!.id),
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
                  eq(sectionOfferings.institutionId, auth.institution!.id),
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
              institutionId: auth.institution!.id,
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
              institutionId: auth.institution!.id,
              studentId: student.id,
              classOfferingId: offering.id,
              schoolClassId: offering.schoolClassId,
              academicSessionId: offering.academicSessionId,
              startsOn: input.placementStartsOn,
              createdByUserId: auth.user.id,
            })
            .returning({ id: studentEnrollments.id, status: studentEnrollments.status });

          const [placement] = await transaction
            .insert(studentPlacements)
            .values({
              institutionId: auth.institution!.id,
              studentEnrollmentId: enrollment.id,
              studentId: student.id,
              classOfferingId: offering.id,
              schoolClassId: offering.schoolClassId,
              academicSessionId: offering.academicSessionId,
              sectionOfferingId: sectionOffering?.id,
              sectionsEnabled: offering.sectionsEnabled,
              startsOn: input.placementStartsOn,
              approvedByUserId: auth.user.id,
            })
            .returning({ id: studentPlacements.id });

          let guardian: { id: string; fullName: string } | undefined;
          if (input.guardian) {
            const [contact] = await transaction
              .insert(guardianContacts)
              .values({
                institutionId: auth.institution!.id,
                fullName: input.guardian.fullName,
                phone: input.guardian.phone,
                email: input.guardian.email,
              })
              .returning({ id: guardianContacts.id, fullName: guardianContacts.fullName });
            await transaction.insert(guardianRelationships).values({
              institutionId: auth.institution!.id,
              studentId: student.id,
              guardianContactId: contact.id,
              relationship: input.guardian.relationship,
              isPrimary: true,
            });
            guardian = contact;
          }

          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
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

        sendSuccess(response, created, 201);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === '23505') {
          sendError(
            response,
            409,
            'STUDENT_CONFLICT',
            'The admission number or enrollment already exists in this school.',
          );
          return;
        }
        if (
          code === 'CLASS_OFFERING_NOT_FOUND' ||
          code === 'SECTION_OFFERING_NOT_FOUND' ||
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
        if (code === 'ACADEMIC_SESSION_CLOSED') {
          sendError(
            response,
            409,
            code,
            'Students cannot be enrolled into a completed or archived academic session.',
          );
          return;
        }
        if (code === 'DATE_OUTSIDE_ACADEMIC_SESSION') {
          sendError(
            response,
            422,
            code,
            'Admission and placement dates must fall within the selected academic session.',
          );
          return;
        }
        if (code === 'SECTION_REQUIRED' || code === 'SECTIONS_DISABLED') {
          sendError(
            response,
            422,
            code,
            code === 'SECTION_REQUIRED'
              ? 'Select a section for this class.'
              : 'This class does not use sections.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/students',
    ...requireSchool,
    requirePermission('student.read'),
    async (request, response, next) => {
      const parsed = listQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Invalid student search or pagination filters.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      const { q, academicSessionId, classOfferingId, status, page, pageSize } = parsed.data;
      try {
        const filters = [eq(students.institutionId, auth.institution!.id)];
        if (status) filters.push(eq(students.status, status));
        if (q)
          filters.push(
            or(ilike(students.fullName, `%${q}%`), ilike(students.admissionNumber, `%${q}%`))!,
          );
        if (academicSessionId)
          filters.push(eq(studentEnrollments.academicSessionId, academicSessionId));
        if (classOfferingId) filters.push(eq(studentEnrollments.classOfferingId, classOfferingId));

        const rows = await db
          .select({
            id: students.id,
            admissionNumber: students.admissionNumber,
            fullName: students.fullName,
            dateOfBirth: students.dateOfBirth,
            admissionDate: students.admissionDate,
            status: students.status,
            enrollmentId: studentEnrollments.id,
            academicSessionId: studentEnrollments.academicSessionId,
            classOfferingId: studentEnrollments.classOfferingId,
            schoolClassId: studentEnrollments.schoolClassId,
            className: schoolClasses.name,
            enrollmentStatus: studentEnrollments.status,
            sectionOfferingId: studentPlacements.sectionOfferingId,
            sectionLabel: sectionOfferings.label,
          })
          .from(students)
          .leftJoin(
            studentEnrollments,
            and(
              eq(studentEnrollments.institutionId, students.institutionId),
              eq(studentEnrollments.studentId, students.id),
              ...(academicSessionId
                ? [eq(studentEnrollments.academicSessionId, academicSessionId)]
                : []),
              ...(classOfferingId ? [eq(studentEnrollments.classOfferingId, classOfferingId)] : []),
            ),
          )
          .leftJoin(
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
              sql`${studentPlacements.endsOn} IS NULL`,
            ),
          )
          .leftJoin(
            sectionOfferings,
            and(
              eq(sectionOfferings.institutionId, studentPlacements.institutionId),
              eq(sectionOfferings.id, studentPlacements.sectionOfferingId),
            ),
          )
          .where(and(...filters))
          .orderBy(asc(students.fullName), asc(students.id))
          .limit(pageSize)
          .offset((page - 1) * pageSize);

        const [{ count }] = await db
          .select({ count: sql<number>`count(distinct ${students.id})::int` })
          .from(students)
          .leftJoin(
            studentEnrollments,
            and(
              eq(studentEnrollments.institutionId, students.institutionId),
              eq(studentEnrollments.studentId, students.id),
              ...(academicSessionId
                ? [eq(studentEnrollments.academicSessionId, academicSessionId)]
                : []),
              ...(classOfferingId ? [eq(studentEnrollments.classOfferingId, classOfferingId)] : []),
            ),
          )
          .where(and(...filters));

        sendSuccess(response, rows, 200, {
          page,
          pageSize,
          total: count,
          totalPages: Math.ceil(count / pageSize),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/students/:studentId',
    ...requireSchool,
    requirePermission('student.read'),
    async (request, response, next) => {
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      if (!studentId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'studentId must be a valid UUID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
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
          .where(
            and(eq(students.institutionId, auth.institution!.id), eq(students.id, studentId.data)),
          )
          .limit(1);
        if (!student) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }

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
              eq(studentEnrollments.institutionId, auth.institution!.id),
              eq(studentEnrollments.studentId, student.id),
            ),
          )
          .orderBy(desc(studentEnrollments.startsOn), desc(studentPlacements.startsOn));

        const guardians = auth.institution!.permissions.includes('guardian.read')
          ? await db
              .select({
                relationshipId: guardianRelationships.id,
                relationship: guardianRelationships.relationship,
                isPrimary: guardianRelationships.isPrimary,
                verifiedAt: guardianRelationships.verifiedAt,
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
                  eq(guardianRelationships.institutionId, auth.institution!.id),
                  eq(guardianRelationships.studentId, student.id),
                ),
              )
              .orderBy(desc(guardianRelationships.isPrimary), asc(guardianContacts.fullName))
          : [];

        sendSuccess(response, { ...student, enrollments, guardians });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/students/:studentId/guardians',
    ...requireSchool,
    requirePermission('guardian.read'),
    async (request, response, next) => {
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      if (!studentId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'studentId must be a valid UUID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const [student] = await db
          .select({ id: students.id })
          .from(students)
          .where(
            and(eq(students.institutionId, auth.institution!.id), eq(students.id, studentId.data)),
          )
          .limit(1);
        if (!student) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        const guardians = await db
          .select({
            relationshipId: guardianRelationships.id,
            relationship: guardianRelationships.relationship,
            isPrimary: guardianRelationships.isPrimary,
            verifiedAt: guardianRelationships.verifiedAt,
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
              eq(guardianRelationships.institutionId, auth.institution!.id),
              eq(guardianRelationships.studentId, student.id),
            ),
          )
          .orderBy(desc(guardianRelationships.isPrimary), asc(guardianContacts.fullName));
        sendSuccess(response, guardians);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/students/:studentId/guardians',
    ...requireSchool,
    requirePermission('guardian.create'),
    async (request, response, next) => {
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      const parsed = attachGuardianSchema.safeParse(request.body);
      if (!studentId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid student ID and guardian details.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const guardian = await db.transaction(async (transaction) => {
          const [student] = await transaction
            .select({ id: students.id })
            .from(students)
            .where(
              and(
                eq(students.institutionId, auth.institution!.id),
                eq(students.id, studentId.data),
              ),
            )
            .for('update')
            .limit(1);
          if (!student) return undefined;

          if (parsed.data.isPrimary) {
            await transaction
              .update(guardianRelationships)
              .set({ isPrimary: false })
              .where(
                and(
                  eq(guardianRelationships.institutionId, auth.institution!.id),
                  eq(guardianRelationships.studentId, student.id),
                  eq(guardianRelationships.isPrimary, true),
                ),
              );
          }

          const [contact] = await transaction
            .insert(guardianContacts)
            .values({
              institutionId: auth.institution!.id,
              fullName: parsed.data.fullName,
              phone: parsed.data.phone,
              email: parsed.data.email,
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
              institutionId: auth.institution!.id,
              studentId: student.id,
              guardianContactId: contact.id,
              relationship: parsed.data.relationship,
              isPrimary: parsed.data.isPrimary,
            })
            .returning({
              id: guardianRelationships.id,
              relationship: guardianRelationships.relationship,
              isPrimary: guardianRelationships.isPrimary,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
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
        if (!guardian) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        sendSuccess(response, guardian, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/students/:studentId',
    ...requireSchool,
    requirePermission('student.update'),
    async (request, response, next) => {
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      const parsed = updateStudentSchema.safeParse(request.body);
      if (!studentId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid student ID and at least one valid field.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const updated = await db.transaction(async (transaction) => {
          const [student] = await transaction
            .update(students)
            .set({
              ...parsed.data,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(students.institutionId, auth.institution!.id),
                eq(students.id, studentId.data),
              ),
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
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'student.update',
            resourceType: 'student',
            resourceId: student.id,
            metadata: { changedFields: Object.keys(parsed.data) },
          });
          return student;
        });
        if (!updated) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        sendSuccess(response, updated);
      } catch (error) {
        if (databaseCode(error) === '23505') {
          sendError(
            response,
            409,
            'ADMISSION_NUMBER_CONFLICT',
            'This admission number is already in use by another student in this school.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/students/:studentId/archive',
    ...requireSchool,
    requirePermission('student.archive'),
    async (request, response, next) => {
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      const parsed = archiveStudentSchema.safeParse(request.body);
      if (!studentId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid student ID and archive effective date.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const archived = await db.transaction(async (transaction) => {
          const [student] = await transaction
            .select({ id: students.id, fullName: students.fullName, status: students.status })
            .from(students)
            .where(
              and(
                eq(students.institutionId, auth.institution!.id),
                eq(students.id, studentId.data),
              ),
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
                eq(studentEnrollments.institutionId, auth.institution!.id),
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
                eq(studentPlacements.institutionId, auth.institution!.id),
                eq(studentPlacements.studentId, student.id),
                sql`${studentPlacements.endsOn} IS NULL`,
              ),
            )
            .for('update');
          if (
            activeEnrollments.some(
              (enrollment) => parsed.data.effectiveDate < enrollment.startsOn,
            ) ||
            currentPlacements.some((placement) => parsed.data.effectiveDate < placement.startsOn)
          ) {
            throw Object.assign(new Error('Archive date precedes active enrollment or placement'), {
              code: 'ARCHIVE_DATE_BEFORE_ENROLLMENT',
            });
          }

          await transaction
            .update(studentEnrollments)
            .set({ status: 'withdrawn', endsOn: parsed.data.effectiveDate })
            .where(
              and(
                eq(studentEnrollments.institutionId, auth.institution!.id),
                eq(studentEnrollments.studentId, student.id),
                eq(studentEnrollments.status, 'active'),
                sql`${studentEnrollments.endsOn} IS NULL`,
              ),
            );
          await transaction
            .update(studentPlacements)
            .set({ endsOn: parsed.data.effectiveDate })
            .where(
              and(
                eq(studentPlacements.institutionId, auth.institution!.id),
                eq(studentPlacements.studentId, student.id),
                sql`${studentPlacements.endsOn} IS NULL`,
              ),
            );

          const [updated] = await transaction
            .update(students)
            .set({ status: 'inactive', updatedAt: new Date() })
            .where(
              and(eq(students.institutionId, auth.institution!.id), eq(students.id, student.id)),
            )
            .returning({ id: students.id, fullName: students.fullName, status: students.status });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'student.archive',
            resourceType: 'student',
            resourceId: student.id,
            metadata: {
              status: updated.status,
              effectiveDate: parsed.data.effectiveDate,
              closedEnrollmentCount: activeEnrollments.length,
            },
          });
          return updated;
        });
        if (!archived) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        sendSuccess(response, archived);
      } catch (error) {
        if ((error as { code?: string }).code === 'STUDENT_NOT_ACTIVE') {
          sendError(response, 409, 'STUDENT_NOT_ACTIVE', 'This student is already inactive.');
          return;
        }
        if ((error as { code?: string }).code === 'ARCHIVE_DATE_BEFORE_ENROLLMENT') {
          sendError(
            response,
            422,
            'ARCHIVE_DATE_BEFORE_ENROLLMENT',
            'The archive effective date cannot be earlier than an active enrollment start date.',
          );
          return;
        }
        next(error);
      }
    },
  );

  return router;
}
