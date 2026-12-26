import { createHash, randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import {
  academicSessions,
  auditEvents,
  feeCategories,
  feePayments,
  feeRecords,
  financialEvents,
  financialLedgerEntries,
  financialPeriods,
  institutionPaymentMethods,
  students,
} from '../../db/schema.js';
import type { FeesRepository, RecordManualPaymentResult, StudentFeePaymentItem } from './types.js';

function domainError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function toSafeInt(value: unknown): number {
  const parsed = typeof value === 'bigint' ? Number(value) : Number(value ?? 0);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error('Financial aggregate exceeded safe integer range.');
  }
  return parsed;
}

function buildPaymentFingerprint(input: {
  feeRecordId: string;
  amountPaise: number;
  paymentMethodId: string;
  paidOn: string;
  externalReference?: string;
  notes?: string;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        feeRecordId: input.feeRecordId,
        amountPaise: input.amountPaise,
        paymentMethodId: input.paymentMethodId,
        paidOn: input.paidOn,
        externalReference: input.externalReference ?? null,
        notes: input.notes ?? null,
      }),
    )
    .digest('hex');
}

async function resolveOpenFinancialPeriodId(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  institutionId: string,
): Promise<string> {
  const [existing] = await tx
    .select({ id: financialPeriods.id })
    .from(financialPeriods)
    .where(
      and(eq(financialPeriods.institutionId, institutionId), eq(financialPeriods.status, 'open')),
    )
    .limit(1);
  if (existing) return existing.id;

  const [created] = await tx
    .insert(financialPeriods)
    .values({
      institutionId,
      code: 'DEFAULT-OPEN',
      name: 'Default Open Period',
      startsOn: '2020-01-01',
      endsOn: '2099-12-31',
      status: 'open',
    })
    .onConflictDoNothing()
    .returning({ id: financialPeriods.id });
  if (created) return created.id;

  const [reloaded] = await tx
    .select({ id: financialPeriods.id })
    .from(financialPeriods)
    .where(eq(financialPeriods.institutionId, institutionId))
    .limit(1);
  return reloaded.id;
}

