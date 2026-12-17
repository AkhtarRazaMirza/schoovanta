import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer } from '../src/config/server.js';

describe('student and guardian API access controls', () => {
  const app = createServer();

  it('requires authentication before listing students', async () => {
    const response = await request(app).get('/api/v1/people/students');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before admitting a student', async () => {
    const response = await request(app)
      .post('/api/v1/people/students')
      .send({ fullName: 'Test Student' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before reading guardian contacts', async () => {
    const response = await request(app).get(
      '/api/v1/people/students/11111111-1111-4111-8111-111111111111/guardians',
    );
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before archiving a student', async () => {
    const response = await request(app)
      .post('/api/v1/people/students/11111111-1111-4111-8111-111111111111/archive')
      .send({ effectiveDate: '2026-12-16' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});
