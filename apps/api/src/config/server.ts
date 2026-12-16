import cors from 'cors';
import express, { type Express } from 'express';
import { env } from './env.js';

export function createServer(): Express {
  const app = express();

  app.disable('x-powered-by');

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
    }),
  );

  app.use(express.json());

  // Liveness only: this endpoint does not claim database or dependency health.
  app.get('/api/v1/health', (_request, response) => {
    response.status(200).json({ status: 'ok' });
  });

  return app;
}
