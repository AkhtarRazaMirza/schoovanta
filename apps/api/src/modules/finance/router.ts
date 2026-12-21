import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../config/db.js';
import { sendError, sendSuccess } from '../../http/responses.js';
import {
  academicSessions,
  auditEvents,
  feeAssignments,
  feePayments,
  dailyPaymentReconciliations,
  institutionPaymentMethods,
  paymentAllocations,
  paymentAllocationReversals,
  paymentReceipts,
  feeCategories,
  feePlanItems,
  feePlans,
  feePlanVersions,
  feeRecords,
  financialEvents,
  financialLedgerEntries,
  financialPeriods,
  institutions,
  studentEnrollments,
  students,
} from '../../db/schema.js';
import {
  createRequireInstitution,
  createRequireSession,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth/middleware.js';
import { requireLegacyFinanceRelease } from './legacy-finance-policy.js';

const dateSchema = z.iso.date();
const createCategorySchema = z
  .object({
    code: z.string().trim().min(1).max(60),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).optional(),
  })
  .strict();
const createPlanSchema = z
  .object({
    code: z.string().trim().min(1).max(60),
    name: z.string().trim().min(2).max(140),
    description: z.string().trim().max(2000).optional(),
  })
  .strict();
const createVersionSchema = z
  .object({ effectiveFrom: dateSchema, effectiveTo: dateSchema.optional() })
  .strict()
  .refine((value) => !value.effectiveTo || value.effectiveTo >= value.effectiveFrom, {
    path: ['effectiveTo'],
    message: 'effectiveTo must be on or after effectiveFrom.',
  });
const createItemSchema = z
  .object({
    feeCategoryId: z.string().uuid(),
    code: z.string().trim().min(1).max(60),
    title: z.string().trim().min(2).max(160),
    installmentNumber: z.number().int().min(1).max(100),
    amountPaise: z.number().int().min(1).max(2_000_000_000),
    dueDate: dateSchema.optional(),
  })
  .strict();
const activateVersionSchema = z.object({}).strict();
const createPaymentMethodSchema = z
  .object({ code: z.string().trim().min(1).max(60), name: z.string().trim().min(2).max(100) })
  .strict();
const recordPaymentSchema = z
  .object({
    studentId: z.string().uuid(),
    academicSessionId: z.string().uuid(),
    paymentMethodId: z.string().uuid(),
    amountPaise: z.number().int().min(1).max(2_000_000_000),
    paidOn: dateSchema,
    externalReference: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(1000).optional(),
    idempotencyKey: z.string().trim().min(8).max(128),
    allocations: z
      .array(
        z
          .object({
            feeRecordId: z.string().uuid(),
            amountPaise: z.number().int().min(1).max(2_000_000_000),
          })
          .strict(),
      )
      .max(100)
      .default([]),
  })
  .strict()
  .superRefine((value, context) => {
    const ids = value.allocations.map((allocation) => allocation.feeRecordId);
    if (new Set(ids).size !== ids.length)
      context.addIssue({
        code: 'custom',
        message: 'A fee record can only appear once in a payment allocation.',
        path: ['allocations'],
      });
    if (
      value.allocations.reduce((sum, allocation) => sum + allocation.amountPaise, 0) >
      value.amountPaise
    )
      context.addIssue({
        code: 'custom',
        message: 'Allocations cannot exceed the payment amount.',
        path: ['allocations'],
      });
  });
const assignPlanSchema = z
  .object({
    studentId: z.string().uuid(),
    studentEnrollmentId: z.string().uuid(),
    academicSessionId: z.string().uuid(),
    feePlanVersionId: z.string().uuid(),
    effectiveDate: dateSchema,
  })
  .strict();

function dbCode(error: unknown): string | undefined {
  const value = error as { code?: string; cause?: { code?: string } };
  return value.code ?? value.cause?.code;
}

