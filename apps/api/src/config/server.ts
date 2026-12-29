import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express } from 'express';
import { env } from './env.js';
import { createAuthRouter } from '../modules/auth/router.js';
import { createCsrfAndOriginMiddleware } from '../modules/auth/csrf.js';
import { createSchoolRouter } from '../modules/school/router.js';
import { createPeopleRouter } from '../modules/people/router.js';
import { createFinanceRouter } from '../modules/finance/router.js';
import { createAttendanceRouter } from '../modules/attendance/router.js';
import { createDashboardRouter } from '../modules/dashboard/router.js';
import { createAdministratorDashboardRouter } from '../modules/dashboard/administrator-router.js';
import { createFeesRouter } from '../modules/fees/router.js';
import { createImportsRouter } from '../modules/imports/router.js';
import {
  createInstitutionsRouter,
  createPlatformInstitutionsRouter,
} from '../modules/institutions/router.js';
import {
  createPlatformSchoolRegistrationRouter,
  createPublicSchoolRegistrationRouter,
} from '../modules/institutions/school-registration-router.js';
import { createPlatformRouter } from '../modules/platform/router.js';
import { sendError, sendSuccess } from '../http/responses.js';
import { createErrorHandler } from '../http/error-handler.js';
import { logRequestCompleted } from '../http/logger.js';
import { createReadinessCheck, type ReadinessCheck } from './readiness.js';

export function createServer(
  checkDatabase: ReadinessCheck = async () => {
    throw new Error('Readiness check is not configured.');
  },
): Express {
  const app = express();

  app.disable('x-powered-by');

  app.use((_request, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use((request, response, next) => {
    const requestId = randomUUID();
    const startedAt = process.hrtime.bigint();
    response.locals.requestId = requestId;
    response.setHeader('x-request-id', requestId);

    response.once('finish', () => {
      const routePath = request.route?.path;
      const route = typeof routePath === 'string' ? `${request.baseUrl}${routePath}` : 'unmatched';
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      logRequestCompleted({
        requestId,
        method: request.method,
        route,
        statusCode: response.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      });
    });

    next();
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        // Requests without a browser Origin header are not subject to browser CORS checks.
        if (!origin || origin === env.CLIENT_URL) {
          callback(null, true);
          return;
        }

        callback(null, false);
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '256kb' }));

  app.use((request, response, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      next();
      return;
    }
    const origin = request.header('origin');
    if (origin && origin !== env.CLIENT_URL) {
      sendError(response, 403, 'ORIGIN_NOT_ALLOWED', 'This request origin is not allowed.');
      return;
    }
    next();
  });

  const cookieMutationCsrfGuard = createCsrfAndOriginMiddleware({
    allowedOrigin: env.CLIENT_URL,
    onlyWhenAuthCookiePresent: true,
  });

  app.use('/api/v1/auth', createAuthRouter());
  app.use('/api/v1/school-registration', createPublicSchoolRegistrationRouter());
  app.use(
    '/api/v1/platform/school-requests',
    cookieMutationCsrfGuard,
    createPlatformSchoolRegistrationRouter(),
  );
  app.use(
    '/api/v1/platform/institutions',
    cookieMutationCsrfGuard,
    createPlatformInstitutionsRouter(),
  );
  app.use('/api/v1/platform', cookieMutationCsrfGuard, createPlatformRouter());
  app.use('/api/v1/institutions', cookieMutationCsrfGuard, createInstitutionsRouter());
  app.use('/api/v1/school', cookieMutationCsrfGuard, createSchoolRouter());
  app.use('/api/v1/people', cookieMutationCsrfGuard, createPeopleRouter());
  app.use('/api/v1/imports', cookieMutationCsrfGuard, createImportsRouter());
  app.use('/api/v1/fees', cookieMutationCsrfGuard, createFeesRouter());
  app.use('/api/v1/finance', cookieMutationCsrfGuard, createFinanceRouter());
  app.use('/api/v1/attendance', cookieMutationCsrfGuard, createAttendanceRouter());
  app.use('/api/v1/dashboard', cookieMutationCsrfGuard, createDashboardRouter());
  app.use(
    '/api/v1/school-administrator/dashboard',
    cookieMutationCsrfGuard,
    createAdministratorDashboardRouter(),
  );

  // Liveness only: this endpoint does not claim database or dependency health.
  app.get('/api/v1/health', (_request, response) => {
    sendSuccess(response, { status: 'ok' });
  });

  const checkReadiness = createReadinessCheck(checkDatabase);
  app.get('/api/v1/ready', async (_request, response) => {
    const result = await checkReadiness();
    if (!result.ready) {
      sendError(response, 503, 'NOT_READY', 'The API is not ready to serve requests.');
      return;
    }
    sendSuccess(response, { status: 'ready' });
  });

  app.use((_request, response) => {
    sendError(response, 404, 'NOT_FOUND', 'The requested API resource was not found.');
  });

  app.use(createErrorHandler());

  return app;
}
