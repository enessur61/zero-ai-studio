const active = new Set<string>();

/** Coordinate concurrent tabs where the browser supports Web Locks. */
export async function withDirectorClipJobLock<T>(key: string, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request(key, { ifAvailable: true }, lock => {
    signal?.throwIfAborted();
    if (!lock) throw new Error('Die Szene wird bereits in einem anderen Tab verarbeitet.');
    return run();
  });
  if (active.has(key)) throw new Error('Die Szene wird bereits verarbeitet.');
  active.add(key);
  try { return await run(); } finally { active.delete(key); }
}
