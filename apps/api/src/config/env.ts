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
  PORT: z.coerce.number().int().min(1).max(65535),
  CLIENT_URL: clientOriginSchema,
  DATABASE_URL: postgresUrlSchema,
});

// Fail during startup when required configuration is missing or invalid.
export const env = envSchema.parse(process.env);
