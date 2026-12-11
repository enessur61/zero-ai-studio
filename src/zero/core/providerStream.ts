/** Release a response that has not been handed to a body reader. Cancellation
 * is best effort; never wait for the remote stream to acknowledge it. */
export function discardProviderResponse(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

/** A browser may leave fetch pending even after its AbortSignal is cancelled.
 * Start exactly one request. A late response is discarded and a late failure
 * is observed. Aborting is NOT evidence that a POST was rejected remotely. */
export async function awaitProviderResponse(start: () => Promise<Response>, signal: AbortSignal): Promise<Response> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let settled = false;
    function finish(complete: () => void) {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      complete();
    }
    function onAbort() { finish(() => reject(signal.reason)); }
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) { onAbort(); return; }
    let pending: Promise<Response>;
    try { pending = start(); }
    catch (error) { finish(() => reject(error)); return; }
    pending.then(response => {
      if (settled || signal.aborted) {
        discardProviderResponse(response);
        onAbort();
        return;
      }
      finish(() => resolve(response));
    }, error => finish(() => reject(error)));
  });
}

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
  if (signal.aborted) {
    discardProviderResponse(response);
    signal.throwIfAborted();
  }
  if (Number(response.headers.get('content-length')) > options.maxBytes) {
    discardProviderResponse(response);
    throw new Error(options.oversizeMessage);
  }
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
