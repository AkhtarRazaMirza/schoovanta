export type ReadinessCheck = () => Promise<void>;

export type ReadinessResult = {
  ready: boolean;
};

export function createReadinessCheck(
  checkDatabase: ReadinessCheck,
): () => Promise<ReadinessResult> {
  return async () => {
    try {
      await checkDatabase();
      return { ready: true };
    } catch {
      return { ready: false };
    }
  };
}
