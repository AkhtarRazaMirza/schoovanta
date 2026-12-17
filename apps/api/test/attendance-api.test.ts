import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer } from '../src/config/server.js';

describe('attendance API access controls', () => {
  const app = createServer();

  it('requires authentication before listing attendance sessions', async () => {
    const response = await request(app).get('/api/v1/attendance/sessions?date=2026-12-16');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating an attendance session', async () => {
    const response = await request(app).post('/api/v1/attendance/sessions').send({});
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before marking attendance', async () => {
    const response = await request(app)
      .post('/api/v1/attendance/sessions/11111111-1111-4111-8111-111111111111/records')
      .send({ records: [] });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});
