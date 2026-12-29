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
import { peopleRepository } from './repository.js';
import type { PeopleRepository } from './types.js';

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
    expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.admissionNumber !== undefined ||
      value.fullName !== undefined ||
      value.dateOfBirth !== undefined,
    { message: 'Provide at least one student field to update.' },
  );

const promoteStudentSchema = z
  .object({
    targetClassOfferingId: z.string().uuid(),
    sectionOfferingId: z.string().uuid().optional(),
  })
  .strict();
const transferRequestSchema = z
  .object({
    requestedSectionOfferingId: z.string().uuid(),
    requestReason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
const approveTransferSchema = z
  .object({ effectiveDate: dateSchema, decisionReason: z.string().trim().max(500).optional() })
  .strict();
const rejectTransferSchema = z
  .object({ decisionReason: z.string().trim().max(500).optional() })
  .strict();
const transferListSchema = z
  .object({ status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).default('pending') })
  .strict();
const archiveStaffSchema = z.object({ effectiveDate: dateSchema }).strict();
const archiveStudentSchema = z
  .object({
    effectiveDate: dateSchema,
    reason: z.enum([
      'family_relocation',
      'another_school',
      'family_decision',
      'financial_difficulty',
      'disciplinary_withdrawal',
      'other',
    ]),
    otherReason: z.string().trim().min(3).max(500).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.reason === 'other' && !value.otherReason) {
      context.addIssue({
        code: 'custom',
        path: ['otherReason'],
        message: 'Explain the other withdrawal reason.',
      });
    }
    if (value.reason !== 'other' && value.otherReason !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['otherReason'],
        message: 'otherReason is only allowed when reason is other.',
      });
    }
  });
const guardianVerificationSchema = z
  .object({
    verificationMethod: z.enum([
      'in_person',
      'school_record',
      'document_sighted',
      'phone_confirmation',
      'other_approved_process',
    ]),
  })
  .strict();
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
const cancelTeacherAssignmentSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .strict();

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

