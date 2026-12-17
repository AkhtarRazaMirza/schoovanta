import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer } from '../src/config/server.js';

describe('fee plan and student billing API access controls', () => {
  const app = createServer();

  it('requires authentication before listing fee plans', async () => {
    const response = await request(app).get('/api/v1/finance/plans');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating fee categories', async () => {
    const response = await request(app)
      .post('/api/v1/finance/categories')
      .send({ code: 'TUITION', name: 'Tuition' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before assigning student charges', async () => {
    const response = await request(app).post('/api/v1/finance/assignments').send({});
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before recording a payment', async () => {
    const response = await request(app).post('/api/v1/finance/payments').send({});
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating a daily reconciliation', async () => {
    const response = await request(app).post('/api/v1/finance/reconciliation/daily').send({});
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before reading financial student context', async () => {
    const response = await request(app).get(
      '/api/v1/finance/students?academicSessionId=11111111-1111-4111-8111-111111111111',
    );
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});
