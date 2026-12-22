const RETRYABLE_PG_CODES = new Set(['40P01', '40001']);

export async function withPgSerializationRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 3,
): Promise<T> {
  let attempt = 0;
  while (true) {
    attempt += 1;
    try {
      return await operation();
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (!RETRYABLE_PG_CODES.has(code) || attempt >= maxAttempts) {
        throw error;
      }
      const jitterMs = 10 + Math.floor(Math.random() * 25) * attempt;
      await new Promise((resolve) => setTimeout(resolve, jitterMs));
    }
  }
}
