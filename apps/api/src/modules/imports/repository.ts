import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import {
  academicSessions,
  auditEvents,
  classOfferings,
  importBatches,
  importRows,
  sectionOfferings,
  studentEnrollments,
  studentPlacements,
  students,
} from '../../db/schema.js';
import type { ImportsRepository } from './types.js';

export const importsRepository: ImportsRepository = {
  async stageBatch(input) {
    return db.transaction(async (tx) => {
      const [session] = await tx
        .select({ id: academicSessions.id })
        .from(academicSessions)
        .where(
          and(
            eq(academicSessions.institutionId, input.institutionId),
            eq(academicSessions.id, input.academicSessionId),
          ),
        )
        .limit(1);
      if (!session) {
        const err = new Error('Academic session not found in this school.');
        (err as { code?: string }).code = 'ACADEMIC_SESSION_NOT_FOUND';
        throw err;
      }

      const offeringIds = Array.from(
        new Set(
          input.rows
            .map((r) => r.classOfferingId)
            .filter((v): v is string => typeof v === 'string' && v.length > 0),
        ),
      );
      const offerings =
        offeringIds.length > 0
          ? await tx
              .select({
                id: classOfferings.id,
                schoolClassId: classOfferings.schoolClassId,
                sectionsEnabled: classOfferings.sectionsEnabled,
              })
              .from(classOfferings)
              .where(
                and(
                  eq(classOfferings.institutionId, input.institutionId),
                  eq(classOfferings.academicSessionId, input.academicSessionId),
                  inArray(classOfferings.id, offeringIds),
                ),
              )
          : [];
      const offeringMap = new Map(offerings.map((o) => [o.id, o]));

      const sectionIds = Array.from(
        new Set(
          input.rows
            .map((r) => r.sectionOfferingId)
            .filter((v): v is string => typeof v === 'string' && v.length > 0),
        ),
      );
      const secOfferings =
        sectionIds.length > 0
          ? await tx
              .select({
                id: sectionOfferings.id,
                classOfferingId: sectionOfferings.classOfferingId,
              })
              .from(sectionOfferings)
              .where(
                and(
                  eq(sectionOfferings.institutionId, input.institutionId),
                  eq(sectionOfferings.academicSessionId, input.academicSessionId),
                  inArray(sectionOfferings.id, sectionIds),
                ),
              )
          : [];
      const sectionMap = new Map(secOfferings.map((s) => [s.id, s]));

      const normalizedAdmissions = input.rows.map((r) => r.admissionNo.trim().toLowerCase());
      const existingStudents =
        normalizedAdmissions.length > 0
          ? await tx
              .select({
                admissionNumber: students.admissionNumber,
                fullName: students.fullName,
                dateOfBirth: students.dateOfBirth,
              })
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

      // Also detect likely duplicates by normalized fullName + dateOfBirth
      const dobList = Array.from(
        new Set(
          input.rows
            .map((r) => r.dateOfBirth)
            .filter((v): v is string => typeof v === 'string' && v.length > 0),
        ),
      );
      const existingByDob =
        dobList.length > 0
          ? await tx
              .select({
                fullName: students.fullName,
                dateOfBirth: students.dateOfBirth,
              })
              .from(students)
              .where(
                and(
                  eq(students.institutionId, input.institutionId),
                  inArray(students.dateOfBirth, dobList),
                ),
              )
          : [];
      const likelyDupKeys = new Set(
        existingByDob
          .filter((s) => s.dateOfBirth)
          .map((s) => `${s.fullName.trim().toLowerCase()}|${s.dateOfBirth}`),
      );

      const seenInBatch = new Set<string>();
      const seenNameDobInBatch = new Set<string>();

      let validRows = 0;
      let errorRows = 0;
      let duplicateRows = 0;
      let likelyDuplicateRows = 0;

      const evaluatedRows = input.rows.map((row, idx) => {
        const adm = row.admissionNo.trim().toLowerCase();
        const normName = row.fullName.trim().toLowerCase();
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

        if (row.classOfferingId) {
          const offering = offeringMap.get(row.classOfferingId);
          if (!offering) {
            errors.push('Invalid classOfferingId for this school and session.');
          } else if (offering.sectionsEnabled) {
            const sec = row.sectionOfferingId ? sectionMap.get(row.sectionOfferingId) : undefined;
            if (!sec || sec.classOfferingId !== offering.id) {
              errors.push('Valid sectionOfferingId is required for a sectioned class.');
            }
          } else if (row.sectionOfferingId) {
            errors.push('sectionOfferingId must be omitted for an unsectioned class.');
          }
        } else if (row.sectionOfferingId) {
          errors.push('sectionOfferingId requires classOfferingId.');
        }

        const nameDobKey = row.dateOfBirth ? `${normName}|${row.dateOfBirth}` : null;
        const isLikelyDuplicate =
          !isDuplicate &&
          nameDobKey !== null &&
          (likelyDupKeys.has(nameDobKey) || seenNameDobInBatch.has(nameDobKey));
        if (nameDobKey) seenNameDobInBatch.add(nameDobKey);
        if (isLikelyDuplicate) {
          likelyDuplicateRows += 1;
        }

        if (errors.length === 0) validRows += 1;
        else errorRows += 1;

        return {
          rowNumber: idx + 1,
          rawData: row as unknown as Record<string, unknown>,
          normalizedData: {
            admissionNo: row.admissionNo.trim(),
            fullName: row.fullName.trim(),
            admissionDate: row.admissionDate ?? null,
            dateOfBirth: row.dateOfBirth ?? null,
            gender: row.gender ?? null,
            classOfferingId: row.classOfferingId ?? null,
            sectionOfferingId: row.sectionOfferingId ?? null,
            likelyDuplicate: isLikelyDuplicate,
            reviewDecision: null as 'skip' | 'create' | null,
          },
          validationErrors: errors,
          outcome: null as 'created' | 'updated' | 'skipped' | 'failed' | 'conflict' | null,
          errorMessage:
            errors.length > 0
              ? errors.join(' ')
              : isLikelyDuplicate
                ? 'Likely duplicate (matching fullName and dateOfBirth); requires review.'
                : null,
        };
      });

      const batchStatus =
        errorRows === 0 && likelyDuplicateRows === 0 ? 'validated' : 'review_required';
      const validationSummary = { validRows, errorRows, duplicateRows, likelyDuplicateRows };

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
        likelyDuplicateRows,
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
      likelyDuplicateRows?: number;
    };
    return {
      id: batch.id,
      status: batch.status,
      totalRows: batch.totalRows,
      validRows: summary.validRows ?? 0,
      errorRows: summary.errorRows ?? 0,
      duplicateRows: summary.duplicateRows ?? 0,
      likelyDuplicateRows: summary.likelyDuplicateRows ?? 0,
      validationSummary: batch.validationSummary,
    };
  },

  async approveBatch({ institutionId, batchId, actorUserId, now, resolutions }) {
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

      const resolutionMap = new Map((resolutions ?? []).map((r) => [r.rowId, r.decision]));
      const rows = await tx
        .select({
          id: importRows.id,
          normalizedData: importRows.normalizedData,
          validationErrors: importRows.validationErrors,
        })
        .from(importRows)
        .where(
          and(eq(importRows.institutionId, institutionId), eq(importRows.importBatchId, batch.id)),
        );

      for (const row of rows) {
        const data = row.normalizedData as {
          likelyDuplicate?: boolean;
          reviewDecision?: 'skip' | 'create' | null;
        } | null;
        if (!data?.likelyDuplicate || row.validationErrors.length > 0) continue;
        const decision = resolutionMap.get(row.id) ?? data.reviewDecision ?? null;
        if (!decision) {
          return 'unresolved_duplicates' as const;
        }
        if (resolutionMap.has(row.id)) {
          await tx
            .update(importRows)
            .set({ normalizedData: { ...data, reviewDecision: decision } })
            .where(eq(importRows.id, row.id));
        }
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
        metadata: { resolvedRows: resolutionMap.size },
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
      if (batch.status === 'committed') {
        const committedCountRows = await tx
          .select({ id: importRows.id })
          .from(importRows)
          .where(
            and(
              eq(importRows.institutionId, institutionId),
              eq(importRows.importBatchId, batch.id),
              eq(importRows.outcome, 'created'),
            ),
          );
        return {
          ok: true as const,
          committedRows: committedCountRows.length,
          alreadyCommitted: true,
        };
      }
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
        )
        .orderBy(asc(importRows.rowNumber));

      const defaultAdmissionDate = now.toISOString().slice(0, 10);
      let committedRows = 0;
      for (const row of allRows) {
        if (row.validationErrors.length > 0) {
          await tx.update(importRows).set({ outcome: 'skipped' }).where(eq(importRows.id, row.id));
          continue;
        }
        const payload = row.normalizedData as {
          admissionNo: string;
          fullName: string;
          admissionDate: string | null;
          dateOfBirth: string | null;
          classOfferingId: string | null;
          sectionOfferingId: string | null;
          likelyDuplicate?: boolean;
          reviewDecision?: 'skip' | 'create' | null;
        } | null;
        if (!payload) continue;
        if (payload.likelyDuplicate && payload.reviewDecision !== 'create') {
          await tx.update(importRows).set({ outcome: 'skipped' }).where(eq(importRows.id, row.id));
          continue;
        }

        const admissionDate = payload.admissionDate ?? defaultAdmissionDate;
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
              .select({
                schoolClassId: classOfferings.schoolClassId,
                sectionsEnabled: classOfferings.sectionsEnabled,
              })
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
              const [enrollment] = await tx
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
                .onConflictDoNothing()
                .returning({ id: studentEnrollments.id });

              if (enrollment) {
                await tx.insert(studentPlacements).values({
                  institutionId,
                  studentEnrollmentId: enrollment.id,
                  studentId: inserted.id,
                  classOfferingId: payload.classOfferingId,
                  schoolClassId: offering.schoolClassId,
                  academicSessionId: batch.academicSessionId,
                  sectionOfferingId: offering.sectionsEnabled
                    ? (payload.sectionOfferingId ?? null)
                    : null,
                  sectionsEnabled: offering.sectionsEnabled,
                  startsOn: admissionDate,
                  approvedByUserId: actorUserId,
                });
              }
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

  async getReconciliationReport(institutionId, batchId) {
    const [batch] = await db
      .select({
        id: importBatches.id,
        status: importBatches.status,
        totalRows: importBatches.totalRows,
      })
      .from(importBatches)
      .where(and(eq(importBatches.institutionId, institutionId), eq(importBatches.id, batchId)))
      .limit(1);
    if (!batch) return undefined;

    const rows = await db
      .select({
        rowId: importRows.id,
        rowNumber: importRows.rowNumber,
        normalizedData: importRows.normalizedData,
        outcome: importRows.outcome,
        errorMessage: importRows.errorMessage,
      })
      .from(importRows)
      .where(
        and(eq(importRows.institutionId, institutionId), eq(importRows.importBatchId, batch.id)),
      )
      .orderBy(asc(importRows.rowNumber));

    const counts = { created: 0, skipped: 0, conflict: 0, failed: 0, pending: 0 };
    const mappedRows = rows.map((r) => {
      if (r.outcome === 'created') counts.created += 1;
      else if (r.outcome === 'skipped') counts.skipped += 1;
      else if (r.outcome === 'conflict') counts.conflict += 1;
      else if (r.outcome === 'failed') counts.failed += 1;
      else counts.pending += 1;

      const data = r.normalizedData as { admissionNo?: string; fullName?: string } | null;
      return {
        rowId: r.rowId,
        rowNumber: r.rowNumber,
        admissionNo: data?.admissionNo ?? '',
        fullName: data?.fullName ?? '',
        outcome: r.outcome,
        errorMessage: r.errorMessage,
      };
    });

    return {
      batchId: batch.id,
      status: batch.status,
      totalRows: batch.totalRows,
      counts,
      rows: mappedRows,
    };
  },
};
