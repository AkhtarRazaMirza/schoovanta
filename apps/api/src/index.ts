import { sql } from 'drizzle-orm';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { env } from './config/env.js';
import { db, pool } from './config/db.js';
import { createServer } from './config/server.js';
import { createShutdownHandler } from './config/lifecycle.js';
import { logApplicationEvent } from './http/logger.js';
import { processEmailOutboxBatch } from './modules/platform/outbox.js';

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

  const emailWorkerId = `api-email-outbox-${randomUUID()}`;
  let emailWorkerRunning = false;
  const runEmailWorker = async () => {
    if (emailWorkerRunning) return;
    emailWorkerRunning = true;
    try {
      const processed = await processEmailOutboxBatch(emailWorkerId);
      if (processed > 0) {
        logApplicationEvent('info', `email_outbox.batch_processed count=${processed}`);
      }
    } catch {
      logApplicationEvent('error', 'email_outbox.batch_failed');
    } finally {
      emailWorkerRunning = false;
    }
  };
  const emailWorkerTimer = setInterval(() => void runEmailWorker(), 15_000);
  void runEmailWorker();

  const shutdownBase = createShutdownHandler({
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

  const shutdown = () => {
    clearInterval(emailWorkerTimer);
    shutdownBase();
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