export function createFinanceRouter(): Router {
  const router = Router();
  const requireSchool = [createRequireSession(), createRequireInstitution()];

  // Legacy finance routes are not exposed in V1; new DEC-037 routes will be separate.
  router.use(requireLegacyFinanceRelease);

  router.get(
    '/students',
    ...requireSchool,
    requirePermission('student.read.financial'),
    async (request, response, next) => {
      const sessionId = z.string().uuid().safeParse(request.query.academicSessionId);
      if (!sessionId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'academicSessionId must be a valid UUID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const rows = await db
          .select({
            id: students.id,
            fullName: students.fullName,
            admissionNumber: students.admissionNumber,
            enrollmentId: studentEnrollments.id,
            academicSessionId: studentEnrollments.academicSessionId,
          })
          .from(studentEnrollments)
          .innerJoin(
            students,
            and(
              eq(students.institutionId, studentEnrollments.institutionId),
              eq(students.id, studentEnrollments.studentId),
            ),
          )
          .where(
            and(
              eq(studentEnrollments.institutionId, auth.institution!.id),
              eq(studentEnrollments.academicSessionId, sessionId.data),
              eq(studentEnrollments.status, 'active'),
              eq(students.status, 'active'),
            ),
          )
          .orderBy(asc(students.fullName));
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/reconciliation/daily',
    ...requireSchool,
    requirePermission('payment.reconcile'),
    async (request, response, next) => {
      const date = dateSchema.safeParse(request.query.date);
      if (!date.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid reconciliation date.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const methods = await db
          .select({
            id: institutionPaymentMethods.id,
            code: institutionPaymentMethods.code,
            name: institutionPaymentMethods.name,
            paymentCount: sql<number>`count(${feePayments.id})::int`,
            systemTotalPaise: sql<number>`coalesce(sum(${feePayments.amountPaise}), 0)::int`,
          })
          .from(institutionPaymentMethods)
          .leftJoin(
            feePayments,
            and(
              eq(feePayments.institutionId, institutionPaymentMethods.institutionId),
              eq(feePayments.paymentMethodId, institutionPaymentMethods.id),
              eq(feePayments.paidOn, date.data),
              eq(feePayments.status, 'posted'),
            ),
          )
          .where(eq(institutionPaymentMethods.institutionId, auth.institution!.id))
          .groupBy(
            institutionPaymentMethods.id,
            institutionPaymentMethods.code,
            institutionPaymentMethods.name,
          )
          .orderBy(asc(institutionPaymentMethods.name));
        const reconciliations = await db
          .select({
            id: dailyPaymentReconciliations.id,
            paymentMethodId: dailyPaymentReconciliations.paymentMethodId,
            statementReference: dailyPaymentReconciliations.statementReference,
            statementTotalPaise: dailyPaymentReconciliations.statementTotalPaise,
            systemPaymentCount: dailyPaymentReconciliations.systemPaymentCount,
            systemTotalPaise: dailyPaymentReconciliations.systemTotalPaise,
            variancePaise: dailyPaymentReconciliations.variancePaise,
            status: dailyPaymentReconciliations.status,
            reviewNotes: dailyPaymentReconciliations.reviewNotes,
            reviewedAt: dailyPaymentReconciliations.reviewedAt,
          })
          .from(dailyPaymentReconciliations)
          .where(
            and(
              eq(dailyPaymentReconciliations.institutionId, auth.institution!.id),
              eq(dailyPaymentReconciliations.reconciliationDate, date.data),
            ),
          )
          .orderBy(desc(dailyPaymentReconciliations.createdAt));
        sendSuccess(response, {
          date: date.data,
          methods: methods.map((method) => ({
            ...method,
            reconciliations: reconciliations.filter((row) => row.paymentMethodId === method.id),
          })),
          totalPaymentCount: methods.reduce((sum, method) => sum + method.paymentCount, 0),
          totalSystemPaise: methods.reduce((sum, method) => sum + method.systemTotalPaise, 0),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/reconciliation/daily',
    ...requireSchool,
    requirePermission('payment.reconcile'),
    async (request, response, next) => {
      const parsed = z
        .object({
          reconciliationDate: dateSchema,
          paymentMethodId: z.string().uuid(),
          statementReference: z.string().trim().min(1).max(120),
          statementTotalPaise: z.number().int().min(0).max(2_000_000_000),
        })
        .strict()
        .safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid date, payment method, statement reference and statement total.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const reconciliation = await db.transaction(async (transaction) => {
          const [method] = await transaction
            .select({ id: institutionPaymentMethods.id })
            .from(institutionPaymentMethods)
            .where(
              and(
                eq(institutionPaymentMethods.institutionId, auth.institution!.id),
                eq(institutionPaymentMethods.id, parsed.data.paymentMethodId),
              ),
            )
            .limit(1);
          if (!method)
            throw Object.assign(new Error('Payment method not found'), {
              code: 'PAYMENT_METHOD_NOT_FOUND',
            });
          const [system] = await transaction
            .select({
              paymentCount: sql<number>`count(*)::int`,
              systemTotalPaise: sql<number>`coalesce(sum(${feePayments.amountPaise}), 0)::int`,
            })
            .from(feePayments)
            .where(
              and(
                eq(feePayments.institutionId, auth.institution!.id),
                eq(feePayments.paymentMethodId, method.id),
                eq(feePayments.paidOn, parsed.data.reconciliationDate),
                eq(feePayments.status, 'posted'),
              ),
            );
          const variancePaise = parsed.data.statementTotalPaise - system.systemTotalPaise;
          const [created] = await transaction
            .insert(dailyPaymentReconciliations)
            .values({
              institutionId: auth.institution!.id,
              reconciliationDate: parsed.data.reconciliationDate,
              paymentMethodId: method.id,
              statementReference: parsed.data.statementReference,
              statementTotalPaise: parsed.data.statementTotalPaise,
              systemPaymentCount: system.paymentCount,
              systemTotalPaise: system.systemTotalPaise,
              variancePaise,
              status: variancePaise === 0 ? 'matched' : 'variance',
              createdByUserId: auth.user.id,
            })
            .returning({
              id: dailyPaymentReconciliations.id,
              reconciliationDate: dailyPaymentReconciliations.reconciliationDate,
              statementReference: dailyPaymentReconciliations.statementReference,
              statementTotalPaise: dailyPaymentReconciliations.statementTotalPaise,
              systemPaymentCount: dailyPaymentReconciliations.systemPaymentCount,
              systemTotalPaise: dailyPaymentReconciliations.systemTotalPaise,
              variancePaise: dailyPaymentReconciliations.variancePaise,
              status: dailyPaymentReconciliations.status,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'payment.reconciliation.create',
            resourceType: 'daily_payment_reconciliation',
            resourceId: created.id,
            metadata: {
              paymentMethodId: method.id,
              reconciliationDate: created.reconciliationDate,
              variancePaise: created.variancePaise,
              status: created.status,
            },
          });
          return created;
        });
        sendSuccess(response, reconciliation, 201);
      } catch (error) {
        const code = (error as { code?: string }).code ?? dbCode(error);
        if (code === 'PAYMENT_METHOD_NOT_FOUND') {
          sendError(response, 404, code, 'Payment method not found in this school.');
          return;
        }
        if (code === '23505') {
          sendError(
            response,
            409,
            'RECONCILIATION_ALREADY_EXISTS',
            'A reconciliation already exists for this date, method and statement reference.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/reconciliation/daily/:reconciliationId/review',
    ...requireSchool,
    requirePermission('payment.reconcile.review'),
    async (request, response, next) => {
      const reconciliationId = z.string().uuid().safeParse(request.params.reconciliationId);
      const parsed = z
        .object({ reviewNotes: z.string().trim().min(10).max(1000) })
        .strict()
        .safeParse(request.body);
      if (!reconciliationId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid reconciliation ID and review notes.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const reviewed = await db.transaction(async (transaction) => {
          const [record] = await transaction
            .select({
              id: dailyPaymentReconciliations.id,
              status: dailyPaymentReconciliations.status,
            })
            .from(dailyPaymentReconciliations)
            .where(
              and(
                eq(dailyPaymentReconciliations.institutionId, auth.institution!.id),
                eq(dailyPaymentReconciliations.id, reconciliationId.data),
              ),
            )
            .for('update')
            .limit(1);
          if (!record)
            throw Object.assign(new Error('Reconciliation not found'), {
              code: 'RECONCILIATION_NOT_FOUND',
            });
          if (record.status !== 'variance')
            throw Object.assign(new Error('Reconciliation is not an open variance'), {
              code: 'RECONCILIATION_NOT_REVIEWABLE',
            });
          const [updated] = await transaction
            .update(dailyPaymentReconciliations)
            .set({
              status: 'reviewed',
              reviewNotes: parsed.data.reviewNotes,
              reviewedByUserId: auth.user.id,
              reviewedAt: new Date(),
            })
            .where(eq(dailyPaymentReconciliations.id, record.id))
            .returning({
              id: dailyPaymentReconciliations.id,
              status: dailyPaymentReconciliations.status,
              reviewNotes: dailyPaymentReconciliations.reviewNotes,
              variancePaise: dailyPaymentReconciliations.variancePaise,
              reviewedAt: dailyPaymentReconciliations.reviewedAt,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'payment.reconciliation.review',
            resourceType: 'daily_payment_reconciliation',
            resourceId: updated.id,
            metadata: { variancePaise: updated.variancePaise, reviewNotes: updated.reviewNotes },
          });
          return updated;
        });
        sendSuccess(response, reviewed);
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === 'RECONCILIATION_NOT_FOUND') {
          sendError(response, 404, code, 'Daily reconciliation not found.');
          return;
        }
        if (code === 'RECONCILIATION_NOT_REVIEWABLE') {
          sendError(response, 409, code, 'Only an open variance can be reviewed.');
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/payment-methods',
    ...requireSchool,
    requirePermission('payment.reconcile'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const rows = await db
          .select({
            id: institutionPaymentMethods.id,
            code: institutionPaymentMethods.code,
            name: institutionPaymentMethods.name,
          })
          .from(institutionPaymentMethods)
          .where(
            and(
              eq(institutionPaymentMethods.institutionId, auth.institution!.id),
              eq(institutionPaymentMethods.isActive, true),
            ),
          )
          .orderBy(asc(institutionPaymentMethods.name));
        sendSuccess(response, rows);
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
      const parsed = createPaymentMethodSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid payment method.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const method = await db.transaction(async (transaction) => {
          const [created] = await transaction
            .insert(institutionPaymentMethods)
            .values({ institutionId: auth.institution!.id, ...parsed.data })
            .returning({
              id: institutionPaymentMethods.id,
              code: institutionPaymentMethods.code,
              name: institutionPaymentMethods.name,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'payment_method.create',
            resourceType: 'payment_method',
            resourceId: created.id,
            metadata: { code: created.code, name: created.name },
          });
          return created;
        });
        sendSuccess(response, method, 201);
      } catch (error) {
        if (dbCode(error) === '23505') {
          sendError(
            response,
            409,
            'PAYMENT_METHOD_CONFLICT',
            'A payment method with this code already exists.',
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
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide valid payment details and allocation amounts.',
          parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      const input = parsed.data;
      const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      try {
        const result = await db.transaction(async (transaction) => {
          const [existing] = await transaction
            .select({
              id: feePayments.id,
              requestFingerprint: feePayments.requestFingerprint,
              status: feePayments.status,
              amountPaise: feePayments.amountPaise,
              paidOn: feePayments.paidOn,
              financialEventId: feePayments.financialEventId,
            })
            .from(feePayments)
            .where(
              and(
                eq(feePayments.institutionId, auth.institution!.id),
                eq(feePayments.idempotencyKey, input.idempotencyKey),
              ),
            )
            .for('update')
            .limit(1);
          if (existing) {
            if (existing.requestFingerprint !== fingerprint)
              throw Object.assign(new Error('Idempotency key reused with different request'), {
                code: 'IDEMPOTENCY_KEY_CONFLICT',
              });
            const [receipt] = await transaction
              .select({ receiptNumber: paymentReceipts.receiptNumber })
              .from(paymentReceipts)
              .where(
                and(
                  eq(paymentReceipts.institutionId, auth.institution!.id),
                  eq(paymentReceipts.paymentId, existing.id),
                ),
              )
              .limit(1);
            return { payment: existing, allocations: [], receipt: receipt ?? null, replayed: true };
          }

          const [student] = await transaction
            .select({ id: students.id, status: students.status })
            .from(students)
            .where(
              and(
                eq(students.institutionId, auth.institution!.id),
                eq(students.id, input.studentId),
              ),
            )
            .for('share')
            .limit(1);
          if (!student || student.status !== 'active')
            throw Object.assign(new Error('Student not active'), {
              code: 'ACTIVE_STUDENT_REQUIRED',
            });
          const [session] = await transaction
            .select({ id: academicSessions.id })
            .from(academicSessions)
            .where(
              and(
                eq(academicSessions.institutionId, auth.institution!.id),
                eq(academicSessions.id, input.academicSessionId),
              ),
            )
            .limit(1);
          if (!session)
            throw Object.assign(new Error('Session not found'), {
              code: 'ACADEMIC_SESSION_NOT_FOUND',
            });
          const [method] = await transaction
            .select({ id: institutionPaymentMethods.id })
            .from(institutionPaymentMethods)
            .where(
              and(
                eq(institutionPaymentMethods.institutionId, auth.institution!.id),
                eq(institutionPaymentMethods.id, input.paymentMethodId),
                eq(institutionPaymentMethods.isActive, true),
              ),
            )
            .limit(1);
          if (!method)
            throw Object.assign(new Error('Payment method not found'), {
              code: 'PAYMENT_METHOD_NOT_FOUND',
            });
          const [school] = await transaction
            .select({ currency: institutions.currency })
            .from(institutions)
            .where(eq(institutions.id, auth.institution!.id))
            .limit(1);
          const [period] = await transaction
            .select({ id: financialPeriods.id, code: financialPeriods.code })
            .from(financialPeriods)
            .where(
              and(
                eq(financialPeriods.institutionId, auth.institution!.id),
                eq(financialPeriods.status, 'open'),
                lte(financialPeriods.startsOn, input.paidOn),
                gte(financialPeriods.endsOn, input.paidOn),
              ),
            )
            .for('share')
            .limit(1);
          if (!period)
            throw Object.assign(new Error('No open period'), {
              code: 'OPEN_FINANCIAL_PERIOD_REQUIRED',
            });

          const paymentId = randomUUID();
          const eventId = randomUUID();
          const [paymentEvent] = await transaction
            .insert(financialEvents)
            .values({
              id: eventId,
              institutionId: auth.institution!.id,
              studentId: input.studentId,
              academicSessionId: input.academicSessionId,
              financialPeriodId: period.id,
              eventType: 'payment_posted',
              amountPaise: input.amountPaise,
              currency: school.currency,
              effectiveDate: input.paidOn,
              sourceResourceType: 'fee_payment',
              sourceResourceId: paymentId,
              actorUserId: auth.user.id,
              idempotencyKey: input.idempotencyKey,
              reference: input.externalReference,
              reason: input.notes,
            })
            .returning({ id: financialEvents.id });
          await transaction.insert(financialLedgerEntries).values({
            institutionId: auth.institution!.id,
            studentId: input.studentId,
            academicSessionId: input.academicSessionId,
            financialEventId: paymentEvent.id,
            effectiveDate: input.paidOn,
            currency: school.currency,
            amountPaise: input.amountPaise,
            direction: 'credit',
            actorUserId: auth.user.id,
          });
          const [payment] = await transaction
            .insert(feePayments)
            .values({
              id: paymentId,
              institutionId: auth.institution!.id,
              studentId: input.studentId,
              academicSessionId: input.academicSessionId,
              status: 'posted',
              financialEventId: eventId,
              verifiedByUserId: auth.user.id,
              verifiedAt: new Date(),
              paymentMethodId: method.id,
              amountPaise: input.amountPaise,
              currency: school.currency,
              paidOn: input.paidOn,
              externalReference: input.externalReference,
              idempotencyKey: input.idempotencyKey,
              requestFingerprint: fingerprint,
              notes: input.notes,
              recordedByUserId: auth.user.id,
            })
            .returning({
              id: feePayments.id,
              amountPaise: feePayments.amountPaise,
              currency: feePayments.currency,
              paidOn: feePayments.paidOn,
              status: feePayments.status,
              financialEventId: feePayments.financialEventId,
            });

          const allocations = [];
          for (const allocationInput of input.allocations) {
            const [charge] = await transaction
              .select({
                id: feeRecords.id,
                amountPaise: feeRecords.amountPaise,
                currency: feeRecords.currency,
                status: feeRecords.status,
              })
              .from(feeRecords)
              .where(
                and(
                  eq(feeRecords.institutionId, auth.institution!.id),
                  eq(feeRecords.id, allocationInput.feeRecordId),
                  eq(feeRecords.studentId, input.studentId),
                  eq(feeRecords.academicSessionId, input.academicSessionId),
                ),
              )
              .for('update')
              .limit(1);
            if (!charge)
              throw Object.assign(new Error('Charge not found'), { code: 'FEE_RECORD_NOT_FOUND' });
            if (charge.currency !== school.currency)
              throw Object.assign(new Error('Charge currency mismatch'), {
                code: 'PAYMENT_CURRENCY_MISMATCH',
              });
            const allocatedRows = await transaction
              .select({ amountPaise: paymentAllocations.amountPaise })
              .from(paymentAllocations)
              .where(
                and(
                  eq(paymentAllocations.institutionId, auth.institution!.id),
                  eq(paymentAllocations.feeRecordId, charge.id),
                ),
              );
            const reversedRows = await transaction
              .select({ amountPaise: paymentAllocationReversals.amountPaise })
              .from(paymentAllocationReversals)
              .innerJoin(
                paymentAllocations,
                and(
                  eq(paymentAllocations.institutionId, paymentAllocationReversals.institutionId),
                  eq(paymentAllocations.id, paymentAllocationReversals.allocationId),
                ),
              )
              .where(
                and(
                  eq(paymentAllocationReversals.institutionId, auth.institution!.id),
                  eq(paymentAllocations.feeRecordId, charge.id),
                ),
              );
            const allocated =
              allocatedRows.reduce((sum, row) => sum + row.amountPaise, 0) -
              reversedRows.reduce((sum, row) => sum + row.amountPaise, 0);
            if (allocationInput.amountPaise > charge.amountPaise - allocated)
              throw Object.assign(new Error('Allocation exceeds charge balance'), {
                code: 'FEE_CHARGE_BALANCE_EXCEEDED',
              });

            const allocationId = randomUUID();
            const allocationEventId = randomUUID();
            await transaction.insert(financialEvents).values({
              id: allocationEventId,
              institutionId: auth.institution!.id,
              studentId: input.studentId,
              academicSessionId: input.academicSessionId,
              financialPeriodId: period.id,
              eventType: 'payment_allocation_posted',
              amountPaise: allocationInput.amountPaise,
              currency: school.currency,
              effectiveDate: input.paidOn,
              sourceResourceType: 'payment_allocation',
              sourceResourceId: allocationId,
              actorUserId: auth.user.id,
              idempotencyKey: `payment-allocation:${paymentId}:${allocationId}`,
            });
            await transaction.insert(paymentAllocations).values({
              id: allocationId,
              institutionId: auth.institution!.id,
              studentId: input.studentId,
              paymentId: payment.id,
              feeRecordId: charge.id,
              financialEventId: allocationEventId,
              amountPaise: allocationInput.amountPaise,
              currency: school.currency,
            });
            const updatedAllocated = allocated + allocationInput.amountPaise;
            await transaction
              .update(feeRecords)
              .set({ status: updatedAllocated >= charge.amountPaise ? 'paid' : 'partially_paid' })
              .where(eq(feeRecords.id, charge.id));
            allocations.push({
              id: allocationId,
              feeRecordId: charge.id,
              amountPaise: allocationInput.amountPaise,
            });
          }

          const receiptNumber = await transaction.execute(
            sql`SELECT allocate_next_receipt_number(${auth.institution!.id}, ${period.code}) AS value`,
          );
          const sequence = Number((receiptNumber.rows[0] as { value: number | string }).value);
          const receiptCode = `${period.code}-${String(sequence).padStart(6, '0')}`;
          const [receipt] = await transaction
            .insert(paymentReceipts)
            .values({
              institutionId: auth.institution!.id,
              paymentId: payment.id,
              periodCode: period.code,
              receiptNumber: receiptCode,
              issuedOn: input.paidOn,
            })
            .returning({
              id: paymentReceipts.id,
              receiptNumber: paymentReceipts.receiptNumber,
              issuedOn: paymentReceipts.issuedOn,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'payment.record',
            resourceType: 'fee_payment',
            resourceId: payment.id,
            metadata: {
              amountPaise: payment.amountPaise,
              paidOn: payment.paidOn,
              allocationCount: allocations.length,
              receiptNumber: receipt.receiptNumber,
            },
          });
          return { payment, allocations, receipt, replayed: false };
        });
        sendSuccess(response, result, result.replayed ? 200 : 201);
      } catch (error) {
        const code = (error as { code?: string }).code ?? dbCode(error);
        if (code === 'IDEMPOTENCY_KEY_CONFLICT') {
          sendError(
            response,
            409,
            code,
            'This idempotency key was already used for a different payment request.',
          );
          return;
        }
        if (code === 'ACTIVE_STUDENT_REQUIRED') {
          sendError(response, 404, code, 'Active student not found in this school.');
          return;
        }
        if (code === 'ACADEMIC_SESSION_NOT_FOUND') {
          sendError(response, 404, code, 'Academic session not found in this school.');
          return;
        }
        if (code === 'PAYMENT_METHOD_NOT_FOUND') {
          sendError(response, 404, code, 'Active payment method not found in this school.');
          return;
        }
        if (code === 'OPEN_FINANCIAL_PERIOD_REQUIRED') {
          sendError(
            response,
            409,
            code,
            'An open financial period is required for the payment date.',
          );
          return;
        }
        if (code === 'FEE_RECORD_NOT_FOUND') {
          sendError(
            response,
            404,
            code,
            'The selected fee charge was not found for this student and session.',
          );
          return;
        }
        if (code === 'PAYMENT_CURRENCY_MISMATCH') {
          sendError(response, 422, code, 'Payment and fee charge currencies do not match.');
          return;
        }
        if (code === 'FEE_CHARGE_BALANCE_EXCEEDED') {
          sendError(
            response,
            422,
            code,
            'The allocation exceeds the remaining fee charge balance.',
          );
          return;
        }
        if (code === '23505') {
          sendError(
            response,
            409,
            'PAYMENT_CONFLICT',
            'A payment with this idempotency key already exists.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/categories',
    ...requireSchool,
    requirePermission('fee_plan.read'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const rows = await db
          .select({
            id: feeCategories.id,
            code: feeCategories.code,
            name: feeCategories.name,
            description: feeCategories.description,
            isActive: feeCategories.isActive,
          })
          .from(feeCategories)
          .where(eq(feeCategories.institutionId, auth.institution!.id))
          .orderBy(asc(feeCategories.name));
        sendSuccess(response, rows);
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
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid fee category.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const category = await db.transaction(async (transaction) => {
          const [created] = await transaction
            .insert(feeCategories)
            .values({ institutionId: auth.institution!.id, ...parsed.data })
            .returning({
              id: feeCategories.id,
              code: feeCategories.code,
              name: feeCategories.name,
              description: feeCategories.description,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'fee_category.create',
            resourceType: 'fee_category',
            resourceId: created.id,
            metadata: { code: created.code, name: created.name },
          });
          return created;
        });
        sendSuccess(response, category, 201);
      } catch (error) {
        if (dbCode(error) === '23505') {
          sendError(
            response,
            409,
            'FEE_CATEGORY_CONFLICT',
            'A fee category with this code already exists.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/plans',
    ...requireSchool,
    requirePermission('fee_plan.read'),
    async (request, response, next) => {
      try {
        const auth = (request as AuthenticatedRequest).auth!;
        const plans = await db
          .select({
            id: feePlans.id,
            code: feePlans.code,
            name: feePlans.name,
            description: feePlans.description,
            isActive: feePlans.isActive,
            createdAt: feePlans.createdAt,
          })
          .from(feePlans)
          .where(eq(feePlans.institutionId, auth.institution!.id))
          .orderBy(asc(feePlans.name));
        const versions = plans.length
          ? await db
              .select({
                id: feePlanVersions.id,
                feePlanId: feePlanVersions.feePlanId,
                versionNumber: feePlanVersions.versionNumber,
                effectiveFrom: feePlanVersions.effectiveFrom,
                effectiveTo: feePlanVersions.effectiveTo,
                status: feePlanVersions.status,
              })
              .from(feePlanVersions)
              .where(eq(feePlanVersions.institutionId, auth.institution!.id))
              .orderBy(desc(feePlanVersions.versionNumber))
          : [];
        sendSuccess(
          response,
          plans.map((plan) => ({
            ...plan,
            versions: versions.filter((version) => version.feePlanId === plan.id),
          })),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/plans',
    ...requireSchool,
    requirePermission('fee_plan.manage'),
    async (request, response, next) => {
      const parsed = createPlanSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid fee plan.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const plan = await db.transaction(async (transaction) => {
          const [created] = await transaction
            .insert(feePlans)
            .values({ institutionId: auth.institution!.id, ...parsed.data })
            .returning({
              id: feePlans.id,
              code: feePlans.code,
              name: feePlans.name,
              description: feePlans.description,
              isActive: feePlans.isActive,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'fee_plan.create',
            resourceType: 'fee_plan',
            resourceId: created.id,
            metadata: { code: created.code, name: created.name },
          });
          return created;
        });
        sendSuccess(response, plan, 201);
      } catch (error) {
        if (dbCode(error) === '23505') {
          sendError(
            response,
            409,
            'FEE_PLAN_CONFLICT',
            'A fee plan with this code already exists.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/plans/:planId/versions',
    ...requireSchool,
    requirePermission('fee_plan.manage'),
    async (request, response, next) => {
      const planId = z.string().uuid().safeParse(request.params.planId);
      const parsed = createVersionSchema.safeParse(request.body);
      if (!planId.success || !parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a valid plan ID and effective date range.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const version = await db.transaction(async (transaction) => {
          const [plan] = await transaction
            .select({ id: feePlans.id, isActive: feePlans.isActive })
            .from(feePlans)
            .where(
              and(eq(feePlans.institutionId, auth.institution!.id), eq(feePlans.id, planId.data)),
            )
            .for('update')
            .limit(1);
          if (!plan || !plan.isActive)
            throw Object.assign(new Error('Plan not found or inactive'), {
              code: 'FEE_PLAN_NOT_FOUND',
            });
          const [latest] = await transaction
            .select({ versionNumber: feePlanVersions.versionNumber })
            .from(feePlanVersions)
            .where(
              and(
                eq(feePlanVersions.institutionId, auth.institution!.id),
                eq(feePlanVersions.feePlanId, plan.id),
              ),
            )
            .orderBy(desc(feePlanVersions.versionNumber))
            .limit(1);
          const [created] = await transaction
            .insert(feePlanVersions)
            .values({
              institutionId: auth.institution!.id,
              feePlanId: plan.id,
              versionNumber: (latest?.versionNumber ?? 0) + 1,
              effectiveFrom: parsed.data.effectiveFrom,
              effectiveTo: parsed.data.effectiveTo,
              status: 'draft',
            })
            .returning({
              id: feePlanVersions.id,
              versionNumber: feePlanVersions.versionNumber,
              effectiveFrom: feePlanVersions.effectiveFrom,
              effectiveTo: feePlanVersions.effectiveTo,
              status: feePlanVersions.status,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'fee_plan_version.create',
            resourceType: 'fee_plan_version',
            resourceId: created.id,
            metadata: { feePlanId: plan.id, versionNumber: created.versionNumber },
          });
          return created;
        });
        sendSuccess(response, version, 201);
      } catch (error) {
        if ((error as { code?: string }).code === 'FEE_PLAN_NOT_FOUND') {
          sendError(
            response,
            404,
            'FEE_PLAN_NOT_FOUND',
            'The fee plan was not found or is inactive.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/versions/:versionId/items',
    ...requireSchool,
    requirePermission('fee_plan.manage'),
    async (request, response, next) => {
      const versionId = z.string().uuid().safeParse(request.params.versionId);
      const parsed = createItemSchema.safeParse(request.body);
      if (!versionId.success || !parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide a valid fee item.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const item = await db.transaction(async (transaction) => {
          const [version] = await transaction
            .select({
              id: feePlanVersions.id,
              status: feePlanVersions.status,
              effectiveFrom: feePlanVersions.effectiveFrom,
              effectiveTo: feePlanVersions.effectiveTo,
            })
            .from(feePlanVersions)
            .where(
              and(
                eq(feePlanVersions.institutionId, auth.institution!.id),
                eq(feePlanVersions.id, versionId.data),
              ),
            )
            .for('update')
            .limit(1);
          if (!version)
            throw Object.assign(new Error('Version not found'), {
              code: 'FEE_PLAN_VERSION_NOT_FOUND',
            });
          if (version.status !== 'draft')
            throw Object.assign(new Error('Version is immutable'), {
              code: 'FEE_PLAN_VERSION_LOCKED',
            });
          if (
            parsed.data.dueDate &&
            (parsed.data.dueDate < version.effectiveFrom ||
              (version.effectiveTo && parsed.data.dueDate > version.effectiveTo))
          ) {
            throw Object.assign(new Error('Due date outside effective range'), {
              code: 'FEE_ITEM_DUE_DATE_OUTSIDE_VERSION',
            });
          }
          const [category] = await transaction
            .select({ id: feeCategories.id })
            .from(feeCategories)
            .where(
              and(
                eq(feeCategories.institutionId, auth.institution!.id),
                eq(feeCategories.id, parsed.data.feeCategoryId),
                eq(feeCategories.isActive, true),
              ),
            )
            .limit(1);
          if (!category)
            throw Object.assign(new Error('Category not found'), {
              code: 'FEE_CATEGORY_NOT_FOUND',
            });
          const [school] = await transaction
            .select({ currency: institutions.currency })
            .from(institutions)
            .where(eq(institutions.id, auth.institution!.id))
            .limit(1);
          const [created] = await transaction
            .insert(feePlanItems)
            .values({
              institutionId: auth.institution!.id,
              feePlanVersionId: version.id,
              ...parsed.data,
              currency: school.currency,
            })
            .returning({
              id: feePlanItems.id,
              code: feePlanItems.code,
              title: feePlanItems.title,
              installmentNumber: feePlanItems.installmentNumber,
              amountPaise: feePlanItems.amountPaise,
              dueDate: feePlanItems.dueDate,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'fee_plan_item.create',
            resourceType: 'fee_plan_item',
            resourceId: created.id,
            metadata: {
              versionId: version.id,
              feeCategoryId: parsed.data.feeCategoryId,
              amountPaise: created.amountPaise,
              installmentNumber: created.installmentNumber,
            },
          });
          return created;
        });
        sendSuccess(response, item, 201);
      } catch (error) {
        const code = (error as { code?: string }).code ?? dbCode(error);
        if (code === 'FEE_PLAN_VERSION_NOT_FOUND') {
          sendError(response, 404, code, 'Fee plan version not found.');
          return;
        }
        if (code === 'FEE_PLAN_VERSION_LOCKED') {
          sendError(response, 409, code, 'Only draft fee plan versions can be edited.');
          return;
        }
        if (code === 'FEE_CATEGORY_NOT_FOUND') {
          sendError(response, 404, code, 'Active fee category not found in this school.');
          return;
        }
        if (code === 'FEE_ITEM_DUE_DATE_OUTSIDE_VERSION') {
          sendError(
            response,
            422,
            code,
            'The installment due date must fall within the fee plan version effective dates.',
          );
          return;
        }
        if (code === '23505') {
          sendError(
            response,
            409,
            'FEE_PLAN_ITEM_CONFLICT',
            'This installment code or number already exists in the fee plan version.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/versions/:versionId/items',
    ...requireSchool,
    requirePermission('fee_plan.read'),
    async (request, response, next) => {
      const versionId = z.string().uuid().safeParse(request.params.versionId);
      if (!versionId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'versionId must be a valid UUID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const rows = await db
          .select({
            id: feePlanItems.id,
            feeCategoryId: feePlanItems.feeCategoryId,
            categoryName: feeCategories.name,
            code: feePlanItems.code,
            title: feePlanItems.title,
            installmentNumber: feePlanItems.installmentNumber,
            amountPaise: feePlanItems.amountPaise,
            currency: feePlanItems.currency,
            dueDate: feePlanItems.dueDate,
          })
          .from(feePlanItems)
          .innerJoin(
            feeCategories,
            and(
              eq(feeCategories.institutionId, feePlanItems.institutionId),
              eq(feeCategories.id, feePlanItems.feeCategoryId),
            ),
          )
          .where(
            and(
              eq(feePlanItems.institutionId, auth.institution!.id),
              eq(feePlanItems.feePlanVersionId, versionId.data),
            ),
          )
          .orderBy(asc(feePlanItems.installmentNumber));
        sendSuccess(response, rows);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/versions/:versionId/activate',
    ...requireSchool,
    requirePermission('fee_plan.approve'),
    async (request, response, next) => {
      const versionId = z.string().uuid().safeParse(request.params.versionId);
      const parsed = activateVersionSchema.safeParse(request.body);
      if (!versionId.success || !parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid fee plan version.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const activated = await db.transaction(async (transaction) => {
          const [version] = await transaction
            .select()
            .from(feePlanVersions)
            .where(
              and(
                eq(feePlanVersions.institutionId, auth.institution!.id),
                eq(feePlanVersions.id, versionId.data),
              ),
            )
            .for('update')
            .limit(1);
          if (!version)
            throw Object.assign(new Error('Version not found'), {
              code: 'FEE_PLAN_VERSION_NOT_FOUND',
            });
          if (version.status !== 'draft')
            throw Object.assign(new Error('Version not draft'), {
              code: 'FEE_PLAN_VERSION_LOCKED',
            });
          const [items] = await transaction
            .select({ count: sql<number>`count(*)::int` })
            .from(feePlanItems)
            .where(
              and(
                eq(feePlanItems.institutionId, auth.institution!.id),
                eq(feePlanItems.feePlanVersionId, version.id),
              ),
            );
          if (items.count < 1)
            throw Object.assign(new Error('Version has no items'), {
              code: 'FEE_PLAN_VERSION_EMPTY',
            });
          const activeVersions = await transaction
            .select({
              id: feePlanVersions.id,
              effectiveFrom: feePlanVersions.effectiveFrom,
              effectiveTo: feePlanVersions.effectiveTo,
            })
            .from(feePlanVersions)
            .where(
              and(
                eq(feePlanVersions.institutionId, auth.institution!.id),
                eq(feePlanVersions.feePlanId, version.feePlanId),
                eq(feePlanVersions.status, 'active'),
                ...(version.effectiveTo
                  ? [lte(feePlanVersions.effectiveFrom, version.effectiveTo)]
                  : []),
                or(
                  isNull(feePlanVersions.effectiveTo),
                  gte(feePlanVersions.effectiveTo, version.effectiveFrom),
                ),
              ),
            )
            .for('update');
          if (activeVersions.length)
            throw Object.assign(new Error('Overlapping active version'), {
              code: 'FEE_PLAN_VERSION_OVERLAP',
            });
          const [updated] = await transaction
            .update(feePlanVersions)
            .set({ status: 'active', updatedAt: new Date() })
            .where(eq(feePlanVersions.id, version.id))
            .returning({
              id: feePlanVersions.id,
              versionNumber: feePlanVersions.versionNumber,
              effectiveFrom: feePlanVersions.effectiveFrom,
              effectiveTo: feePlanVersions.effectiveTo,
              status: feePlanVersions.status,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'fee_plan_version.activate',
            resourceType: 'fee_plan_version',
            resourceId: updated.id,
            metadata: {
              versionNumber: updated.versionNumber,
              effectiveFrom: updated.effectiveFrom,
              effectiveTo: updated.effectiveTo,
            },
          });
          return updated;
        });
        sendSuccess(response, activated);
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === 'FEE_PLAN_VERSION_NOT_FOUND') {
          sendError(response, 404, code, 'Fee plan version not found.');
          return;
        }
        if (code === 'FEE_PLAN_VERSION_LOCKED') {
          sendError(response, 409, code, 'Only draft versions can be activated.');
          return;
        }
        if (code === 'FEE_PLAN_VERSION_EMPTY') {
          sendError(
            response,
            422,
            code,
            'Add at least one installment before activating this fee plan version.',
          );
          return;
        }
        if (code === 'FEE_PLAN_VERSION_OVERLAP' || dbCode(error) === '23P01') {
          sendError(
            response,
            409,
            'FEE_PLAN_VERSION_OVERLAP',
            'Another active fee plan version overlaps these effective dates.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/versions/:versionId/retire',
    ...requireSchool,
    requirePermission('fee_plan.approve'),
    async (request, response, next) => {
      const versionId = z.string().uuid().safeParse(request.params.versionId);
      if (!versionId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'versionId must be a valid UUID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const retired = await db.transaction(async (transaction) => {
          const [version] = await transaction
            .select({
              id: feePlanVersions.id,
              versionNumber: feePlanVersions.versionNumber,
              status: feePlanVersions.status,
              feePlanId: feePlanVersions.feePlanId,
            })
            .from(feePlanVersions)
            .where(
              and(
                eq(feePlanVersions.institutionId, auth.institution!.id),
                eq(feePlanVersions.id, versionId.data),
              ),
            )
            .for('update')
            .limit(1);
          if (!version)
            throw Object.assign(new Error('Version not found'), {
              code: 'FEE_PLAN_VERSION_NOT_FOUND',
            });
          if (version.status !== 'active')
            throw Object.assign(new Error('Version is not active'), {
              code: 'FEE_PLAN_VERSION_NOT_ACTIVE',
            });
          const [updated] = await transaction
            .update(feePlanVersions)
            .set({ status: 'retired', updatedAt: new Date() })
            .where(eq(feePlanVersions.id, version.id))
            .returning({
              id: feePlanVersions.id,
              versionNumber: feePlanVersions.versionNumber,
              status: feePlanVersions.status,
            });
          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'fee_plan_version.retire',
            resourceType: 'fee_plan_version',
            resourceId: updated.id,
            metadata: { feePlanId: version.feePlanId, versionNumber: version.versionNumber },
          });
          return updated;
        });
        sendSuccess(response, retired);
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === 'FEE_PLAN_VERSION_NOT_FOUND') {
          sendError(response, 404, code, 'Fee plan version not found.');
          return;
        }
        if (code === 'FEE_PLAN_VERSION_NOT_ACTIVE') {
          sendError(response, 409, code, 'Only active fee plan versions can be retired.');
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/assignments',
    ...requireSchool,
    requirePermission('fee_charge.post'),
    async (request, response, next) => {
      const parsed = assignPlanSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(
          response,
          400,
          'VALIDATION_ERROR',
          'Provide a student, enrollment, academic session, active fee plan version and effective date.',
        );
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      const input = parsed.data;
      try {
        const assignment = await db.transaction(async (transaction) => {
          const [enrollment] = await transaction
            .select({
              id: studentEnrollments.id,
              studentId: studentEnrollments.studentId,
              academicSessionId: studentEnrollments.academicSessionId,
              startsOn: studentEnrollments.startsOn,
              endsOn: studentEnrollments.endsOn,
              status: studentEnrollments.status,
              sessionStartsOn: academicSessions.startsOn,
              sessionEndsOn: academicSessions.endsOn,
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
              students,
              and(
                eq(students.institutionId, studentEnrollments.institutionId),
                eq(students.id, studentEnrollments.studentId),
              ),
            )
            .where(
              and(
                eq(studentEnrollments.institutionId, auth.institution!.id),
                eq(studentEnrollments.id, input.studentEnrollmentId),
                eq(studentEnrollments.studentId, input.studentId),
                eq(studentEnrollments.academicSessionId, input.academicSessionId),
                eq(studentEnrollments.status, 'active'),
                eq(students.status, 'active'),
              ),
            )
            .for('share')
            .limit(1);
          if (!enrollment)
            throw Object.assign(new Error('Enrollment not found'), {
              code: 'STUDENT_ENROLLMENT_NOT_FOUND',
            });
          if (
            input.effectiveDate < enrollment.sessionStartsOn ||
            input.effectiveDate > enrollment.sessionEndsOn ||
            input.effectiveDate < enrollment.startsOn ||
            (enrollment.endsOn && input.effectiveDate > enrollment.endsOn)
          ) {
            throw Object.assign(new Error('Assignment date outside enrollment'), {
              code: 'ASSIGNMENT_DATE_OUTSIDE_ENROLLMENT',
            });
          }
          const [version] = await transaction
            .select({
              id: feePlanVersions.id,
              status: feePlanVersions.status,
              effectiveFrom: feePlanVersions.effectiveFrom,
              effectiveTo: feePlanVersions.effectiveTo,
            })
            .from(feePlanVersions)
            .where(
              and(
                eq(feePlanVersions.institutionId, auth.institution!.id),
                eq(feePlanVersions.id, input.feePlanVersionId),
              ),
            )
            .for('share')
            .limit(1);
          if (!version || version.status !== 'active')
            throw Object.assign(new Error('Active fee plan version not found'), {
              code: 'ACTIVE_FEE_PLAN_VERSION_REQUIRED',
            });
          if (
            input.effectiveDate < version.effectiveFrom ||
            (version.effectiveTo && input.effectiveDate > version.effectiveTo)
          ) {
            throw Object.assign(new Error('Fee plan not effective on assignment date'), {
              code: 'FEE_PLAN_NOT_EFFECTIVE',
            });
          }
          const [settings] = await transaction
            .select({ currency: institutions.currency })
            .from(institutions)
            .where(eq(institutions.id, auth.institution!.id))
            .limit(1);
          const items = await transaction
            .select()
            .from(feePlanItems)
            .where(
              and(
                eq(feePlanItems.institutionId, auth.institution!.id),
                eq(feePlanItems.feePlanVersionId, version.id),
              ),
            )
            .orderBy(asc(feePlanItems.installmentNumber));
          if (!items.length)
            throw Object.assign(new Error('No plan items'), { code: 'FEE_PLAN_VERSION_EMPTY' });
          if (items.some((item) => item.currency !== settings.currency))
            throw Object.assign(new Error('Currency mismatch'), {
              code: 'FEE_PLAN_CURRENCY_MISMATCH',
            });
          const [period] = await transaction
            .select({ id: financialPeriods.id })
            .from(financialPeriods)
            .where(
              and(
                eq(financialPeriods.institutionId, auth.institution!.id),
                eq(financialPeriods.status, 'open'),
                lte(financialPeriods.startsOn, input.effectiveDate),
                gte(financialPeriods.endsOn, input.effectiveDate),
              ),
            )
            .for('share')
            .limit(1);
          if (!period)
            throw Object.assign(new Error('No open financial period'), {
              code: 'OPEN_FINANCIAL_PERIOD_REQUIRED',
            });

          const [createdAssignment] = await transaction
            .insert(feeAssignments)
            .values({
              institutionId: auth.institution!.id,
              studentId: input.studentId,
              studentEnrollmentId: enrollment.id,
              academicSessionId: input.academicSessionId,
              feePlanVersionId: version.id,
              assignedByUserId: auth.user.id,
            })
            .returning({
              id: feeAssignments.id,
              studentId: feeAssignments.studentId,
              academicSessionId: feeAssignments.academicSessionId,
              feePlanVersionId: feeAssignments.feePlanVersionId,
              assignedAt: feeAssignments.assignedAt,
            });

          const charges = [];
          for (const item of items) {
            if (
              item.dueDate &&
              (item.dueDate < enrollment.sessionStartsOn || item.dueDate > enrollment.sessionEndsOn)
            ) {
              throw Object.assign(new Error('Installment due date outside academic session'), {
                code: 'FEE_DUE_DATE_OUTSIDE_SESSION',
              });
            }
            const feeRecordId = randomUUID();
            const eventId = randomUUID();
            await transaction.insert(financialEvents).values({
              id: eventId,
              institutionId: auth.institution!.id,
              studentId: input.studentId,
              studentEnrollmentId: enrollment.id,
              academicSessionId: input.academicSessionId,
              financialPeriodId: period.id,
              eventType: 'charge_posted',
              amountPaise: item.amountPaise,
              currency: item.currency,
              effectiveDate: input.effectiveDate,
              sourceResourceType: 'fee_record',
              sourceResourceId: feeRecordId,
              actorUserId: auth.user.id,
              idempotencyKey: `fee-assignment:${createdAssignment.id}:${item.id}`,
            });
            await transaction.insert(financialLedgerEntries).values({
              institutionId: auth.institution!.id,
              studentId: input.studentId,
              academicSessionId: input.academicSessionId,
              financialEventId: eventId,
              effectiveDate: input.effectiveDate,
              currency: item.currency,
              amountPaise: item.amountPaise,
              direction: 'debit',
              actorUserId: auth.user.id,
            });
            const [charge] = await transaction
              .insert(feeRecords)
              .values({
                id: feeRecordId,
                institutionId: auth.institution!.id,
                studentId: input.studentId,
                academicSessionId: input.academicSessionId,
                financialEventId: eventId,
                feeAssignmentId: createdAssignment.id,
                feePlanItemId: item.id,
                feePlanVersionId: version.id,
                studentEnrollmentId: enrollment.id,
                feeCategoryId: item.feeCategoryId,
                title: item.title,
                amountPaise: item.amountPaise,
                currency: item.currency,
                dueDate: item.dueDate,
              })
              .returning({
                id: feeRecords.id,
                title: feeRecords.title,
                amountPaise: feeRecords.amountPaise,
                dueDate: feeRecords.dueDate,
                status: feeRecords.status,
              });
            charges.push(charge);
          }

          await transaction.insert(auditEvents).values({
            institutionId: auth.institution!.id,
            actorUserId: auth.user.id,
            action: 'fee_assignment.create',
            resourceType: 'fee_assignment',
            resourceId: createdAssignment.id,
            metadata: {
              studentId: input.studentId,
              academicSessionId: input.academicSessionId,
              feePlanVersionId: version.id,
              chargeCount: charges.length,
              totalAmountPaise: charges.reduce((total, charge) => total + charge.amountPaise, 0),
            },
          });
          return { ...createdAssignment, charges };
        });
        sendSuccess(response, assignment, 201);
      } catch (error) {
        const code = (error as { code?: string }).code ?? dbCode(error);
        if (code === 'STUDENT_ENROLLMENT_NOT_FOUND') {
          sendError(
            response,
            404,
            code,
            'The selected active student enrollment was not found in this school.',
          );
          return;
        }
        if (code === 'ACTIVE_FEE_PLAN_VERSION_REQUIRED') {
          sendError(response, 409, code, 'Select an active fee plan version.');
          return;
        }
        if (code === 'FEE_PLAN_NOT_EFFECTIVE') {
          sendError(
            response,
            422,
            code,
            'The fee plan version is not effective on the assignment date.',
          );
          return;
        }
        if (code === 'ASSIGNMENT_DATE_OUTSIDE_ENROLLMENT') {
          sendError(
            response,
            422,
            code,
            'The assignment date must fall within the student enrollment and academic session.',
          );
          return;
        }
        if (code === 'OPEN_FINANCIAL_PERIOD_REQUIRED') {
          sendError(
            response,
            409,
            code,
            'An open financial period is required for this charge date.',
          );
          return;
        }
        if (code === 'FEE_PLAN_VERSION_EMPTY') {
          sendError(response, 422, code, 'The fee plan version has no installments.');
          return;
        }
        if (code === 'FEE_PLAN_CURRENCY_MISMATCH') {
          sendError(
            response,
            422,
            code,
            'Fee plan item currency does not match the school currency.',
          );
          return;
        }
        if (code === 'FEE_DUE_DATE_OUTSIDE_SESSION') {
          sendError(
            response,
            422,
            code,
            'Every installment due date must fall within the academic session.',
          );
          return;
        }
        if (code === '23505') {
          sendError(
            response,
            409,
            'FEE_ASSIGNMENT_CONFLICT',
            'This fee plan version is already assigned to the student for this academic session.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/students/:studentId/fees',
    ...requireSchool,
    requirePermission('fee_ledger.read'),
    async (request, response, next) => {
      const studentId = z.string().uuid().safeParse(request.params.studentId);
      if (!studentId.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'studentId must be a valid UUID.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const rows = await db
          .select({
            id: feeRecords.id,
            title: feeRecords.title,
            amountPaise: feeRecords.amountPaise,
            currency: feeRecords.currency,
            dueDate: feeRecords.dueDate,
            status: feeRecords.status,
            academicSessionId: feeRecords.academicSessionId,
            feeCategoryId: feeRecords.feeCategoryId,
            categoryName: feeCategories.name,
          })
          .from(feeRecords)
          .innerJoin(
            feeCategories,
            and(
              eq(feeCategories.institutionId, feeRecords.institutionId),
              eq(feeCategories.id, feeRecords.feeCategoryId),
            ),
          )
          .where(
            and(
              eq(feeRecords.institutionId, auth.institution!.id),
              eq(feeRecords.studentId, studentId.data),
            ),
          )
          .orderBy(asc(feeRecords.dueDate), asc(feeRecords.createdAt));
        const recordIds = rows.map((row) => row.id);
        const allocated = recordIds.length
          ? await db
              .select({
                feeRecordId: paymentAllocations.feeRecordId,
                amountPaise: sql<number>`coalesce(sum(${paymentAllocations.amountPaise}), 0)::int`,
              })
              .from(paymentAllocations)
              .where(
                and(
                  eq(paymentAllocations.institutionId, auth.institution!.id),
                  inArray(paymentAllocations.feeRecordId, recordIds),
                ),
              )
              .groupBy(paymentAllocations.feeRecordId)
          : [];
        const reversed = recordIds.length
          ? await db
              .select({
                feeRecordId: paymentAllocations.feeRecordId,
                amountPaise: sql<number>`coalesce(sum(${paymentAllocationReversals.amountPaise}), 0)::int`,
              })
              .from(paymentAllocationReversals)
              .innerJoin(
                paymentAllocations,
                and(
                  eq(paymentAllocations.institutionId, paymentAllocationReversals.institutionId),
                  eq(paymentAllocations.id, paymentAllocationReversals.allocationId),
                ),
              )
              .where(
                and(
                  eq(paymentAllocationReversals.institutionId, auth.institution!.id),
                  inArray(paymentAllocations.feeRecordId, recordIds),
                ),
              )
              .groupBy(paymentAllocations.feeRecordId)
          : [];
        const allocatedByRecord = new Map(
          allocated.map((row) => [row.feeRecordId, row.amountPaise]),
        );
        const reversedByRecord = new Map(reversed.map((row) => [row.feeRecordId, row.amountPaise]));
        sendSuccess(
          response,
          rows.map((row) => {
            const paidAmountPaise =
              (allocatedByRecord.get(row.id) ?? 0) - (reversedByRecord.get(row.id) ?? 0);
            return {
              ...row,
              paidAmountPaise,
              outstandingAmountPaise: Math.max(0, row.amountPaise - paidAmountPaise),
            };
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
