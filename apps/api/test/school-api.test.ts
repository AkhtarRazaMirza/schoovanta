import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer } from '../src/config/server.js';

describe('academic setup API access controls', () => {
  const app = createServer();

  it('requires authentication before reading school workspace details', async () => {
    const response = await request(app).get('/api/v1/school/institution');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before listing academic sessions', async () => {
    const response = await request(app).get('/api/v1/school/academic-sessions');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating academic sessions', async () => {
    const response = await request(app)
      .post('/api/v1/school/academic-sessions')
      .send({ name: '2027–28', startsOn: '2027-04-01', endsOn: '2028-03-31' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before listing classes and sections', async () => {
    const [classes, sections] = await Promise.all([
      request(app).get('/api/v1/school/classes'),
      request(app).get('/api/v1/school/sections'),
    ]);
    expect(classes.status).toBe(401);
    expect(classes.body.error.code).toBe('UNAUTHENTICATED');
    expect(sections.status).toBe(401);
    expect(sections.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('requires authentication before creating classes, offerings and sections', async () => {
    const requests = await Promise.all([
      request(app).post('/api/v1/school/classes').send({ name: 'Class 1', sortOrder: 1 }),
      request(app).post('/api/v1/school/class-offerings').send({}),
      request(app).post('/api/v1/school/sections').send({}),
    ]);
    for (const response of requests) {
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    }
  });
});
