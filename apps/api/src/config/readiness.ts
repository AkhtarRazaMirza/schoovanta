export type ReadinessCheck = () => Promise<void>;

export type ReadinessResult = {
  ready: boolean;
};

const DEFAULT_READINESS_TIMEOUT_MS = 2_000;

export function createReadinessCheck(
  checkDatabase: ReadinessCheck,
  timeoutMs = DEFAULT_READINESS_TIMEOUT_MS,
): () => Promise<ReadinessResult> {
  let inFlightCheck: Promise<void> | undefined;

  return async () => {
    if (!inFlightCheck) {
      const pendingCheck = Promise.resolve().then(checkDatabase);
      inFlightCheck = pendingCheck;
      void pendingCheck
        .finally(() => {
          if (inFlightCheck === pendingCheck) {
            inFlightCheck = undefined;
          }
        })
        .catch(() => undefined);
    }

    let timeout: ReturnType<typeof setTimeout> | undefined;

    try {
      await Promise.race([
        inFlightCheck,
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('Readiness check timed out.')), timeoutMs);
        }),
      ]);
      return { ready: true };
    } catch {
      return { ready: false };
    } finally {
      if (timeout) {
        clearTimeout(timeout);
      }
    }
  };
}
