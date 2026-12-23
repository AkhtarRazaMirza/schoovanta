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
import type { FeesRepository } from './types.js';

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
        const err = new Error('Student not found.');
        (err as { code?: string }).code = 'STUDENT_NOT_FOUND';
        throw err;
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
        const err = new Error('Academic session not found.');
        (err as { code?: string }).code = 'ACADEMIC_SESSION_NOT_FOUND';
        throw err;
      }

      const [category] = await tx
        .select({ id: feeCategories.id })
        .from(feeCategories)
        .where(
          and(
            eq(feeCategories.id, input.feeCategoryId),
            eq(feeCategories.institutionId, input.institutionId),
          ),
        )
        .limit(1);
      if (!category) {
        const err = new Error('Fee category not found.');
        (err as { code?: string }).code = 'FEE_CATEGORY_NOT_FOUND';
        throw err;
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
          dueDate: input.dueDate ?? null,
          status: 'due',
        })
        .returning({
          id: feeRecords.id,
          studentId: feeRecords.studentId,
          feeCategoryId: feeRecords.feeCategoryId,
          title: feeRecords.title,
          amountPaise: feeRecords.amountPaise,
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
      };
    });
  },

  async recordManualPayment(input) {
    return db.transaction(async (tx) => {
      const [record] = await tx
        .select({
          id: feeRecords.id,
          amountPaise: feeRecords.amountPaise,
        })
        .from(feeRecords)
        .where(
          and(
            eq(feeRecords.id, input.feeRecordId),
            eq(feeRecords.institutionId, input.institutionId),
            eq(feeRecords.studentId, input.studentId),
          ),
        )
        .for('update')
        .limit(1);

      if (!record) {
        const err = new Error('Fee record not found.');
        (err as { code?: string }).code = 'FEE_RECORD_NOT_FOUND';
        throw err;
      }

      const [paidRow] = await tx
        .select({
          paid: sql<number>`COALESCE(SUM(${feePayments.amountPaise}), 0)::int`,
        })
        .from(feePayments)
        .where(
          and(
            eq(feePayments.institutionId, input.institutionId),
            eq(feePayments.feeRecordId, record.id),
            eq(feePayments.status, 'posted'),
          ),
        );
      const alreadyPaid = paidRow?.paid ?? 0;

      const periodId = await resolveOpenFinancialPeriodId(tx, input.institutionId);
      const paymentId = randomUUID();
      const [event] = await tx
        .insert(financialEvents)
        .values({
          institutionId: input.institutionId,
          studentId: input.studentId,
          academicSessionId: input.academicSessionId,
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
        studentId: input.studentId,
        academicSessionId: input.academicSessionId,
        financialEventId: event.id,
        effectiveDate: input.paidOn,
        currency: 'INR',
        amountPaise: input.amountPaise,
        direction: 'credit',
        actorUserId: input.actorUserId,
      });

      const fingerprint = createHash('sha256')
        .update(
          JSON.stringify({
            feeRecordId: record.id,
            studentId: input.studentId,
            amountPaise: input.amountPaise,
            paidOn: input.paidOn,
            paymentMethodId: input.paymentMethodId,
          }),
        )
        .digest('hex');

      const [payment] = await tx
        .insert(feePayments)
        .values({
          id: paymentId,
          institutionId: input.institutionId,
          studentId: input.studentId,
          feeRecordId: record.id,
          academicSessionId: input.academicSessionId,
          financialEventId: event.id,
          paymentMethodId: input.paymentMethodId,
          amountPaise: input.amountPaise,
          paidOn: input.paidOn,
          recordedByUserId: input.actorUserId,
          idempotencyKey: input.idempotencyKey,
          requestFingerprint: fingerprint,
          externalReference: input.externalReference ?? null,
          notes: input.notes ?? null,
        })
        .returning({ id: feePayments.id });

      const nextPaid = alreadyPaid + input.amountPaise;
      const nextStatus =
        nextPaid >= record.amountPaise ? 'paid' : nextPaid > 0 ? 'partially_paid' : 'due';

      await tx.update(feeRecords).set({ status: nextStatus }).where(eq(feeRecords.id, record.id));

      await tx.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'fees.payment.recorded',
        resourceType: 'fee_payment',
        resourceId: payment.id,
        metadata: { amountPaise: input.amountPaise, feeRecordId: record.id },
      });

      return { paymentId: payment.id, newStatus: nextStatus, paidAmountPaise: nextPaid };
    });
  },

  async getStudentFees(institutionId, studentId) {
    const rows = await db
      .select({
        id: feeRecords.id,
        studentId: feeRecords.studentId,
        feeCategoryId: feeRecords.feeCategoryId,
        title: feeRecords.title,
        amountPaise: feeRecords.amountPaise,
        dueDate: feeRecords.dueDate,
        status: feeRecords.status,
      })
      .from(feeRecords)
      .where(and(eq(feeRecords.institutionId, institutionId), eq(feeRecords.studentId, studentId)))
      .orderBy(asc(feeRecords.createdAt));

    const paymentSums = await db
      .select({
        feeRecordId: feePayments.feeRecordId,
        paid: sql<number>`COALESCE(SUM(${feePayments.amountPaise}), 0)::int`,
      })
      .from(feePayments)
      .where(
        and(
          eq(feePayments.institutionId, institutionId),
          eq(feePayments.studentId, studentId),
          eq(feePayments.status, 'posted'),
        ),
      )
      .groupBy(feePayments.feeRecordId);
    const paidByRecord = new Map(paymentSums.map((p) => [p.feeRecordId, p.paid]));

    return rows.map((r) => ({
      ...r,
      paidAmountPaise: paidByRecord.get(r.id) ?? 0,
    }));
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
          eq(feePayments.academicSessionId, academicSessionId),
          eq(feePayments.status, 'posted'),
        )
      : and(eq(feePayments.institutionId, institutionId), eq(feePayments.status, 'posted'));

    const [chargeRow] = await db
      .select({
        totalChargedPaise: sql<number>`COALESCE(SUM(${feeRecords.amountPaise}), 0)::int`,
      })
      .from(feeRecords)
      .where(chargeCond);
    const [payRow] = await db
      .select({
        totalCollectedPaise: sql<number>`COALESCE(SUM(${feePayments.amountPaise}), 0)::int`,
      })
      .from(feePayments)
      .where(payCond);

    const charged = chargeRow?.totalChargedPaise ?? 0;
    const collected = payRow?.totalCollectedPaise ?? 0;
    return {
      totalChargedPaise: charged,
      totalCollectedPaise: collected,
      outstandingPaise: Math.max(0, charged - collected),
    };
  },
};
