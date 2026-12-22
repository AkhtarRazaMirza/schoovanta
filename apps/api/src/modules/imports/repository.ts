import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import {
  auditEvents,
  classOfferings,
  importBatches,
  importRows,
  studentEnrollments,
  students,
} from '../../db/schema.js';
import type { ImportsRepository } from './types.js';

export const importsRepository: ImportsRepository = {
  async stageBatch(input) {
    return db.transaction(async (tx) => {
      const normalizedAdmissions = input.rows.map((r) => r.admissionNo.trim().toLowerCase());
      const existingStudents =
        normalizedAdmissions.length > 0
          ? await tx
              .select({ admissionNumber: students.admissionNumber })
              .from(students)
              .where(
                and(
                  eq(students.institutionId, input.institutionId),
                  inArray(sql`lower(${students.admissionNumber})`, normalizedAdmissions),
                ),
              )
          : [];
      const existingSet = new Set(
        existingStudents
          .map((s) => s.admissionNumber?.toLowerCase())
          .filter((v): v is string => Boolean(v)),
      );
      const seenInBatch = new Set<string>();

      let validRows = 0;
      let errorRows = 0;
      let duplicateRows = 0;

      const evaluatedRows = input.rows.map((row, idx) => {
        const adm = row.admissionNo.trim().toLowerCase();
        const errors: string[] = [];
        if (!adm || row.fullName.trim().length < 2) {
          errors.push('Missing admissionNo or fullName.');
        }
        const isDuplicate = existingSet.has(adm) || seenInBatch.has(adm);
        if (isDuplicate) {
          duplicateRows += 1;
          errors.push('Duplicate admission number.');
        }
        seenInBatch.add(adm);

        if (errors.length === 0) validRows += 1;
        else errorRows += 1;

        return {
          rowNumber: idx + 1,
          rawData: row as unknown as Record<string, unknown>,
          normalizedData: {
            admissionNo: row.admissionNo.trim(),
            fullName: row.fullName.trim(),
            dateOfBirth: row.dateOfBirth ?? null,
            gender: row.gender ?? null,
            classOfferingId: row.classOfferingId ?? null,
          },
          validationErrors: errors,
          outcome: null as 'created' | 'updated' | 'skipped' | 'failed' | 'conflict' | null,
          errorMessage: errors.length > 0 ? errors.join(' ') : null,
        };
      });

      const batchStatus = errorRows === 0 ? 'validated' : 'review_required';
      const validationSummary = { validRows, errorRows, duplicateRows };

      const [batch] = await tx
        .insert(importBatches)
        .values({
          institutionId: input.institutionId,
          academicSessionId: input.academicSessionId,
          uploadedByUserId: input.actorUserId,
          status: 'created',
          sourceChecksum: input.sourceChecksum,
          totalRows: input.rows.length,
          validationSummary,
          uploadedAt: input.now,
        })
        .returning({ id: importBatches.id });

      if (evaluatedRows.length > 0) {
        await tx.insert(importRows).values(
          evaluatedRows.map((r) => ({
            institutionId: input.institutionId,
            importBatchId: batch.id,
            ...r,
          })),
        );
      }

      await tx
        .update(importBatches)
        .set({ status: 'uploaded' })
        .where(eq(importBatches.id, batch.id));

      await tx
        .update(importBatches)
        .set({ status: batchStatus })
        .where(eq(importBatches.id, batch.id));

      await tx.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'imports.batch.staged',
        resourceType: 'import_batch',
        resourceId: batch.id,
        metadata: validationSummary,
      });

      return {
        id: batch.id,
        status: batchStatus,
        totalRows: input.rows.length,
        validRows,
        errorRows,
        duplicateRows,
        validationSummary,
      };
    });
  },

  async getBatch(institutionId, batchId) {
    const [batch] = await db
      .select({
        id: importBatches.id,
        status: importBatches.status,
        totalRows: importBatches.totalRows,
        validationSummary: importBatches.validationSummary,
      })
      .from(importBatches)
      .where(and(eq(importBatches.institutionId, institutionId), eq(importBatches.id, batchId)))
      .limit(1);
    if (!batch) return undefined;
    const summary = batch.validationSummary as {
      validRows?: number;
      errorRows?: number;
      duplicateRows?: number;
    };
    return {
      id: batch.id,
      status: batch.status,
      totalRows: batch.totalRows,
      validRows: summary.validRows ?? 0,
      errorRows: summary.errorRows ?? 0,
      duplicateRows: summary.duplicateRows ?? 0,
      validationSummary: batch.validationSummary,
    };
  },

  async approveBatch({ institutionId, batchId, actorUserId, now }) {
    return db.transaction(async (tx) => {
      const [batch] = await tx
        .select({ id: importBatches.id, status: importBatches.status })
        .from(importBatches)
        .where(and(eq(importBatches.institutionId, institutionId), eq(importBatches.id, batchId)))
        .for('update')
        .limit(1);
      if (!batch) return 'not_found' as const;
      if (batch.status !== 'validated' && batch.status !== 'review_required') {
        return 'invalid_state' as const;
      }

      await tx
        .update(importBatches)
        .set({ status: 'approved', approvedByUserId: actorUserId, approvedAt: now })
        .where(eq(importBatches.id, batch.id));

      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: 'imports.batch.approved',
        resourceType: 'import_batch',
        resourceId: batch.id,
        metadata: {},
      });
      return 'approved' as const;
    });
  },

  async commitBatch({ institutionId, batchId, actorUserId, now }) {
    return db.transaction(async (tx) => {
      const [batch] = await tx
        .select({
          id: importBatches.id,
          status: importBatches.status,
          academicSessionId: importBatches.academicSessionId,
        })
        .from(importBatches)
        .where(and(eq(importBatches.institutionId, institutionId), eq(importBatches.id, batchId)))
        .for('update')
        .limit(1);
      if (!batch) return { ok: false as const, reason: 'not_found' as const };
      if (batch.status !== 'approved' && batch.status !== 'commit_failed') {
        return { ok: false as const, reason: 'not_approved' as const };
      }

      await tx
        .update(importBatches)
        .set({ status: 'committing' })
        .where(eq(importBatches.id, batch.id));

      const allRows = await tx
        .select({
          id: importRows.id,
          normalizedData: importRows.normalizedData,
          validationErrors: importRows.validationErrors,
        })
        .from(importRows)
        .where(
          and(
            eq(importRows.institutionId, institutionId),
            eq(importRows.importBatchId, batch.id),
            isNull(importRows.outcome),
          ),
        );

      const admissionDate = now.toISOString().slice(0, 10);
      let committedRows = 0;
      for (const row of allRows) {
        if (row.validationErrors.length > 0) {
          await tx.update(importRows).set({ outcome: 'skipped' }).where(eq(importRows.id, row.id));
          continue;
        }
        const payload = row.normalizedData as {
          admissionNo: string;
          fullName: string;
          dateOfBirth: string | null;
          classOfferingId: string | null;
        } | null;
        if (!payload) continue;

        const [inserted] = await tx
          .insert(students)
          .values({
            institutionId,
            admissionNumber: payload.admissionNo,
            fullName: payload.fullName,
            dateOfBirth: payload.dateOfBirth,
            admissionDate,
            status: 'active',
          })
          .onConflictDoNothing()
          .returning({ id: students.id });

        if (inserted) {
          committedRows += 1;
          if (payload.classOfferingId && batch.academicSessionId) {
            const [offering] = await tx
              .select({ schoolClassId: classOfferings.schoolClassId })
              .from(classOfferings)
              .where(
                and(
                  eq(classOfferings.institutionId, institutionId),
                  eq(classOfferings.id, payload.classOfferingId),
                  eq(classOfferings.academicSessionId, batch.academicSessionId),
                ),
              )
              .limit(1);
            if (offering) {
              await tx
                .insert(studentEnrollments)
                .values({
                  institutionId,
                  studentId: inserted.id,
                  classOfferingId: payload.classOfferingId,
                  schoolClassId: offering.schoolClassId,
                  academicSessionId: batch.academicSessionId,
                  startsOn: admissionDate,
                  createdByUserId: actorUserId,
                  status: 'active',
                })
                .onConflictDoNothing();
            }
          }
        }
        await tx
          .update(importRows)
          .set({ outcome: inserted ? 'created' : 'skipped' })
          .where(eq(importRows.id, row.id));
      }

      await tx
        .update(importBatches)
        .set({ status: 'committed', committedAt: now })
        .where(eq(importBatches.id, batch.id));

      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: 'imports.batch.committed',
        resourceType: 'import_batch',
        resourceId: batch.id,
        metadata: { committedRows },
      });

      return { ok: true as const, committedRows };
    });
  },
};
