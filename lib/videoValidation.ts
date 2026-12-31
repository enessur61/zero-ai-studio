/** Shared hard ceiling for one final video artifact, including every validation and handoff stage. */
export const MAX_VIDEO_EXPORT_BYTES = 220 * 1024 * 1024;

/** Interactive Studio playback, previews and saved example metadata use
 * the same budget as the browser renderer, regardless of chat attachments. */
export function isVideoByteCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_VIDEO_EXPORT_BYTES;
}

export function throwIfVideoAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  throw new DOMException('Video-Prüfung wurde abgebrochen.', 'AbortError');
}

/** Release the caller after cancellation, even when the browser's read cannot be stopped.
 * An optional disposer releases native media handles which arrive after ownership
 * has already been relinquished. Ordinary reads need no disposer. */
export async function awaitVideoRead<T>(startRead: () => Promise<T>, signal?: AbortSignal, releaseLate?: (value: T) => void): Promise<T> {
  throwIfVideoAborted(signal);
  const read = startRead();
  if (!signal) return read;
  return await new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onAbort = () => finish(() => {
      try { throwIfVideoAborted(signal); } catch (error) { reject(error); }
    });
    const discard = (value: T) => { try { releaseLate?.(value); } catch { /* cancelled native handle */ } };
    // Observe the pending read even if cancellation occurred during startup.
    read.then(
      (value) => {
        if (settled) { discard(value); return; }
        finish(() => {
          try { throwIfVideoAborted(signal); resolve(value); }
          catch (error) { discard(value); reject(error); }
        });
      },
      (error) => finish(() => reject(error)),
    );
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

/** Read only the requested metadata range; never materialize the complete video Blob. */
export async function readVideoBlobRange(blob: Blob, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
  const bytes = await awaitVideoRead(() => blob.slice(start, end).arrayBuffer(), signal);
  return new Uint8Array(bytes);
}
