/** A single optional media prefetch. Ownership is transferred only by take(). */
export function createSceneMediaPreload<T>(
  load: (signal: AbortSignal) => Promise<T>,
  parentSignal: AbortSignal,
  release: (value: T) => void,
): { ready: Promise<void>; take: () => T | null; dispose: () => void } {
  const controller = new AbortController();
  let value: T | null = null;
  let closed = false;
  let markReady!: () => void;
  const ready = new Promise<void>(resolve => { markReady = resolve; });
  const releaseSafely = (media: T) => { try { release(media); } catch { /* optional media teardown is best effort */ } };
  const dispose = () => {
    if (closed) return;
    closed = true;
    parentSignal.removeEventListener('abort', dispose);
    controller.abort();
    if (value !== null) releaseSafely(value);
    value = null;
    markReady();
  };
  const take = () => {
    if (closed || parentSignal.aborted) { dispose(); return null; }
    const result = value;
    value = null;
    dispose();
    return result;
  };
  if (parentSignal.aborted) dispose();
  else {
    parentSignal.addEventListener('abort', dispose, { once: true });
    void Promise.resolve().then(() => {
      if (closed) return null;
      return load(controller.signal);
    }).then(media => {
      if (media !== null) {
        if (closed) releaseSafely(media);
        else value = media;
      }
      markReady();
    }, () => markReady());
  }
  return { ready, take, dispose };
}

/** Cumulative deadlines avoid adding per-frame work and timer drift to the film length. */
export function remainingFrameDelayMs(startMs: number, completedFrames: number, fps: number, nowMs: number): number {
  return Math.max(0, startMs + completedFrames * 1000 / fps - nowMs);
}
