import { sql } from 'drizzle-orm';
import type { Server } from 'node:http';
import { env } from './config/env.js';
import { db, pool } from './config/db.js';
import { createServer } from './config/server.js';

async function startServer(): Promise<Server> {
  // Do not accept API traffic until the database is reachable.
  await db.execute(sql`select 1`);

  const app = createServer();
  const server = app.listen(env.PORT);

  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  return server;
}

async function main(): Promise<void> {
  const server = await startServer();

  console.info('Schoovanta API connected to PostgreSQL and listening on port ' + env.PORT);

  const shutdown = (signal: NodeJS.Signals): void => {
    console.info(signal + ' received. Shutting down Schoovanta API.');

    // Stop accepting new requests before closing the database pool.
    server.close(async (error) => {
      if (error) {
        console.error('Failed to close Schoovanta API cleanly.', error);
        process.exitCode = 1;
      }

      try {
        await pool.end();
      } catch (databaseError) {
        console.error('Failed to close the PostgreSQL connection pool cleanly.', databaseError);
        process.exitCode = 1;
      }
    });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch(async (error: unknown) => {
  console.error('Failed to start Schoovanta API.', error);

  try {
    await pool.end();
  } catch (databaseError) {
    console.error(
      'Failed to close the PostgreSQL connection pool after startup failure.',
      databaseError,
    );
  }

  process.exitCode = 1;
});
