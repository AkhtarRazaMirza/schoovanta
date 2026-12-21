import { sql } from 'drizzle-orm';
import type { Server } from 'node:http';
import { env } from './config/env.js';
import { db, pool } from './config/db.js';
import { createServer } from './config/server.js';
import { createShutdownHandler } from './config/lifecycle.js';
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

  const shutdown = createShutdownHandler({
    server,
    endPool: () => pool.end(),
    log: logApplicationEvent,
    setExitCode: (code) => {
      process.exitCode = code;
    },
    forceExit: (code) => {
      process.exit(code);
    },
  });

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
