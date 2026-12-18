import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Resolve the root .env from this file so the API can start from any working directory.
const projectRootEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../.env');
dotenv.config({ path: projectRootEnvPath });

const postgresUrlSchema = z.string().refine(
  (value) => {
    if (!URL.canParse(value)) {
      return false;
    }

    const url = new URL(value);

    return ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname.length > 0;
  },
  {
    message: 'DATABASE_URL must be a valid PostgreSQL connection URL with a hostname.',
  },
);

const clientOriginSchema = z.string().refine(
  (value) => {
    if (!URL.canParse(value)) {
      return false;
    }

    const url = new URL(value);

    return ['http:', 'https:'].includes(url.protocol) && value === url.origin;
  },
  {
    message:
      'CLIENT_URL must be an HTTP or HTTPS origin without a path, query, fragment, or credentials.',
  },
);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  APP_ENV: z.enum(['development', 'production']).default('development'),
  DEV_AUTH_BYPASS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  NEXT_PUBLIC_APP_ENV: z.enum(['development', 'production']).default('development'),
  NEXT_PUBLIC_DEV_PREVIEW: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  PORT: z.coerce.number().int().min(1).max(65535),
  CLIENT_URL: clientOriginSchema,
  DATABASE_URL: postgresUrlSchema,
  AUTH_JWT_SECRET: z.string().min(32, 'AUTH_JWT_SECRET must be at least 32 characters.').optional(),
});

// Fail closed: development auth bypass must never run in a production process.
export const env = envSchema.parse(process.env);
if (env.NODE_ENV === 'production' && !env.AUTH_JWT_SECRET) {
  throw new Error('AUTH_JWT_SECRET is required when NODE_ENV=production.');
}
if (env.APP_ENV !== 'development' && (env.DEV_AUTH_BYPASS || env.NEXT_PUBLIC_DEV_PREVIEW)) {
  throw new Error('Development preview flags cannot be enabled when APP_ENV is not development.');
}
if (
  env.NEXT_PUBLIC_APP_ENV !== 'development' &&
  (env.DEV_AUTH_BYPASS || env.NEXT_PUBLIC_DEV_PREVIEW)
) {
  throw new Error(
    'Development preview flags cannot be enabled when NEXT_PUBLIC_APP_ENV is not development.',
  );
}
if (env.NODE_ENV === 'production' && (env.DEV_AUTH_BYPASS || env.NEXT_PUBLIC_DEV_PREVIEW)) {
  throw new Error('Development preview flags cannot be enabled when NODE_ENV=production.');
}
