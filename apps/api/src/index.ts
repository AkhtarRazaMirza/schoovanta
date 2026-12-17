import { sql } from 'drizzle-orm';
import type { Server } from 'node:http';
import { env } from './config/env.js';
import { db, pool } from './config/db.js';
import { createServer } from './config/server.js';
import { logApplicationEvent } from './http/logger.js';

async function startServer(): Promise<Server> {
  // Do not accept API traffic until the database is reachable.
  await db.execute(sql`select 1`);

  const app = createServer(async () => {
    await db.execute(sql`select 1`);
  });
  const server = app.listen(env.PORT);

  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  return server;
}

async function main(): Promise<void> {
  const server = await startServer();

  logApplicationEvent('info', 'api.started');

  const shutdown = (): void => {
    logApplicationEvent('info', 'api.shutdown_started');

    // Stop accepting new requests before closing the database pool.
    server.close(async (error) => {
      if (error) {
        logApplicationEvent('error', 'api.shutdown_server_failed');
        process.exitCode = 1;
      }

      try {
        await pool.end();
      } catch {
        logApplicationEvent('error', 'api.shutdown_database_pool_failed');
        process.exitCode = 1;
      }
    });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch(async () => {
  logApplicationEvent('error', 'api.startup_failed');

  try {
    await pool.end();
  } catch {
    logApplicationEvent('error', 'api.startup_database_pool_cleanup_failed');
  }

  process.exitCode = 1;
});
