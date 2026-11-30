interface OpfsWritable {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort?: () => Promise<void>;
}
interface OpfsFileHandle {
  createWritable?: (options?: { keepExistingData?: boolean }) => Promise<OpfsWritable>;
  getFile?: () => Promise<File>;
}
interface OpfsDirectory {
  getFileHandle?: (name: string, options?: { create?: boolean }) => Promise<OpfsFileHandle>;
  removeEntry?: (name: string) => Promise<void>;
}
interface OpfsStorage {
  getDirectory?: () => Promise<OpfsDirectory>;
}

export interface VideoChunkSink {
  readonly mode: 'opfs' | 'memory';
  append(chunk: Blob): Promise<void>;
  finalize(): Promise<Blob>;
  abort(): Promise<void>;
}

function createMemorySink(mimeType: string): VideoChunkSink {
  const chunks: Blob[] = [];
  let settled = false;
  return {
    mode: 'memory',
    async append(chunk) {
      if (settled) throw new Error('Video-Speicher ist bereits abgeschlossen.');
      chunks.push(chunk);
    },
    async finalize() {
      if (settled) throw new Error('Video-Speicher wurde bereits abgeschlossen.');
      settled = true;
      const blob = new Blob(chunks, { type: mimeType });
      chunks.length = 0;
      return blob;
    },
    async abort() {
      settled = true;
      chunks.length = 0;
    },
  };
}

/**
 * Prefer the browser's origin-private file system when its writable-stream
 * path is actually present. OPFS is a private browser sandbox, not the user's
 * Files/Photos directory. If unavailable (for example private browsing or an
 * older Safari build), retain the bounded in-memory Blob fallback.
 */
export async function createVideoChunkSink(mimeType: string): Promise<VideoChunkSink> {
  const storage = (globalThis.navigator as Navigator & { storage?: OpfsStorage } | undefined)?.storage;
  if (typeof storage?.getDirectory !== 'function') return createMemorySink(mimeType);

  let root: OpfsDirectory | undefined;
  let fileName = '';
  let writer: OpfsWritable | undefined;
  let handle: OpfsFileHandle | undefined;
  try {
    root = await storage.getDirectory();
    if (typeof root.getFileHandle !== 'function') return createMemorySink(mimeType);
    fileName = `zero-video-${Date.now()}-${Math.random().toString(36).slice(2)}.part`;
    handle = await root.getFileHandle(fileName, { create: true });
    if (typeof handle.createWritable !== 'function' || typeof handle.getFile !== 'function') {
      try { await root.removeEntry?.(fileName); } catch { /* optional OPFS cleanup */ }
      return createMemorySink(mimeType);
    }
    writer = await handle.createWritable({ keepExistingData: false });
  } catch {
    if (writer) { try { await writer.abort?.(); } catch { /* discard partial OPFS output */ } }
    if (root && fileName) { try { await root.removeEntry?.(fileName); } catch { /* discard partial OPFS output */ } }
    return createMemorySink(mimeType);
  }

  let pendingWrite = Promise.resolve();
  let totalBytes = 0;
  let settled = false;
  let finalizing = false;
  let abortRequested = false;
  let finalizePromise: Promise<Blob> | null = null;
  const cleanupEntry = async () => {
    if (root && fileName) { try { await root.removeEntry?.(fileName); } catch { /* best-effort temporary-file cleanup */ } }
  };
  return {
    mode: 'opfs',
    append(chunk) {
      if (settled || finalizing || abortRequested) return Promise.reject(new Error('Video-Speicher ist bereits abgeschlossen.'));
      totalBytes += chunk.size;
      pendingWrite = pendingWrite.then(() => writer!.write(chunk));
      return pendingWrite;
    },
    finalize() {
      if (settled || abortRequested) return Promise.reject(new Error('Video-Speicher wurde bereits abgeschlossen.'));
      if (finalizePromise) return finalizePromise;
      finalizing = true;
      finalizePromise = (async () => {
        try {
          await pendingWrite;
          if (abortRequested) throw new DOMException('OPFS-Export wurde abgebrochen.', 'AbortError');
          await writer!.close();
          if (abortRequested) throw new DOMException('OPFS-Export wurde abgebrochen.', 'AbortError');
          const file = await handle!.getFile!();
          if (abortRequested) throw new DOMException('OPFS-Export wurde abgebrochen.', 'AbortError');
          if (file.size !== totalBytes) {
            throw new Error('Der lokale Safari-Zwischenspeicher hat eine unvollständige Videodatei geliefert.');
          }
          settled = true;
          // Keep the OPFS File snapshot itself. Calling slice() here creates an
          // avoidable intermediate Blob wrapper before the final named File is
          // built for Web Share. The snapshot remains readable after unlinking
          // its private OPFS entry; its bytes are not copied into a JS array.
          await cleanupEntry();
          return file;
        } catch (error) {
          settled = true;
          try { await writer!.abort?.(); } catch { /* writer may already be closed */ }
          await cleanupEntry();
          throw error;
        } finally {
          finalizing = false;
        }
      })();
      return finalizePromise;
    },
    async abort() {
      if (settled) return;
      abortRequested = true;
      if (finalizePromise) {
        try { await finalizePromise; } catch { /* finalizer owns writer and entry cleanup */ }
        return;
      }
      settled = true;
      await pendingWrite.catch(() => {});
      try { await writer!.abort?.(); } catch { /* best-effort stream abort */ }
      await cleanupEntry();
    },
  };
}