function institutionLocalDate(timeZone: string, instant = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function sendLifecycleError(response: Parameters<typeof sendError>[0], error: unknown): boolean {
  const code = databaseCode(error) ?? (error as { code?: string }).code;
  const message =
    error instanceof Error ? error.message : 'The student lifecycle operation failed.';
  const conflictCodes = [
    'STUDENT_NOT_ACTIVE',
    'CURRENT_ENROLLMENT_NOT_FOUND',
    'MULTIPLE_ACTIVE_ENROLLMENTS',
    'PROMOTION_SESSION_UNAVAILABLE',
    'PROMOTION_PROGRESSION_UNAVAILABLE',
    'PROMOTION_OFFERING_UNAVAILABLE',
    'PROMOTION_SECTIONS_UNAVAILABLE',
    'PROMOTION_OFFERING_INVALID',
    'STUDENT_ALREADY_ENROLLED_IN_SESSION',
    'CURRENT_PLACEMENT_INVALID',
    'CURRENT_SECTION_PLACEMENT_NOT_FOUND',
    'TEACHER_NOT_ASSIGNED_TO_STUDENT',
    'TRANSFER_REQUEST_ALREADY_PENDING',
    'TRANSFER_REQUEST_NOT_PENDING',
    'TRANSFER_REQUEST_STALE',
    'TRANSFER_SESSION_CLOSED',
    'TRANSFER_ATTENDANCE_CONFLICT',
    'WITHDRAWAL_AFTER_RECORDED_ATTENDANCE',
  ];
  const validationCodes = [
    'SECTION_REQUIRED',
    'SECTIONS_DISABLED',
    'TRANSFER_DESTINATION_INVALID',
    'TRANSFER_DESTINATION_UNCHANGED',
    'TRANSFER_EFFECTIVE_DATE_REQUIRED',
    'TRANSFER_EFFECTIVE_DATE_IN_PAST',
    'TRANSFER_EFFECTIVE_DATE_INVALID',
  ];
  const notFoundCodes = ['SECTION_OFFERING_NOT_FOUND'];
  if (code && conflictCodes.includes(code)) {
    sendError(response, 409, code, message);
    return true;
  }
  if (code && validationCodes.includes(code)) {
    sendError(response, 422, code, message);
    return true;
  }
  if (code && notFoundCodes.includes(code)) {
    sendError(response, 404, code, message);
    return true;
  }
  return false;
}

function databaseCode(error: unknown): string | undefined {
  const failure = error as {
    code?: string;
    cause?: { code?: string; constraint?: string };
    constraint?: string;
  };
  return failure.code ?? failure.cause?.code;
}

export function createPeopleRouter(
  repository: PeopleRepository = peopleRepository,
  authRepo: AuthRepository = authRepository,
): Router {
  const router = Router();
  const requireSchool = [createRequireSession(authRepo), createRequireInstitution(authRepo)];

  router.get(
    '/available-staff-users',
    ...requireSchool,
    requirePermission('staff.create'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const rows = await repository.listAvailableStaffUsers(auth.institution!.id);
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
        const rows = await repository.listStaff(auth.institution!.id);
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
        const created = await repository.createStaff({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          ...parsed.data,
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
        const updated = await repository.updateStaff({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          staffId: staffId.data,
          ...parsed.data,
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
      const parsed = archiveStaffSchema.safeParse(request.body);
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
        const archived = await repository.archiveStaff({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          staffId: staffId.data,
          effectiveDate: parsed.data.effectiveDate,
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
        if (code === 'STAFF_OWNER_SEAT_ARCHIVE_BLOCKED') {
          sendError(
            response,
            409,
            code,
            'A staff member holding an active School Owner seat must be handled through an explicit membership action.',
          );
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
        const rows = await repository.listTeacherAssignments(
          auth.institution!.id,
          staffId?.success ? staffId.data : undefined,
        );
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
        const created = await repository.createTeacherAssignment({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          ...parsed.data,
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
        const updated = await repository.endTeacherAssignment({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          assignmentId: assignmentId.data,
          endsOn: parsed.data.endsOn,
        });
        sendSuccess(response, updated);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === 'TEACHER_ASSIGNMENT_NOT_FOUND') {
          sendError(response, 404, code, 'Teacher assignment not found.');
          return;
        }
        if (code === 'TEACHER_ASSIGNMENT_ALREADY_CANCELLED') {
          sendError(response, 409, code, 'A cancelled assignment cannot be ended.');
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
    '/teacher-assignments/:assignmentId/cancel',
    ...requireSchool,
    requirePermission('teacher_assignment.manage'),
    async (request, response, next) => {
      const assignmentId = z.string().uuid().safeParse(request.params.assignmentId);
      const parsed = cancelTeacherAssignmentSchema.safeParse(request.body);
      if (!assignmentId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid assignment ID and a cancellation reason of at least 3 characters.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const cancelled = await repository.cancelTeacherAssignment({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          assignmentId: assignmentId.data,
          reason: parsed.data.reason,
        });
        sendSuccess(response, cancelled);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === 'TEACHER_ASSIGNMENT_NOT_FOUND') {
          sendError(response, 404, code, 'Teacher assignment not found.');
          return;
        }
        if (code === 'TEACHER_ASSIGNMENT_ALREADY_CANCELLED') {
          sendError(response, 409, code, 'This teaching assignment has already been cancelled.');
          return;
        }
        if (code === 'TEACHER_ASSIGNMENT_NOT_UPCOMING') {
          sendError(
            response,
            409,
            code,
            'Only upcoming assignments can be cancelled. End an active assignment instead.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/teacher-assignments/:assignmentId/archive',
    ...requireSchool,
    requirePermission('teacher_assignment.manage'),
    async (request, response, next) => {
      const assignmentId = z.string().uuid().safeParse(request.params.assignmentId);
      if (!assignmentId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid assignment ID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const archived = await repository.archiveTeacherAssignment({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          assignmentId: assignmentId.data,
        });
        sendSuccess(response, archived);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === 'TEACHER_ASSIGNMENT_NOT_FOUND') {
          sendError(response, 404, code, 'Teacher assignment not found.');
          return;
        }
        if (code === 'TEACHER_ASSIGNMENT_ALREADY_ARCHIVED') {
          sendError(response, 409, code, 'This teaching assignment has already been archived.');
          return;
        }
        if (code === 'TEACHER_ASSIGNMENT_NOT_HISTORICAL') {
          sendError(response, 409, code, 'Only ended or cancelled assignments can be archived.');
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
        const created = await repository.createStudent({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          ...input,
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
            'The placement start date must fall within the selected academic session.',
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
        const { rows, total } = await repository.listStudents({
          institutionId: auth.institution!.id,
          q,
          academicSessionId,
          classOfferingId,
          status,
          page,
          pageSize,
        });

        sendSuccess(response, rows, 200, {
          page,
          pageSize,
          total,
          totalPages: Math.ceil(total / pageSize),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get('/students/:studentId', ...requireSchool, async (request, response, next) => {
    const studentId = z.string().uuid().safeParse(request.params.studentId);
    if (!studentId.success) {
      sendError(response, 400, 'VALIDATION_ERROR', 'studentId must be a valid UUID.');
      return;
    }
    const auth = (request as AuthenticatedRequest).auth!;
    try {
      const permissions = auth.institution!.permissions;
      if (!permissions.includes('student.read')) {
        if (
          !permissions.includes('student.read.assigned_class') ||
          !auth.institution!.roles.includes('teacher')
        ) {
          sendError(response, 403, 'FORBIDDEN', 'You do not have permission to read this student.');
          return;
        }
        const assigned = await repository.canTeacherAccessStudent(
          auth.institution!.id,
          auth.user.id,
          studentId.data,
          institutionLocalDate(auth.institution!.timezone),
        );
        if (!assigned) {
          sendError(
            response,
            404,
            'STUDENT_NOT_FOUND',
            'Student not found in your assigned classes.',
          );
          return;
        }
      }
      const detail = await repository.getStudentDetail(
        auth.institution!.id,
        studentId.data,
        auth.institution!.permissions.includes('guardian.read'),
      );
      if (!detail) {
        sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
        return;
      }

      const visibleDetail = permissions.includes('student.read')
        ? detail
        : {
            ...detail,
            enrollments: detail.enrollments.filter(
              (enrollment) => enrollment.status === 'active' && !enrollment.endsOn,
            ),
          };
      sendSuccess(response, visibleDetail);
    } catch (error) {
      next(error);
    }
  });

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
        const guardians = await repository.listStudentGuardians(
          auth.institution!.id,
          studentId.data,
        );
        if (!guardians) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        sendSuccess(response, guardians);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/students/:studentId/guardians/:relationshipId/verify',
    ...requireSchool,
    requirePermission('guardian.update'),
    async (request, response, next) => {
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      const relationshipId = z.string().uuid().safeParse(request.params.relationshipId);
      const parsed = guardianVerificationSchema.safeParse(request.body);
      if (!studentId.success || !relationshipId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide valid student and guardian relationship IDs and a verification method.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const result = await repository.verifyGuardianRelationship({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          studentId: studentId.data,
          relationshipId: relationshipId.data,
          verificationMethod: parsed.data.verificationMethod,
        });
        if (!result) {
          sendError(
            response,
            404,
            'GUARDIAN_RELATIONSHIP_NOT_FOUND',
            'Guardian relationship not found in this school.',
          );
          return;
        }
        sendSuccess(response, result);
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
        const guardian = await repository.attachGuardian({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          studentId: studentId.data,
          ...parsed.data,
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
        const updated = await repository.updateStudent({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          studentId: studentId.data,
          ...parsed.data,
        });
        if (!updated) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        sendSuccess(response, updated);
      } catch (error) {
        const code = databaseCode(error) ?? (error as { code?: string }).code;
        if (code === '23505') {
          sendError(
            response,
            409,
            'ADMISSION_NUMBER_CONFLICT',
            'This admission number is already in use by another student in this school.',
          );
          return;
        }
        if (code === 'STUDENT_UPDATE_CONFLICT') {
          sendError(
            response,
            409,
            'STUDENT_UPDATE_CONFLICT',
            'This student record changed after it was loaded. Refresh it before saving again.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/students/:studentId/promotion-preview',
    ...requireSchool,
    requirePermission('student.create'),
    async (request, response, next) => {
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      if (!studentId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'studentId must be a valid UUID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const preview = await repository.getPromotionPreview(auth.institution!.id, studentId.data);
        if (!preview) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        sendSuccess(response, preview);
      } catch (error) {
        if (sendLifecycleError(response, error)) return;
        next(error);
      }
    },
  );

  router.post(
    '/students/:studentId/promote',
    ...requireSchool,
    requirePermission('student.create'),
    async (request, response, next) => {
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      const parsed = promoteStudentSchema.safeParse(request.body);
      if (!studentId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid student ID and target class offering.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const promoted = await repository.promoteStudent({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          studentId: studentId.data,
          ...parsed.data,
        });
        if (!promoted) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        sendSuccess(response, promoted, 201);
      } catch (error) {
        if (sendLifecycleError(response, error)) return;
        next(error);
      }
    },
  );

  router.post(
    '/students/:studentId/transfer-requests',
    ...requireSchool,
    requirePermission('student.transfer.request'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      if (!auth.institution!.roles.includes('teacher')) {
        sendError(response, 403, 'FORBIDDEN', 'Only a Teacher may request a section transfer.');
        return;
      }
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      const parsed = transferRequestSchema.safeParse(request.body);
      if (!studentId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid student ID and destination section.',
        );
        return;
      }
      try {
        const created = await repository.requestSectionTransfer({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          studentId: studentId.data,
          ...parsed.data,
          requestedOn: institutionLocalDate(auth.institution!.timezone),
        });
        if (!created) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        sendSuccess(response, created, 201);
      } catch (error) {
        if (sendLifecycleError(response, error)) return;
        next(error);
      }
    },
  );

  router.get(
    '/transfer-requests',
    ...requireSchool,
    requirePermission('student.transfer.decide'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      if (!auth.institution!.roles.includes('principal')) {
        sendError(response, 403, 'FORBIDDEN', 'Only the Principal may review transfer requests.');
        return;
      }
      const parsed = transferListSchema.safeParse(request.query);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid transfer request status.');
        return;
      }
      try {
        const rows = await repository.listSectionTransferRequests(
          auth.institution!.id,
          parsed.data.status,
        );
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/transfer-requests/:requestId/approve',
    ...requireSchool,
    requirePermission('student.transfer.decide'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      if (!auth.institution!.roles.includes('principal')) {
        sendError(response, 403, 'FORBIDDEN', 'Only the Principal may approve transfer requests.');
        return;
      }
      const requestId = z.string().uuid().safeParse(request.params.requestId);
      const parsed = approveTransferSchema.safeParse(request.body);
      if (!requestId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid transfer request and explicit effective date.',
        );
        return;
      }
      try {
        const decided = await repository.decideSectionTransfer({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          requestId: requestId.data,
          decision: 'approved',
          ...parsed.data,
          decidedOn: institutionLocalDate(auth.institution!.timezone),
        });
        if (!decided) {
          sendError(
            response,
            404,
            'TRANSFER_REQUEST_NOT_FOUND',
            'Transfer request not found in this school.',
          );
          return;
        }
        sendSuccess(response, decided);
      } catch (error) {
        if (sendLifecycleError(response, error)) return;
        next(error);
      }
    },
  );

  router.post(
    '/transfer-requests/:requestId/reject',
    ...requireSchool,
    requirePermission('student.transfer.decide'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      if (!auth.institution!.roles.includes('principal')) {
        sendError(response, 403, 'FORBIDDEN', 'Only the Principal may reject transfer requests.');
        return;
      }
      const requestId = z.string().uuid().safeParse(request.params.requestId);
      const parsed = rejectTransferSchema.safeParse(request.body);
      if (!requestId.success || !parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid transfer request decision.');
        return;
      }
      try {
        const decided = await repository.decideSectionTransfer({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          requestId: requestId.data,
          decision: 'rejected',
          ...parsed.data,
          decidedOn: institutionLocalDate(auth.institution!.timezone),
        });
        if (!decided) {
          sendError(
            response,
            404,
            'TRANSFER_REQUEST_NOT_FOUND',
            'Transfer request not found in this school.',
          );
          return;
        }
        sendSuccess(response, decided);
      } catch (error) {
        if (sendLifecycleError(response, error)) return;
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
          'Provide a valid student ID, effective date and required withdrawal reason.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const archived = await repository.archiveStudent({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          studentId: studentId.data,
          ...parsed.data,
        });
        if (!archived) {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        sendSuccess(response, archived);
      } catch (error) {
        if ((error as { code?: string }).code === 'STUDENT_NOT_ACTIVE') {
          sendError(
            response,
            409,
            'STUDENT_NOT_ACTIVE',
            'This student is already inactive or withdrawn.',
          );
          return;
        }
        if ((error as { code?: string }).code === 'ARCHIVE_DATE_BEFORE_ENROLLMENT') {
          sendError(
            response,
            422,
            'ARCHIVE_DATE_BEFORE_ENROLLMENT',
            'The withdrawal date cannot be earlier than an active enrollment or placement start date.',
          );
          return;
        }
        if ((error as { code?: string }).code === 'WITHDRAWAL_AFTER_RECORDED_ATTENDANCE') {
          sendError(
            response,
            409,
            'WITHDRAWAL_AFTER_RECORDED_ATTENDANCE',
            'Attendance is already recorded after the proposed last active day. Correct the attendance record before withdrawing the student.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/invitations',
    ...requireSchool,
    requirePermission('membership.invite'),
    async (request, response, next) => {
      const schema = z
        .object({
          invitedEmail: z.string().trim().email().max(254),
          intendedRole: z.enum(['principal', 'school_administrator', 'accountant', 'teacher']),
        })
        .strict();
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid invitedEmail and non-owner staff role.',
        );
        return;
      }
      if (!repository.inviteStaffMember) {
        sendError(response, 503, 'INVITATION_UNAVAILABLE', 'Staff invitation is unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      const actorRoles = auth.institution!.roles;
      const canInviteRole =
        actorRoles.includes('school_owner') ||
        (actorRoles.includes('principal') && parsed.data.intendedRole !== 'principal');
      if (!canInviteRole) {
        sendError(
          response,
          403,
          'FORBIDDEN',
          'Your school role cannot invite this membership role.',
        );
        return;
      }
      try {
        const { randomUUID } = await import('node:crypto');
        const { env } = await import('../../config/env.js');
        const { createInvitationToken, hashInvitationToken } =
          await import('../auth/invitations.js');
        const { encryptWithKeyRing } = await import('../platform/crypto.js');
        const invitationId = randomUUID();
        const rawToken = createInvitationToken();
        const inviteUrl = new URL('/accept-invitation', env.CLIENT_URL);
        inviteUrl.searchParams.set('token', rawToken);
        const encryptedOutbox = encryptWithKeyRing(
          JSON.stringify({
            inviteUrl: inviteUrl.toString(),
            institutionName: auth.institution!.name,
          }),
          `outbox:${invitationId}`,
          'OUTBOX_ENCRYPTION_KEYS_JSON',
        );
        const created = await repository.inviteStaffMember({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          invitedEmail: parsed.data.invitedEmail,
          intendedRole: parsed.data.intendedRole,
          invitationId,
          tokenHash: hashInvitationToken(rawToken),
          encryptedOutbox,
          providerIdempotencyKey: `schoovanta-staff-invite-${invitationId}`,
          now: new Date(),
        });
        sendSuccess(response, created, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/invitations',
    ...requireSchool,
    requirePermission('membership.read'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        if (!repository.listStaffInvitations) {
          sendError(
            response,
            503,
            'INVITATION_UNAVAILABLE',
            'Staff invitation listing is unavailable.',
          );
          return;
        }
        const rows = await repository.listStaffInvitations(auth.institution!.id, new Date());
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/invitations/:invitationId/revoke',
    ...requireSchool,
    requirePermission('membership.invite'),
    async (request, response, next) => {
      const invitationId = z.string().uuid().safeParse(request.params.invitationId);
      if (!invitationId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid invitation ID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        if (!repository.listStaffInvitations || !repository.revokeStaffInvitation) {
          sendError(
            response,
            503,
            'INVITATION_UNAVAILABLE',
            'Invitation revocation is unavailable.',
          );
          return;
        }
        const invitation = (
          await repository.listStaffInvitations(auth.institution!.id, new Date())
        ).find((row) => row.id === invitationId.data);
        if (!invitation) {
          sendError(response, 404, 'INVITATION_NOT_FOUND', 'Invitation not found.');
          return;
        }
        const roles = auth.institution!.roles;
        if (
          !roles.includes('school_owner') &&
          !(roles.includes('principal') && invitation.intendedRole !== 'principal')
        ) {
          sendError(response, 403, 'FORBIDDEN', 'Your school role cannot revoke this invitation.');
          return;
        }
        const result = await repository.revokeStaffInvitation({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          invitationId: invitationId.data,
          now: new Date(),
        });
        if (result !== 'revoked') {
          sendError(
            response,
            result === 'not_found' ? 404 : 409,
            result === 'not_found' ? 'INVITATION_NOT_FOUND' : 'INVITATION_NOT_PENDING',
            'Only a pending invitation can be revoked.',
          );
          return;
        }
        sendSuccess(response, { invitationId: invitationId.data, status: 'revoked' });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/invitations/:invitationId/reissue',
    ...requireSchool,
    requirePermission('membership.invite'),
    async (request, response, next) => {
      const invitationId = z.string().uuid().safeParse(request.params.invitationId);
      if (!invitationId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid invitation ID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        if (!repository.listStaffInvitations || !repository.reissueStaffInvitation) {
          sendError(response, 503, 'INVITATION_UNAVAILABLE', 'Invitation reissue is unavailable.');
          return;
        }
        const invitation = (
          await repository.listStaffInvitations(auth.institution!.id, new Date())
        ).find((row) => row.id === invitationId.data);
        if (!invitation) {
          sendError(response, 404, 'INVITATION_NOT_FOUND', 'Invitation not found.');
          return;
        }
        const roles = auth.institution!.roles;
        if (
          !roles.includes('school_owner') &&
          !(roles.includes('principal') && invitation.intendedRole !== 'principal')
        ) {
          sendError(response, 403, 'FORBIDDEN', 'Your school role cannot reissue this invitation.');
          return;
        }
        const { randomUUID } = await import('node:crypto');
        const { env } = await import('../../config/env.js');
        const { createInvitationToken, hashInvitationToken } =
          await import('../auth/invitations.js');
        const { encryptWithKeyRing } = await import('../platform/crypto.js');
        const newInvitationId = randomUUID();
        const rawToken = createInvitationToken();
        const inviteUrl = new URL('/accept-invitation', env.CLIENT_URL);
        inviteUrl.searchParams.set('token', rawToken);
        const encryptedOutbox = encryptWithKeyRing(
          JSON.stringify({
            inviteUrl: inviteUrl.toString(),
            institutionName: auth.institution!.name,
          }),
          `outbox:${newInvitationId}`,
          'OUTBOX_ENCRYPTION_KEYS_JSON',
        );
        const result = await repository.reissueStaffInvitation({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          invitationId: invitationId.data,
          newInvitationId,
          tokenHash: hashInvitationToken(rawToken),
          encryptedOutbox,
          providerIdempotencyKey: `schoovanta-staff-invite-${newInvitationId}`,
          now: new Date(),
        });
        if (!result.ok) {
          const code =
            result.reason === 'not_found'
              ? 'INVITATION_NOT_FOUND'
              : result.reason === 'accepted'
                ? 'INVITATION_ALREADY_ACCEPTED'
                : 'INVITATION_ALREADY_PENDING';
          sendError(
            response,
            result.reason === 'not_found' ? 404 : 409,
            code,
            'Invitation cannot be reissued.',
          );
          return;
        }
        sendSuccess(response, { invitationId: result.invitationId }, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
