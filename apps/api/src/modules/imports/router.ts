import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { sendError, sendSuccess } from '../../http/responses.js';
import {
  createRequireInstitution,
  createRequireSession,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth/middleware.js';
import { authRepository } from '../auth/repository.js';
import type { AuthRepository } from '../auth/types.js';
import { importsRepository } from './repository.js';
import type { ImportBatchRowInput, ImportsRepository } from './types.js';

const rowInputSchema = z
  .object({
    admissionNo: z.string().trim().min(1).max(60),
    fullName: z.string().trim().min(2).max(160),
    admissionDate: z.iso.date().optional(),
    dateOfBirth: z.iso.date().optional(),
    gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']).optional(),
    classOfferingId: z.string().uuid().optional(),
    sectionOfferingId: z.string().uuid().optional(),
  })
  .strict();

const stageBatchSchema = z
  .object({
    academicSessionId: z.string().uuid(),
    rows: z.array(rowInputSchema).min(1).max(1000).optional(),
    csvContent: z.string().min(1).max(5_000_000).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.rows || v.csvContent), {
    message: 'Provide either rows or csvContent.',
  });

const approveBatchSchema = z
  .object({
    resolutions: z
      .array(
        z
          .object({
            rowId: z.string().uuid(),
            decision: z.enum(['skip', 'create']),
          })
          .strict(),
      )
      .max(1000)
      .optional(),
  })
  .strict()
  .optional();

function neutralizeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function parseImportCsv(csvContent: string): ImportBatchRowInput[] {
  const lines = csvContent
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2 || lines.length - 1 > 1000) {
    throw new Error('CSV must contain a header and between 1 and 1000 data rows.');
  }
  const splitCsvLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"' && inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };
  const headers = splitCsvLine(lines[0]).map((h) => h.trim());
  const rows: ImportBatchRowInput[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i]);
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (cells[idx]) record[h] = cells[idx];
    });
    const parsed = rowInputSchema.parse(record);
    rows.push(parsed);
  }
  return rows;
}

export function createImportsRouter(
  repository: ImportsRepository = importsRepository,
  authRepo: AuthRepository = authRepository,
): Router {
  const router = Router();
  const requireSchool = [createRequireSession(authRepo), createRequireInstitution(authRepo)];

  router.post(
    '/batches',
    ...requireSchool,
    requirePermission('student.import'),
    async (request, response, next) => {
      const parsed = stageBatchSchema.safeParse(request.body);
      if (!parsed.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Provide valid import batch rows.');
        return;
      }
      let rows: ImportBatchRowInput[];
      try {
        rows = parsed.data.rows ?? parseImportCsv(parsed.data.csvContent!);
      } catch {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid CSV import payload.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const checksum = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
        const batch = await repository.stageBatch({
          institutionId: auth.institution!.id,
          academicSessionId: parsed.data.academicSessionId,
          actorUserId: auth.user.id,
          sourceChecksum: checksum,
          rows,
          now: new Date(),
        });
        sendSuccess(response, batch, 201);
      } catch (error) {
        if ((error as { code?: string }).code === 'ACADEMIC_SESSION_NOT_FOUND') {
          sendError(
            response,
            404,
            'ACADEMIC_SESSION_NOT_FOUND',
            'Academic session not found in this school.',
          );
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    '/batches/:batchId',
    ...requireSchool,
    requirePermission('student.import'),
    async (request, response, next) => {
      const batchId = String(request.params.batchId ?? '');
      if (!z.string().uuid().safeParse(batchId).success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid batchId.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const batch = await repository.getBatch(auth.institution!.id, batchId);
        if (!batch) {
          sendError(response, 404, 'IMPORT_BATCH_NOT_FOUND', 'Import batch not found.');
          return;
        }
        sendSuccess(response, batch);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/batches/:batchId/approve',
    ...requireSchool,
    requirePermission('student.import.approve'),
    async (request, response, next) => {
      const batchId = String(request.params.batchId ?? '');
      const parsedBody = approveBatchSchema.safeParse(
        Object.keys((request.body as Record<string, unknown>) ?? {}).length === 0
          ? undefined
          : request.body,
      );
      if (!z.string().uuid().safeParse(batchId).success || !parsedBody.success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid batchId or resolution payload.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.approveBatch({
          institutionId: auth.institution!.id,
          batchId,
          actorUserId: auth.user.id,
          now: new Date(),
          resolutions: parsedBody.data?.resolutions,
        });
        if (res === 'not_found') {
          sendError(response, 404, 'IMPORT_BATCH_NOT_FOUND', 'Import batch not found.');
          return;
        }
        if (res === 'unresolved_duplicates') {
          sendError(
            response,
            409,
            'UNRESOLVED_LIKELY_DUPLICATES',
            'Resolve all likely duplicate rows before approving this batch.',
          );
          return;
        }
        if (res === 'invalid_state') {
          sendError(response, 409, 'INVALID_BATCH_STATE', 'Batch cannot be approved.');
          return;
        }
        sendSuccess(response, { approved: true });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/batches/:batchId/commit',
    ...requireSchool,
    requirePermission('student.import.approve'),
    async (request, response, next) => {
      const batchId = String(request.params.batchId ?? '');
      if (!z.string().uuid().safeParse(batchId).success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid batchId.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.commitBatch({
          institutionId: auth.institution!.id,
          batchId,
          actorUserId: auth.user.id,
          now: new Date(),
        });
        if (!res.ok) {
          sendError(
            response,
            res.reason === 'not_found' ? 404 : 409,
            res.reason === 'not_found' ? 'IMPORT_BATCH_NOT_FOUND' : 'IMPORT_BATCH_NOT_APPROVED',
            'Batch must be approved before committing.',
          );
          return;
        }
        sendSuccess(response, {
          committed: true,
          committedRows: res.committedRows,
          alreadyCommitted: res.alreadyCommitted ?? false,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/batches/:batchId/reconciliation',
    ...requireSchool,
    requirePermission('student.import'),
    async (request, response, next) => {
      const batchId = String(request.params.batchId ?? '');
      if (!z.string().uuid().safeParse(batchId).success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid batchId.');
        return;
      }
      if (!repository.getReconciliationReport) {
        sendError(response, 503, 'REPORT_UNAVAILABLE', 'Reconciliation report unavailable.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const report = await repository.getReconciliationReport(auth.institution!.id, batchId);
        if (!report) {
          sendError(response, 404, 'IMPORT_BATCH_NOT_FOUND', 'Import batch not found.');
          return;
        }
        if (request.query.format === 'csv') {
          const header = ['rowNumber', 'admissionNo', 'fullName', 'outcome', 'errorMessage'].join(
            ',',
          );
          const lines = report.rows.map((r) =>
            [
              neutralizeCsvCell(r.rowNumber),
              neutralizeCsvCell(r.admissionNo),
              neutralizeCsvCell(r.fullName),
              neutralizeCsvCell(r.outcome ?? 'pending'),
              neutralizeCsvCell(r.errorMessage),
            ].join(','),
          );
          response.setHeader('Content-Type', 'text/csv; charset=utf-8');
          response.status(200).send([header, ...lines].join('\n'));
          return;
        }
        sendSuccess(response, report);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
