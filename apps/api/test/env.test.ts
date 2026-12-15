import { describe, expect, it } from 'vitest';
import { envSchema } from '../src/config/env.js';

describe('environment validation', () => {
  it('applies safe local defaults', () => {
    expect(envSchema.parse({})).toEqual({
      NODE_ENV: 'development',
      PORT: 4000,
    });
  });

  it('rejects invalid ports', () => {
    expect(envSchema.safeParse({ PORT: '70000' }).success).toBe(false);
    expect(envSchema.safeParse({ PORT: 'not-a-port' }).success).toBe(false);
  });

  it('rejects unsupported runtime environments', () => {
    expect(envSchema.safeParse({ NODE_ENV: 'preview' }).success).toBe(false);
  });
});
