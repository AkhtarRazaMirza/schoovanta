import type { Server } from 'node:http';

export type ShutdownDependencies = {
  server: Pick<Server, 'close' | 'closeAllConnections'>;
  endPool: () => Promise<void>;
  log: (level: 'info' | 'error', event: string) => void;
  setExitCode: (code: number) => void;
  forceExit: (code: number) => void;
  gracePeriodMs?: number;
};

const DEFAULT_SHUTDOWN_GRACE_PERIOD_MS = 10_000;

export function createShutdownHandler({
  server,
  endPool,
  log,
  setExitCode,
  forceExit,
  gracePeriodMs = DEFAULT_SHUTDOWN_GRACE_PERIOD_MS,
}: ShutdownDependencies): () => void {
  let shutdownStarted = false;

  return () => {
    if (shutdownStarted) {
      return;
    }
    shutdownStarted = true;
    log('info', 'api.shutdown_started');

    const deadline = setTimeout(() => {
      log('error', 'api.shutdown_deadline_exceeded');
      server.closeAllConnections();
      forceExit(1);
    }, gracePeriodMs);

    server.close((serverError) => {
      if (serverError) {
        log('error', 'api.shutdown_server_failed');
        setExitCode(1);
      }

      void endPool()
        .then(() => {
          clearTimeout(deadline);
          log('info', 'api.shutdown_completed');
        })
        .catch(() => {
          log('error', 'api.shutdown_database_pool_failed');
          setExitCode(1);
          clearTimeout(deadline);
        });
    });
  };
}
