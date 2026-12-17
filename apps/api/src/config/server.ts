import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { env } from './env.js';
import { createAuthRouter } from '../modules/auth/router.js';
import { createSchoolRouter } from '../modules/school/router.js';
import { createPeopleRouter } from '../modules/people/router.js';
import { createFinanceRouter } from '../modules/finance/router.js';
import { createAttendanceRouter } from '../modules/attendance/router.js';
import { sendError, sendSuccess } from '../http/responses.js';

export function createServer(): Express {
  const app = express();

  app.disable('x-powered-by');

  app.use((_request, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use((_request, response, next) => {
    const requestId = randomUUID();
    response.locals.requestId = requestId;
    response.setHeader('x-request-id', requestId);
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

  app.use('/api/v1/auth', createAuthRouter());
  app.use('/api/v1/school', createSchoolRouter());
  app.use('/api/v1/people', createPeopleRouter());
  app.use('/api/v1/finance', createFinanceRouter());
  app.use('/api/v1/attendance', createAttendanceRouter());

  // Liveness only: this endpoint does not claim database or dependency health.
  app.get('/api/v1/health', (_request, response) => {
    sendSuccess(response, { status: 'ok' });
  });

  app.use((_request, response) => {
    sendError(response, 404, 'NOT_FOUND', 'The requested API resource was not found.');
  });

  const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    const failure = error as { type?: string; status?: number };
    const status =
      failure.type === 'entity.parse.failed' ? 400 : failure.status === 413 ? 413 : 500;
    const code =
      status === 400
        ? 'MALFORMED_JSON'
        : status === 413
          ? 'PAYLOAD_TOO_LARGE'
          : 'INTERNAL_SERVER_ERROR';
    const message =
      status === 400
        ? 'The request body contains invalid JSON.'
        : status === 413
          ? 'The request payload is too large.'
          : 'An unexpected error occurred.';
    sendError(response, status, code, message);
  };
  app.use(errorHandler);

  return app;
}
