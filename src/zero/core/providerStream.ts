/** Read a provider stream even when the browser does not settle a pending
 * reader.read() after abort. The caller retains ownership of reader.cancel().
 * Observe late success/rejection without letting it publish cancelled media. */
export async function readProviderChunk<T>(reader: Pick<ReadableStreamDefaultReader<T>, 'read'>, signal: AbortSignal): Promise<ReadableStreamReadResult<T>> {
  signal.throwIfAborted();
  const pending = reader.read();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (complete: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      complete();
    };
    const onAbort = () => finish(() => reject(signal.reason));
    pending.then(
      value => finish(() => {
        try { signal.throwIfAborted(); resolve(value); } catch (error) { reject(error); }
      }),
      error => finish(() => reject(error)),
    );
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

/** Shared bounded byte handoff for previously accepted voice/video jobs.
 * No fetch, retry, journal mutation or media format validation occurs here. */
export async function readProviderMedia(response: Response, signal: AbortSignal, options: {
  maxBytes: number; mimeType: string; missingMessage: string; oversizeMessage: string;
}): Promise<Blob> {
  signal.throwIfAborted();
  if (Number(response.headers.get('content-length')) > options.maxBytes) throw new Error(options.oversizeMessage);
  const reader = response.body?.getReader();
  if (!reader) throw new Error(options.missingMessage);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await readProviderChunk(reader, signal);
      if (done) break;
      bytes += value.byteLength;
      if (bytes > options.maxBytes) throw new Error(options.oversizeMessage);
      chunks.push(new Uint8Array(value));
    }
    signal.throwIfAborted();
    return new Blob(chunks, { type: options.mimeType });
  } finally { void reader.cancel().catch(() => undefined); }
}
