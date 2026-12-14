import { awaitProviderResponse, discardProviderResponse, readProviderChunk } from '../src/zero/core/providerStream.ts';

const BLOCK = 1024 * 1024;
type ArtifactCache = Pick<Cache, 'match' | 'put' | 'delete'>;
export type DownloadProgress = (received: number, total: number) => void;
export async function verifyPinnedBytes(bytes: ArrayBuffer, size: number, sha256: string): Promise<boolean> {
  if (bytes.byteLength !== size) return false;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') === sha256;
}

function assertArtifactPin(size: number, sha256: string): void {
  if (!Number.isSafeInteger(size) || size <= 0 || size > 100 * BLOCK || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Ungültiger Modell-Pin.');
}
function artifactPartKey(url: string, size: number, sha256: string, index: number): string {
  const part = new URL(url);
  part.searchParams.set('__zero_pinned_part', `${sha256}-${size}-${index}`);
  return part.href;
}

/** Read-only cache proof, including a complete set of resumable parts.
 * Never fetch, delete, or promote bytes during production readiness. */
export async function readCachedPinnedArtifact(url: string, size: number, sha256: string, options: {
  cache?: Pick<Cache, 'match'>; signal: AbortSignal;
}): Promise<ArrayBuffer | undefined> {
  assertArtifactPin(size, sha256);
  const { cache, signal } = options;
  signal.throwIfAborted();
  if (!cache) return undefined;
  const complete = await cache.match(url);
  signal.throwIfAborted();
  if (complete) {
    const bytes = await complete.arrayBuffer();
    signal.throwIfAborted();
    const verified = await verifyPinnedBytes(bytes, size, sha256);
    signal.throwIfAborted();
    if (verified) return bytes;
  }
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  for (let offset = 0; offset < size; offset += BLOCK) {
    signal.throwIfAborted();
    const stored = await cache.match(artifactPartKey(url, size, sha256, Math.floor(offset / BLOCK)));
    signal.throwIfAborted();
    if (!stored) return undefined;
    const part = new Uint8Array(await stored.arrayBuffer());
    signal.throwIfAborted();
    if (part.byteLength !== Math.min(BLOCK, size - offset)) return undefined;
    bytes ??= new Uint8Array(size);
    bytes.set(part, offset);
  }
  signal.throwIfAborted();
  if (!bytes) return undefined;
  const verified = await verifyPinnedBytes(bytes.buffer, size, sha256);
  signal.throwIfAborted();
  return verified ? bytes.buffer : undefined;
}

/** Each complete MiB is persisted independently. Partial data is never exposed
 * as a model; only the original pinned length and SHA-256 authorize use. */
export async function downloadPinnedArtifact(url: string, size: number, sha256: string, options: {
  cache?: ArtifactCache; fetcher?: typeof fetch; signal: AbortSignal; progress?: DownloadProgress; cacheOnly?: boolean;
}): Promise<ArrayBuffer> {
  if (!Number.isSafeInteger(size) || size <= 0 || size > 100 * BLOCK || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Ungültiger Modell-Pin.');
  const { cache, signal, progress } = options;
  if (options.cacheOnly) {
    const bytes = await readCachedPinnedArtifact(url, size, sha256, { cache, signal });
    if (!bytes) throw new Error('Geprüfter lokaler Modellcache fehlt. Kein Download gestartet.');
    progress?.(size, size);
    return bytes;
  }
  const fetcher = options.fetcher ?? fetch;
  const count = Math.ceil(size / BLOCK);
  const key = (i: number) => artifactPartKey(url, size, sha256, i);
  const removeParts = async () => {
    for (let i = 0; i < count; i++) await cache?.delete(key(i)).catch(() => undefined);
  };
  signal.throwIfAborted();
  const complete = await cache?.match(url).catch(() => undefined);
  if (complete) {
    const bytes = await complete.arrayBuffer();
    if (await verifyPinnedBytes(bytes, size, sha256)) { signal.throwIfAborted(); progress?.(size, size); return bytes; }
    await cache?.delete(url).catch(() => undefined);
  }
  const bytes = new Uint8Array(size);
  let received = 0;
  for (let i = 0; i < count; i++) {
    signal.throwIfAborted();
    const stored = await cache?.match(key(i)).catch(() => undefined);
    if (!stored) break;
    const part = new Uint8Array(await stored.arrayBuffer());
    if (part.byteLength !== Math.min(BLOCK, size - received)) break;
    bytes.set(part, received);
    received += part.byteLength;
  }
  progress?.(received, size);
  if (received < size) {
    const request = (offset: number) => awaitProviderResponse(() => fetcher(url, { credentials: 'omit', signal, ...(offset ? { headers: { Range: `bytes=${offset}-` } } : {}) }), signal);
    let response = await request(received);
    if (received && response.status === 200) {
      // A server ignoring Range has already returned a full body. Keep the
      // previously saved parts until replaced by complete blocks or a verified
      // whole artifact; an interrupted restart must not discard progress.
      received = 0;
    } else if (received && (response.status === 416 || (response.status === 206 && response.headers.get('content-range') !== `bytes ${received}-${size - 1}/${size}`))) {
      // Only a range-specific incompatibility permits the existing single
      // full-body attempt. Authorization, quota and server errors do not.
      discardProviderResponse(response);
      received = 0;
      response = await request(0);
    }
    if (signal.aborted) { discardProviderResponse(response); signal.throwIfAborted(); }
    if ((received ? response.status !== 206 : response.status !== 200) || !response.body) {
      discardProviderResponse(response);
      throw new Error(`Modell-Download fehlgeschlagen (HTTP ${response.status}).`);
    }
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) > size - received) {
      discardProviderResponse(response);
      throw new Error('Modell-Download überschreitet die erwartete Größe.');
    }
    const reader = response.body.getReader();
    let saved = received;
    try {
      while (true) {
        signal.throwIfAborted();
        const { value, done } = await readProviderChunk(reader, signal);
        signal.throwIfAborted();
        if (done) break;
        if (received + value.byteLength > size) throw new Error('Modell-Download überschreitet die erwartete Größe.');
        bytes.set(value, received);
        received += value.byteLength;
        while (saved < size && received >= Math.min(size, saved + BLOCK)) {
          const end = Math.min(size, saved + BLOCK);
          await cache?.put(key(Math.floor(saved / BLOCK)), new Response(bytes.slice(saved, end))).catch(() => undefined);
          saved = end;
          signal.throwIfAborted();
        }
        progress?.(received, size);
      }
    } finally { void reader.cancel().catch(() => undefined); }
  }
  signal.throwIfAborted();
  if (received !== size) throw new Error('Modell-Download unterbrochen. Gespeicherte Teilstücke können beim Fortsetzen verwendet werden.');
  if (!await verifyPinnedBytes(bytes.buffer, size, sha256)) {
    await removeParts();
    throw new Error('Modell-Prüfsumme stimmt nicht. Teilstücke wurden verworfen.');
  }
  signal.throwIfAborted();
  if (cache) {
    try { await cache.put(url, new Response(bytes)); await removeParts(); } catch { /* Verified bytes are usable, even if the cache is full. */ }
  }
  signal.throwIfAborted();
  progress?.(size, size);
  return bytes.buffer;
}
