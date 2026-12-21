import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer } from '../src/config/server.js';

describe('legacy finance API containment', () => {
  const app = createServer();

  it.each([
    ['GET', '/api/v1/finance/plans'],
    ['POST', '/api/v1/finance/categories'],
    ['POST', '/api/v1/finance/assignments'],
    ['POST', '/api/v1/finance/payments'],
    ['POST', '/api/v1/finance/reconciliation/daily'],
    ['GET', '/api/v1/finance/students?academicSessionId=11111111-1111-4111-8111-111111111111'],
    ['GET', '/api/v1/finance/payment-methods'],
    ['GET', '/api/v1/finance/students/11111111-1111-4111-8111-111111111111/fees'],
  ] as const)(
    'fails closed for %s %s before authentication or permission checks',
    async (method, path) => {
      const response = await request(app)[method.toLowerCase() as 'get' | 'post'](path).send({});

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('FEATURE_NOT_AVAILABLE');
      expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    },
  );
});