async function loadExistingPaymentReplay(
  txOrDb: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0],
  institutionId: string,
  idempotencyKey: string,
  fingerprint: string,
): Promise<RecordManualPaymentResult | undefined> {
  const [existing] = await txOrDb
    .select({
      id: feePayments.id,
      feeRecordId: feePayments.feeRecordId,
      requestFingerprint: feePayments.requestFingerprint,
    })
    .from(feePayments)
    .where(
      and(
        eq(feePayments.institutionId, institutionId),
        eq(feePayments.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);

  if (!existing) return undefined;
  if (existing.requestFingerprint !== fingerprint) {
    throw domainError(
      'IDEMPOTENCY_CONFLICT',
      'Idempotency key was already used with different payment details.',
    );
  }
  if (!existing.feeRecordId) {
    return {
      paymentId: existing.id,
      newStatus: 'paid',
      paidAmountPaise: 0,
      remainingBalancePaise: 0,
      idempotentReplay: true,
    };
  }

  const [record] = await txOrDb
    .select({
      amountPaise: feeRecords.amountPaise,
      status: feeRecords.status,
    })
    .from(feeRecords)
    .where(
      and(eq(feeRecords.institutionId, institutionId), eq(feeRecords.id, existing.feeRecordId)),
    )
    .limit(1);

  const [paidRow] = await txOrDb
    .select({
      paid: sql<string>`COALESCE(SUM(${feePayments.amountPaise}), 0)::bigint`,
    })
    .from(feePayments)
    .where(
      and(
        eq(feePayments.institutionId, institutionId),
        eq(feePayments.feeRecordId, existing.feeRecordId),
        eq(feePayments.status, 'posted'),
      ),
    );

  const paidAmountPaise = toSafeInt(paidRow?.paid);
  const chargeAmount = record?.amountPaise ?? paidAmountPaise;
  return {
    paymentId: existing.id,
    newStatus: record?.status ?? 'paid',
    paidAmountPaise,
    remainingBalancePaise: chargeAmount - paidAmountPaise,
    idempotentReplay: true,
  };
}

export const feesRepository: FeesRepository = {
  async listCategories(institutionId) {
    return db
      .select({
        id: feeCategories.id,
        code: feeCategories.code,
        name: feeCategories.name,
        isActive: feeCategories.isActive,
      })
      .from(feeCategories)
      .where(eq(feeCategories.institutionId, institutionId))
      .orderBy(asc(feeCategories.name));
  },

  async createCategory({ institutionId, actorUserId, code, name }) {
    return db.transaction(async (tx) => {
      const [created] = await tx
        .insert(feeCategories)
        .values({ institutionId, code, name })
        .returning({
          id: feeCategories.id,
          code: feeCategories.code,
          name: feeCategories.name,
          isActive: feeCategories.isActive,
        });
      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: 'fees.category.created',
        resourceType: 'fee_category',
        resourceId: created.id,
        metadata: { code },
      });
      return created;
    });
  },

  async listPaymentMethods(institutionId) {
    return db
      .select({
        id: institutionPaymentMethods.id,
        code: institutionPaymentMethods.code,
        name: institutionPaymentMethods.name,
        isActive: institutionPaymentMethods.isActive,
      })
      .from(institutionPaymentMethods)
      .where(eq(institutionPaymentMethods.institutionId, institutionId))
      .orderBy(asc(institutionPaymentMethods.name));
  },

  async createPaymentMethod({ institutionId, actorUserId, code, name }) {
    return db.transaction(async (tx) => {
      const [created] = await tx
        .insert(institutionPaymentMethods)
        .values({ institutionId, code, name })
        .returning({
          id: institutionPaymentMethods.id,
          code: institutionPaymentMethods.code,
          name: institutionPaymentMethods.name,
          isActive: institutionPaymentMethods.isActive,
        });
      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: 'fees.payment_method.created',
        resourceType: 'institution_payment_method',
        resourceId: created.id,
        metadata: { code },
      });
      return created;
    });
  },

  async createCharge(input) {
    return db.transaction(async (tx) => {
      const [student] = await tx
        .select({ id: students.id })
        .from(students)
        .where(
          and(eq(students.id, input.studentId), eq(students.institutionId, input.institutionId)),
        )
        .limit(1);
      if (!student) {
        throw domainError('STUDENT_NOT_FOUND', 'Student not found.');
      }

      const [academicSession] = await tx
        .select({ id: academicSessions.id })
        .from(academicSessions)
        .where(
          and(
            eq(academicSessions.id, input.academicSessionId),
            eq(academicSessions.institutionId, input.institutionId),
          ),
        )
        .limit(1);
      if (!academicSession) {
        throw domainError('ACADEMIC_SESSION_NOT_FOUND', 'Academic session not found.');
      }

      const [category] = await tx
        .select({ id: feeCategories.id, isActive: feeCategories.isActive })
        .from(feeCategories)
        .where(
          and(
            eq(feeCategories.id, input.feeCategoryId),
            eq(feeCategories.institutionId, input.institutionId),
          ),
        )
        .limit(1);
      if (!category) {
        throw domainError('FEE_CATEGORY_NOT_FOUND', 'Fee category not found.');
      }
      if (!category.isActive) {
        throw domainError('FEE_CATEGORY_INACTIVE', 'Fee category is inactive.');
      }

      const periodId = await resolveOpenFinancialPeriodId(tx, input.institutionId);
      const effectiveDate = new Date().toISOString().slice(0, 10);
      const feeRecordId = randomUUID();
      const [event] = await tx
        .insert(financialEvents)
        .values({
          institutionId: input.institutionId,
          studentId: input.studentId,
          academicSessionId: input.academicSessionId,
          financialPeriodId: periodId,
          eventType: 'charge_posted',
          amountPaise: input.amountPaise,
          effectiveDate,
          sourceResourceType: 'fee_record',
          sourceResourceId: feeRecordId,
          actorUserId: input.actorUserId,
          idempotencyKey: `charge:${feeRecordId}`,
        })
        .returning({ id: financialEvents.id });

      await tx.insert(financialLedgerEntries).values({
        institutionId: input.institutionId,
        studentId: input.studentId,
        academicSessionId: input.academicSessionId,
        financialEventId: event.id,
        effectiveDate,
        currency: 'INR',
        amountPaise: input.amountPaise,
        direction: 'debit',
        actorUserId: input.actorUserId,
      });

      const [created] = await tx
        .insert(feeRecords)
        .values({
          id: feeRecordId,
          institutionId: input.institutionId,
          studentId: input.studentId,
          academicSessionId: input.academicSessionId,
          financialEventId: event.id,
          feeCategoryId: input.feeCategoryId,
          title: input.title,
          amountPaise: input.amountPaise,
          currency: 'INR',
          dueDate: input.dueDate ?? null,
          status: 'due',
        })
        .returning({
          id: feeRecords.id,
          studentId: feeRecords.studentId,
          academicSessionId: feeRecords.academicSessionId,
          feeCategoryId: feeRecords.feeCategoryId,
          title: feeRecords.title,
          amountPaise: feeRecords.amountPaise,
          currency: feeRecords.currency,
          dueDate: feeRecords.dueDate,
          status: feeRecords.status,
        });
      await tx.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'fees.charge.created',
        resourceType: 'fee_record',
        resourceId: created.id,
        metadata: { amountPaise: input.amountPaise },
      });
      return {
        ...created,
        paidAmountPaise: 0,
        remainingBalancePaise: created.amountPaise,
        payments: [],
      };
    });
  },

  async recordManualPayment(input) {
    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw domainError('INVALID_PAYMENT_AMOUNT', 'Payment amount must be positive.');
    }
    const fingerprint = buildPaymentFingerprint(input);

    try {
      return await db.transaction(async (tx) => {
        const [record] = await tx
          .select({
            id: feeRecords.id,
            studentId: feeRecords.studentId,
            academicSessionId: feeRecords.academicSessionId,
            amountPaise: feeRecords.amountPaise,
          })
          .from(feeRecords)
          .where(
            and(
              eq(feeRecords.id, input.feeRecordId),
              eq(feeRecords.institutionId, input.institutionId),
            ),
          )
          .for('update')
          .limit(1);

        // Re-check idempotency after acquiring the fee-record row lock so concurrent
        // identical retries serialize cleanly and replay instead of hitting FEE_OVERPAYMENT.
        const replay = await loadExistingPaymentReplay(
          tx,
          input.institutionId,
          input.idempotencyKey,
          fingerprint,
        );
        if (replay) return replay;

        if (!record) {
          throw domainError('FEE_RECORD_NOT_FOUND', 'Fee record not found.');
        }
        if (input.studentId && input.studentId !== record.studentId) {
          throw domainError('FEE_RECORD_NOT_FOUND', 'Fee record not found for student.');
        }
        if (input.academicSessionId && input.academicSessionId !== record.academicSessionId) {
          throw domainError(
            'FEE_SESSION_MISMATCH',
            'Academic session does not match the selected fee record.',
          );
        }

        const [method] = await tx
          .select({
            id: institutionPaymentMethods.id,
            isActive: institutionPaymentMethods.isActive,
          })
          .from(institutionPaymentMethods)
          .where(
            and(
              eq(institutionPaymentMethods.id, input.paymentMethodId),
              eq(institutionPaymentMethods.institutionId, input.institutionId),
            ),
          )
          .limit(1);
        if (!method) {
          throw domainError('PAYMENT_METHOD_NOT_FOUND', 'Payment method not found.');
        }
        if (!method.isActive) {
          throw domainError('PAYMENT_METHOD_INACTIVE', 'Payment method is inactive.');
        }

        const [paidRow] = await tx
          .select({
            paid: sql<string>`COALESCE(SUM(${feePayments.amountPaise}), 0)::bigint`,
          })
          .from(feePayments)
          .where(
            and(
              eq(feePayments.institutionId, input.institutionId),
              eq(feePayments.feeRecordId, record.id),
              eq(feePayments.status, 'posted'),
            ),
          );
        const alreadyPaid = toSafeInt(paidRow?.paid);
        const remainingBefore = record.amountPaise - alreadyPaid;
        if (input.amountPaise > remainingBefore) {
          throw domainError('FEE_OVERPAYMENT', 'Payment amount exceeds the remaining fee balance.');
        }

        const periodId = await resolveOpenFinancialPeriodId(tx, input.institutionId);
        const paymentId = randomUUID();
        const [event] = await tx
          .insert(financialEvents)
          .values({
            institutionId: input.institutionId,
            studentId: record.studentId,
            academicSessionId: record.academicSessionId,
            financialPeriodId: periodId,
            eventType: 'payment_posted',
            amountPaise: input.amountPaise,
            effectiveDate: input.paidOn,
            sourceResourceType: 'fee_payment',
            sourceResourceId: paymentId,
            actorUserId: input.actorUserId,
            idempotencyKey: `pay-evt:${input.idempotencyKey}`,
          })
          .returning({ id: financialEvents.id });

        await tx.insert(financialLedgerEntries).values({
          institutionId: input.institutionId,
          studentId: record.studentId,
          academicSessionId: record.academicSessionId,
          financialEventId: event.id,
          effectiveDate: input.paidOn,
          currency: 'INR',
          amountPaise: input.amountPaise,
          direction: 'credit',
          actorUserId: input.actorUserId,
        });

        const [payment] = await tx
          .insert(feePayments)
          .values({
            id: paymentId,
            institutionId: input.institutionId,
            studentId: record.studentId,
            feeRecordId: record.id,
            academicSessionId: record.academicSessionId,
            financialEventId: event.id,
            paymentMethodId: input.paymentMethodId,
            amountPaise: input.amountPaise,
            currency: 'INR',
            paidOn: input.paidOn,
            recordedByUserId: input.actorUserId,
            idempotencyKey: input.idempotencyKey,
            requestFingerprint: fingerprint,
            externalReference: input.externalReference ?? null,
            notes: input.notes ?? null,
          })
          .returning({ id: feePayments.id });

        const nextPaid = alreadyPaid + input.amountPaise;
        const remainingBalancePaise = record.amountPaise - nextPaid;
        const nextStatus =
          nextPaid === record.amountPaise ? 'paid' : nextPaid > 0 ? 'partially_paid' : 'due';

        await tx.update(feeRecords).set({ status: nextStatus }).where(eq(feeRecords.id, record.id));

        await tx.insert(auditEvents).values({
          institutionId: input.institutionId,
          actorUserId: input.actorUserId,
          action: 'fees.payment.recorded',
          resourceType: 'fee_payment',
          resourceId: payment.id,
          metadata: { amountPaise: input.amountPaise, feeRecordId: record.id },
        });

        return {
          paymentId: payment.id,
          newStatus: nextStatus,
          paidAmountPaise: nextPaid,
          remainingBalancePaise,
          idempotentReplay: false,
        };
      });
    } catch (error) {
      const pgCode =
        (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;
      if (pgCode === '23505') {
        const replay = await loadExistingPaymentReplay(
          db,
          input.institutionId,
          input.idempotencyKey,
          fingerprint,
        );
        if (replay) return replay;
      }
      throw error;
    }
  },

  async listSelectableStudents(institutionId) {
    return db
      .select({
        id: students.id,
        fullName: students.fullName,
        admissionNumber: students.admissionNumber,
      })
      .from(students)
      .where(and(eq(students.institutionId, institutionId), eq(students.status, 'active')))
      .orderBy(asc(students.fullName), asc(students.id));
  },

  async getStudentFees(institutionId, studentId) {
    const rows = await db
      .select({
        id: feeRecords.id,
        studentId: feeRecords.studentId,
        academicSessionId: feeRecords.academicSessionId,
        feeCategoryId: feeRecords.feeCategoryId,
        title: feeRecords.title,
        amountPaise: feeRecords.amountPaise,
        currency: feeRecords.currency,
        dueDate: feeRecords.dueDate,
        status: feeRecords.status,
      })
      .from(feeRecords)
      .where(and(eq(feeRecords.institutionId, institutionId), eq(feeRecords.studentId, studentId)))
      .orderBy(asc(feeRecords.createdAt), asc(feeRecords.id));

    const paymentRows = await db
      .select({
        id: feePayments.id,
        feeRecordId: feePayments.feeRecordId,
        paymentMethodId: feePayments.paymentMethodId,
        paymentMethodName: institutionPaymentMethods.name,
        amountPaise: feePayments.amountPaise,
        currency: feePayments.currency,
        paidOn: feePayments.paidOn,
        recordedAt: feePayments.recordedAt,
      })
      .from(feePayments)
      .leftJoin(
        institutionPaymentMethods,
        and(
          eq(institutionPaymentMethods.institutionId, feePayments.institutionId),
          eq(institutionPaymentMethods.id, feePayments.paymentMethodId),
        ),
      )
      .where(
        and(
          eq(feePayments.institutionId, institutionId),
          eq(feePayments.studentId, studentId),
          eq(feePayments.status, 'posted'),
        ),
      )
      .orderBy(asc(feePayments.paidOn), asc(feePayments.recordedAt), asc(feePayments.id));

    const paymentsByRecord = new Map<string, StudentFeePaymentItem[]>();
    const paidByRecord = new Map<string, number>();
    for (const p of paymentRows) {
      if (!p.feeRecordId) continue;
      const list = paymentsByRecord.get(p.feeRecordId) ?? [];
      list.push({
        id: p.id,
        feeRecordId: p.feeRecordId,
        paymentMethodId: p.paymentMethodId,
        paymentMethodName: p.paymentMethodName ?? null,
        amountPaise: p.amountPaise,
        currency: p.currency,
        paidOn: p.paidOn,
        recordedAt: p.recordedAt,
      });
      paymentsByRecord.set(p.feeRecordId, list);
      paidByRecord.set(p.feeRecordId, (paidByRecord.get(p.feeRecordId) ?? 0) + p.amountPaise);
    }

    return rows.map((r) => {
      const paidAmountPaise = paidByRecord.get(r.id) ?? 0;
      return {
        ...r,
        paidAmountPaise,
        remainingBalancePaise: r.amountPaise - paidAmountPaise,
        payments: paymentsByRecord.get(r.id) ?? [],
      };
    });
  },

  async getCollectionSummary(institutionId, academicSessionId) {
    const chargeCond = academicSessionId
      ? and(
          eq(feeRecords.institutionId, institutionId),
          eq(feeRecords.academicSessionId, academicSessionId),
        )
      : eq(feeRecords.institutionId, institutionId);
    const payCond = academicSessionId
      ? and(
          eq(feePayments.institutionId, institutionId),
          eq(feePayments.status, 'posted'),
          eq(feeRecords.academicSessionId, academicSessionId),
        )
      : and(eq(feePayments.institutionId, institutionId), eq(feePayments.status, 'posted'));

    const [chargeRow] = await db
      .select({
        totalChargedPaise: sql<string>`COALESCE(SUM(${feeRecords.amountPaise}), 0)::bigint`,
      })
      .from(feeRecords)
      .where(chargeCond);
    const [payRow] = await db
      .select({
        totalCollectedPaise: sql<string>`COALESCE(SUM(${feePayments.amountPaise}), 0)::bigint`,
      })
      .from(feePayments)
      .innerJoin(
        feeRecords,
        and(
          eq(feeRecords.institutionId, feePayments.institutionId),
          eq(feeRecords.id, feePayments.feeRecordId),
        ),
      )
      .where(payCond);

    const charged = toSafeInt(chargeRow?.totalChargedPaise);
    const collected = toSafeInt(payRow?.totalCollectedPaise);
    return {
      totalChargedPaise: charged,
      totalCollectedPaise: collected,
      outstandingPaise: charged - collected,
    };
  },
};
