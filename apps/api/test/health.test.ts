import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer } from '../src/config/server.js';

describe('API server', () => {
  const app = createServer();

  it('returns a liveness response without exposing infrastructure details', async () => {
    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: { status: 'ok' },
      meta: { requestId: response.headers['x-request-id'] },
    });
    expect(response.headers['x-request-id']).toBeTruthy();
  });

  it('returns readiness when the injected dependency check succeeds', async () => {
    let checkCount = 0;
    const app = createServer(async () => {
      checkCount += 1;
    });

    const response = await request(app).get('/api/v1/ready');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ status: 'ready' });
    expect(response.body.meta.requestId).toBe(response.headers['x-request-id']);
    expect(checkCount).toBe(1);
  });

  it('returns a generic 503 readiness response when the dependency check fails', async () => {
    const app = createServer(async () => {
      throw new Error('private database host and credentials');
    });

    const response = await request(app).get('/api/v1/ready');

    expect(response.status).toBe(503);
    expect(response.body.error).toMatchObject({
      code: 'NOT_READY',
      message: 'The API is not ready to serve requests.',
    });
    expect(JSON.stringify(response.body)).not.toContain('private database host');
    expect(JSON.stringify(response.body)).not.toContain('credentials');
  });

  it('fails closed when readiness has no dependency check configured', async () => {
    const response = await request(createServer()).get('/api/v1/ready');

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('NOT_READY');
  });

  it('returns a structured not-found response for unknown API routes', async () => {
    const response = await request(app).get('/api/v1/unknown');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('requires authentication before accessing tenant school data', async () => {
    const response = await request(app).get('/api/v1/school/institution');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires an authenticated school membership before returning student data', async () => {
    const response = await request(app).get('/api/v1/people/students');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('allows the configured frontend origin through CORS', async () => {
    const response = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:3000');

    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not allow an unconfigured origin through CORS', async () => {
    const response = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:3001');

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});
