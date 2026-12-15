import express from 'express';

export const app = express();

app.disable('x-powered-by');

// Liveness only: this endpoint does not claim database or dependency health.
app.get('/api/v1/health', (_request, response) => {
  response.status(200).json({ status: 'ok' });
});
