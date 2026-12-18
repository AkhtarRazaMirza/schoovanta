import { describe, expect, it } from 'vitest';
import { envSchema } from '../src/config/env.js';

const testEnvironment = {
  NODE_ENV: 'test',
  PORT: '4000',
  CLIENT_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://user:password@localhost:5432/test_database',
};

describe('environment validation', () => {
  it('validates the complete runtime environment', () => {
    expect(envSchema.parse(testEnvironment)).toEqual({
      NODE_ENV: 'test',
      APP_ENV: 'development',
      DEV_AUTH_BYPASS: false,
      NEXT_PUBLIC_APP_ENV: 'development',
      NEXT_PUBLIC_DEV_PREVIEW: false,
      PORT: 4000,
      CLIENT_URL: 'http://localhost:3000',
      DATABASE_URL: 'postgresql://user:password@localhost:5432/test_database',
    });
  });

  it('requires every environment variable', () => {
    expect(envSchema.safeParse({}).success).toBe(false);
    expect(envSchema.safeParse({ ...testEnvironment, DATABASE_URL: undefined }).success).toBe(
      false,
    );
  });

  it('rejects invalid ports', () => {
    expect(envSchema.safeParse({ ...testEnvironment, PORT: '70000' }).success).toBe(false);
    expect(envSchema.safeParse({ ...testEnvironment, PORT: 'not-a-port' }).success).toBe(false);
  });

  it('rejects invalid client URLs', () => {
    expect(envSchema.safeParse({ ...testEnvironment, CLIENT_URL: 'not-a-url' }).success).toBe(
      false,
    );
  });

  it('accepts only HTTP or HTTPS client origins', () => {
    expect(
      envSchema.safeParse({ ...testEnvironment, CLIENT_URL: 'https://app.example.com' }).success,
    ).toBe(true);
    expect(
      envSchema.safeParse({ ...testEnvironment, CLIENT_URL: 'ftp://app.example.com' }).success,
    ).toBe(false);
  });

  it('rejects client URLs containing paths, queries, fragments, or credentials', () => {
    const invalidClientUrls = [
      'http://localhost:3000/dashboard',
      'http://localhost:3000/',
      'http://localhost:3000?mode=test',
      'http://localhost:3000#section',
      'https://user:password@app.example.com',
    ];

    for (const CLIENT_URL of invalidClientUrls) {
      expect(envSchema.safeParse({ ...testEnvironment, CLIENT_URL }).success).toBe(false);
    }
  });

  it('accepts PostgreSQL connection URLs only', () => {
    expect(
      envSchema.safeParse({ ...testEnvironment, DATABASE_URL: 'postgresql://localhost/db' })
        .success,
    ).toBe(true);
    expect(
      envSchema.safeParse({ ...testEnvironment, DATABASE_URL: 'https://example.com' }).success,
    ).toBe(false);
  });

  it('rejects malformed PostgreSQL connection URLs without throwing', () => {
    const invalidDatabaseUrls = ['not-a-url', 'postgresql://', '://invalid'];

    for (const DATABASE_URL of invalidDatabaseUrls) {
      expect(() => envSchema.safeParse({ ...testEnvironment, DATABASE_URL })).not.toThrow();
      expect(envSchema.safeParse({ ...testEnvironment, DATABASE_URL }).success).toBe(false);
    }
  });

  it('rejects unsupported runtime environments', () => {
    expect(envSchema.safeParse({ ...testEnvironment, NODE_ENV: 'preview' }).success).toBe(false);
  });

  it('validates AUTH_JWT_SECRET minimum length when provided', () => {
    expect(envSchema.safeParse({ ...testEnvironment, AUTH_JWT_SECRET: 'too-short' }).success).toBe(
      false,
    );
    expect(
      envSchema.safeParse({
        ...testEnvironment,
        AUTH_JWT_SECRET: 'valid-server-only-jwt-secret-32-plus-chars',
      }).success,
    ).toBe(true);
  });
});
