import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../src/http/error-handler.js';
import { createServer } from '../src/config/server.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('API structured logging and error handling', () => {
  it('logs request metadata without query strings or request payloads', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const response = await request(createServer()).get('/api/v1/health?token=do-not-log-this');

    expect(response.status).toBe(200);
    const logEntry = logSpy.mock.calls
      .map(([entry]) => JSON.parse(String(entry)) as Record<string, unknown>)
      .find((entry) => entry.event === 'http.request.completed');

    expect(logEntry).toMatchObject({
      level: 'info',
      event: 'http.request.completed',
      method: 'GET',
      route: '/api/v1/health',
      statusCode: 200,
      requestId: response.headers['x-request-id'],
    });
    expect(JSON.stringify(logEntry)).not.toContain('do-not-log-this');
  });

  it('returns a generic 500 response and logs no raw exception message', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = express();
    app.use((_request, response, next) => {
      response.locals.requestId = 'test-request-id';
      next();
    });
    app.get('/failure', () => {
      throw new Error('student name and secret-token must never be logged');
    });
    app.use(createErrorHandler());

    const response = await request(app).get('/failure');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred.',
        details: [],
        requestId: 'test-request-id',
      },
    });
    const logEntry = JSON.parse(String(errorSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(logEntry).toMatchObject({
      level: 'error',
      event: 'http.request.unhandled_error',
      requestId: 'test-request-id',
      method: 'GET',
      route: '/failure',
      statusCode: 500,
      errorType: 'Error',
    });
    expect(JSON.stringify(logEntry)).not.toContain('student name');
    expect(JSON.stringify(logEntry)).not.toContain('secret-token');
  });

  it('maps malformed JSON to a safe 400 response', async () => {
    const response = await request(createServer())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{invalid-json');

    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({
      code: 'MALFORMED_JSON',
      message: 'The request body contains invalid JSON.',
    });
  });
});
