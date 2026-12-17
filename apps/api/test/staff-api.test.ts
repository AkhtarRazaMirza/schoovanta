import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer } from '../src/config/server.js';

describe('staff and teacher assignment API access controls', () => {
  const app = createServer();

  it('requires authentication before listing staff', async () => {
    const response = await request(app).get('/api/v1/people/staff');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating staff', async () => {
    const response = await request(app)
      .post('/api/v1/people/staff')
      .send({ fullName: 'Teacher One' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before managing teacher assignments', async () => {
    const response = await request(app).post('/api/v1/people/teacher-assignments').send({});
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});
