import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createShutdownHandler } from '../src/config/lifecycle.js';

type FakeServer = Pick<Server, 'close' | 'closeAllConnections'>;

function createDependencies(overrides: Partial<Parameters<typeof createShutdownHandler>[0]> = {}) {
  let closeCallback: ((error?: Error) => void) | undefined;
  const server: FakeServer = {
    close: vi.fn((callback?: (error?: Error) => void) => {
      closeCallback = callback;
      return server as Server;
    }),
    closeAllConnections: vi.fn(),
  };
  const log = vi.fn();
  const setExitCode = vi.fn();
  const forceExit = vi.fn();
  const endPool = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

  return {
    server,
    log,
    setExitCode,
    forceExit,
    endPool,
    completeServerClose: (error?: Error) => closeCallback?.(error),
    dependencies: {
      server,
      log,
      setExitCode,
      forceExit,
      endPool,
      gracePeriodMs: 1_000,
      ...overrides,
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('shutdown handler', () => {
  it('closes the server before ending the pool and completes once', async () => {
    const context = createDependencies();
    const shutdown = createShutdownHandler(context.dependencies);

    shutdown();
    shutdown();
    expect(context.server.close).toHaveBeenCalledTimes(1);
    expect(context.endPool).not.toHaveBeenCalled();

    context.completeServerClose();
    await Promise.resolve();
    await Promise.resolve();

    expect(context.endPool).toHaveBeenCalledTimes(1);
    expect(context.log).toHaveBeenCalledWith('info', 'api.shutdown_completed');
    expect(context.forceExit).not.toHaveBeenCalled();
  });

  it('sets a failing exit code when server close reports an error and still ends the pool', async () => {
    const context = createDependencies();
    const shutdown = createShutdownHandler(context.dependencies);

    shutdown();
    context.completeServerClose(new Error('private server detail'));
    await Promise.resolve();
    await Promise.resolve();

    expect(context.setExitCode).toHaveBeenCalledWith(1);
    expect(context.endPool).toHaveBeenCalledTimes(1);
  });

  it('forces termination when graceful shutdown exceeds its deadline', () => {
    vi.useFakeTimers();
    const context = createDependencies({
      endPool: () => new Promise<void>(() => undefined),
    });
    const shutdown = createShutdownHandler(context.dependencies);

    shutdown();
    context.completeServerClose();
    vi.advanceTimersByTime(1_000);

    expect(context.server.closeAllConnections).toHaveBeenCalledTimes(1);
    expect(context.forceExit).toHaveBeenCalledWith(1);
    expect(context.log).toHaveBeenCalledWith('error', 'api.shutdown_deadline_exceeded');
  });

  it('clears the deadline and marks failure if pool shutdown rejects', async () => {
    const context = createDependencies({
      endPool: vi.fn<() => Promise<void>>().mockRejectedValue(new Error('private pool detail')),
    });
    const shutdown = createShutdownHandler(context.dependencies);

    shutdown();
    context.completeServerClose();
    await Promise.resolve();
    await Promise.resolve();

    expect(context.setExitCode).toHaveBeenCalledWith(1);
    expect(context.log).toHaveBeenCalledWith('error', 'api.shutdown_database_pool_failed');
    expect(context.forceExit).not.toHaveBeenCalled();
  });
});
