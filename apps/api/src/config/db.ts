import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../db/schema.js';
import { logApplicationEvent } from '../http/logger.js';
import { env } from './env.js';

// Conservative defaults; tune pool capacity against the deployment's connection budget.
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
  query_timeout: 15_000,
  statement_timeout: 15_000,
});

// Do not log the raw error: driver errors can contain host or connection metadata.
pool.on('error', () => {
  logApplicationEvent('error', 'database.pool.idle_client_error');
});

export const db = drizzle(pool, { schema });

export type DatabaseTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
