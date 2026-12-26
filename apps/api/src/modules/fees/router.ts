import { Router } from 'express';
import { z } from 'zod';
import { sendError, sendSuccess } from '../../http/responses.js';
import {
  createRequireInstitution,
  createRequireSession,
  requireAnyPermission,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth/middleware.js';
import { authRepository } from '../auth/repository.js';
import type { AuthRepository } from '../auth/types.js';
import { feesRepository } from './repository.js';
import type { FeesRepository } from './types.js';

const createCategorySchema = z
  .object({ code: z.string().trim().min(1).max(60), name: z.string().trim().min(2).max(120) })
  .strict();

const createChargeSchema = z
  .object({
    studentId: z.string().uuid(),
    academicSessionId: z.string().uuid(),
    feeCategoryId: z.string().uuid(),
    title: z.string().trim().min(2).max(160),
    amountPaise: z.number().int().min(1).max(2_000_000_000),
    dueDate: z.iso.date().optional(),
  })
  .strict();

const recordPaymentSchema = z
  .object({
    feeRecordId: z.string().uuid(),
    studentId: z.string().uuid().optional(),
    academicSessionId: z.string().uuid().optional(),
    paymentMethodId: z.string().uuid(),
    amountPaise: z.number().int().min(1).max(2_000_000_000),
    paidOn: z.iso.date(),
    idempotencyKey: z.string().trim().min(8).max(128),
    externalReference: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export function createFeesRouter(
  repository: FeesRepository = feesRepository,
  authRepo: AuthRepository = authRepository,
): Router {
  const router = Router();
  const requireSchool = [createRequireSession(authRepo), createRequireInstitution(authRepo)];

  router.get(
    '/categories',
    ...requireSchool,
    requirePermission('fee_plan.read'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        sendSuccess(response, await repository.listCategories(auth.institution!.id));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/categories',
    ...requireSchool,
    requirePermission('fee_plan.manage'),
    async (request, response, next) => {
      const parsed = createCategorySchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid category code and name.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await repository.createCategory({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          ...parsed.data,
        });
        sendSuccess(response, created, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/payment-methods',
    ...requireSchool,
    requirePermission('fee_plan.read'),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        sendSuccess(response, await repository.listPaymentMethods(auth.institution!.id));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/payment-methods',
    ...requireSchool,
    requirePermission('fee_plan.manage'),
    async (request, response, next) => {
      const parsed = createCategorySchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid payment method code and name.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await repository.createPaymentMethod({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          ...parsed.data,
        });
        sendSuccess(response, created, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/charges',
    ...requireSchool,
    requirePermission('fee_charge.post'),
    async (request, response, next) => {
      const parsed = createChargeSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide valid fee charge details.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const created = await repository.createCharge({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          ...parsed.data,
        });
        sendSuccess(response, created, 201);
      } catch (error) {
        const code =
          (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;
        if (code === 'STUDENT_NOT_FOUND') {
          sendError(response, 404, 'STUDENT_NOT_FOUND', 'Student not found in this school.');
          return;
        }
        if (code === 'ACADEMIC_SESSION_NOT_FOUND') {
          sendError(
            response,
            404,
            'ACADEMIC_SESSION_NOT_FOUND',
            'Academic session not found in this school.',
          );
          return;
        }
        if (code === 'FEE_CATEGORY_NOT_FOUND') {
          sendError(
            response,
            404,
            'FEE_CATEGORY_NOT_FOUND',
            'Fee category not found in this school.',
          );
          return;
        }
        if (code === 'FEE_CATEGORY_INACTIVE') {
          sendError(response, 422, 'FEE_CATEGORY_INACTIVE', 'Fee category is inactive.');
          return;
        }
        if (code === '23503') {
          sendError(
            response,
            404,
            'FEE_RESOURCE_NOT_FOUND',
            'Referenced student, academic session, or fee category was not found in this school.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/payments',
    ...requireSchool,
    requirePermission('payment.record'),
    async (request, response, next) => {
      const parsed = recordPaymentSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide valid manual payment details.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const recorded = await repository.recordManualPayment({
          institutionId: auth.institution!.id,
          actorUserId: auth.user.id,
          ...parsed.data,
        });
        sendSuccess(response, recorded, recorded.idempotentReplay ? 200 : 201);
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === 'FEE_RECORD_NOT_FOUND') {
          sendError(response, 404, 'FEE_RECORD_NOT_FOUND', 'Fee record not found.');
          return;
        }
        if (code === 'PAYMENT_METHOD_NOT_FOUND') {
          sendError(response, 404, 'PAYMENT_METHOD_NOT_FOUND', 'Payment method not found.');
          return;
        }
        if (code === 'PAYMENT_METHOD_INACTIVE') {
          sendError(response, 422, 'PAYMENT_METHOD_INACTIVE', 'Payment method is inactive.');
          return;
        }
        if (code === 'FEE_SESSION_MISMATCH') {
          sendError(
            response,
            422,
            'FEE_SESSION_MISMATCH',
            'Academic session does not match the selected fee record.',
          );
          return;
        }
        if (code === 'FEE_OVERPAYMENT' || code === 'INVALID_PAYMENT_AMOUNT') {
          sendError(response, 422, code, (error as Error).message);
          return;
        }
        if (code === 'IDEMPOTENCY_CONFLICT' || code === '23505') {
          sendError(
            response,
            409,
            'DUPLICATE_PAYMENT_IDEMPOTENCY',
            'Idempotency key was already used with a different payment payload.',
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
    requireAnyPermission([
      'fee_ledger.read',
      'fee_ledger.read.limited',
      'fee_charge.post',
      'payment.record',
    ]),
    async (request, response, next) => {
      if (!repository.listSelectableStudents) {
        sendSuccess(response, []);
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        sendSuccess(response, await repository.listSelectableStudents(auth.institution!.id));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/students/:studentId',
    ...requireSchool,
    requireAnyPermission(['fee_ledger.read', 'fee_ledger.read.limited']),
    async (request, response, next) => {
      const studentId = String(request.params.studentId ?? '');
      if (!z.string().uuid().safeParse(studentId).success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid studentId.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        sendSuccess(response, await repository.getStudentFees(auth.institution!.id, studentId));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/summary',
    ...requireSchool,
    requireAnyPermission(['fee_ledger.read', 'fee_ledger.read.limited']),
    async (request, response, next) => {
      const sessionId =
        typeof request.query.academicSessionId === 'string'
          ? request.query.academicSessionId
          : undefined;
      if (sessionId && !z.string().uuid().safeParse(sessionId).success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid academicSessionId.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        sendSuccess(
          response,
          await repository.getCollectionSummary(auth.institution!.id, sessionId),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
