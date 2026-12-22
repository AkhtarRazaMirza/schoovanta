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
import type { ImportsRepository } from './types.js';

const stageBatchSchema = z
  .object({
    academicSessionId: z.string().uuid(),
    rows: z
      .array(
        z
          .object({
            admissionNo: z.string().trim().min(1).max(60),
            fullName: z.string().trim().min(2).max(160),
            dateOfBirth: z.iso.date().optional(),
            gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']).optional(),
            classOfferingId: z.string().uuid().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();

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
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const checksum = createHash('sha256')
          .update(JSON.stringify(parsed.data.rows))
          .digest('hex');
        const batch = await repository.stageBatch({
          institutionId: auth.institution!.id,
          academicSessionId: parsed.data.academicSessionId,
          actorUserId: auth.user.id,
          sourceChecksum: checksum,
          rows: parsed.data.rows,
          now: new Date(),
        });
        sendSuccess(response, batch, 201);
      } catch (error) {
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
      if (!z.string().uuid().safeParse(batchId).success) {
        sendError(response, 400, 'VALIDATION_ERROR', 'Invalid batchId.');
        return;
      }
      const auth = (request as AuthenticatedRequest).auth!;
      try {
        const res = await repository.approveBatch({
          institutionId: auth.institution!.id,
          batchId,
          actorUserId: auth.user.id,
          now: new Date(),
        });
        if (res === 'not_found') {
          sendError(response, 404, 'IMPORT_BATCH_NOT_FOUND', 'Import batch not found.');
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
        sendSuccess(response, { committed: true, committedRows: res.committedRows });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
