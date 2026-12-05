/** Shared hard ceiling for one final video artifact, including every validation and handoff stage. */
export const MAX_VIDEO_EXPORT_BYTES = 220 * 1024 * 1024;

export function throwIfVideoAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  throw new DOMException('Video-Prüfung wurde abgebrochen.', 'AbortError');
}

/** Read only the requested metadata range; never materialize the complete video Blob. */
export async function readVideoBlobRange(blob: Blob, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
  throwIfVideoAborted(signal);
  const read = blob.slice(start, end).arrayBuffer();
  if (!signal) return new Uint8Array(await read);
  return await new Promise<Uint8Array>((resolve, reject) => {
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
    // Observe the pending read even if abort happened during slice/arrayBuffer.
    read.then(
      (buffer) => finish(() => {
        try { throwIfVideoAborted(signal); resolve(new Uint8Array(buffer)); } catch (error) { reject(error); }
      }),
      (error) => finish(() => reject(error)),
    );
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}
