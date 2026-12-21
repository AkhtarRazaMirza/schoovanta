import { describe, expect, it, vi } from 'vitest';
import { createReadinessCheck } from '../src/config/readiness.js';

describe('readiness check', () => {
  it('returns ready when the dependency check succeeds', async () => {
    const check = createReadinessCheck(async () => undefined);

    await expect(check()).resolves.toEqual({ ready: true });
  });

  it('returns not ready when the dependency check fails', async () => {
    const check = createReadinessCheck(async () => {
      throw new Error('sensitive dependency detail');
    });

    await expect(check()).resolves.toEqual({ ready: false });
  });

  it('bounds a stalled check and shares it across concurrent probes', async () => {
    vi.useFakeTimers();
    let checkCount = 0;
    const check = createReadinessCheck(() => {
      checkCount += 1;
      return new Promise<void>(() => undefined);
    }, 100);

    const first = check();
    const second = check();
    await vi.advanceTimersByTimeAsync(100);

    await expect(first).resolves.toEqual({ ready: false });
    await expect(second).resolves.toEqual({ ready: false });
    expect(checkCount).toBe(1);
    vi.useRealTimers();
  });

  it('allows a later probe after a failed check settles', async () => {
    const dependencyCheck = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(undefined);
    const check = createReadinessCheck(dependencyCheck);

    await expect(check()).resolves.toEqual({ ready: false });
    await expect(check()).resolves.toEqual({ ready: true });
    expect(dependencyCheck).toHaveBeenCalledTimes(2);
  });
});
