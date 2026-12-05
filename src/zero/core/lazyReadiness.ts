/** Per-production preflight: archived media requires no provider check.
 * A failed check stays failed for this attempt; only a new explicit run retries. */
export function createLazyReadinessCheck(verify: (signal?: AbortSignal) => Promise<void>) {
  let pending: Promise<void> | undefined;
  return async (signal?: AbortSignal): Promise<void> => {
    signal?.throwIfAborted();
    pending ??= Promise.resolve().then(() => {
      signal?.throwIfAborted();
      return verify(signal);
    });
    await pending;
    signal?.throwIfAborted();
  };
}
