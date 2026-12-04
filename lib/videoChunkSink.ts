import { MAX_VIDEO_EXPORT_BYTES } from './videoValidation.ts';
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

const MAX_VIDEO_CHUNK_BYTES = MAX_VIDEO_EXPORT_BYTES;

async function abortWritable(writer: OpfsWritable | undefined): Promise<void> {
  if (typeof writer?.abort !== 'function') return;
  // Do not report cleanup complete on an arbitrary timer. The caller awaits
  // the browser's actual settlement; rejection is best-effort but settlement
  // is still required before ownership is considered released.
  try { await writer.abort(); } catch { /* writer may already be closed or aborted */ }
}

async function removeTemporaryEntry(root: OpfsDirectory | undefined, fileName: string): Promise<void> {
  if (!root || !fileName || typeof root.removeEntry !== 'function') return;
  try { await root.removeEntry(fileName); } catch { /* entry may already be removed */ }
}

/**
 * MediaRecorder timeslice Blobs are opaque byte slices: the individual Blobs
 * are not required to be playable. append() preserves their arrival order and
 * concatenates their bytes unchanged; the completed Blob is validated only
 * after MediaRecorder fires its final dataavailable/stop sequence.
 */
export interface VideoChunkSink {
  readonly mode: 'opfs' | 'memory';
  append(chunk: Blob): Promise<void>;
  finalize(): Promise<Blob>;
  abort(): Promise<void>;
}

function createMemorySink(mimeType: string): VideoChunkSink {
  const chunks: Blob[] = [];
  let totalBytes = 0;
  let settled = false;
  return {
    mode: 'memory',
    async append(chunk) {
      if (settled) throw new Error('Video-Speicher ist bereits abgeschlossen.');
      const nextTotalBytes = totalBytes + chunk.size;
      if (!Number.isSafeInteger(nextTotalBytes) || nextTotalBytes > MAX_VIDEO_CHUNK_BYTES) {
        throw new Error('Der Export überschreitet das sichere 220-MiB-Speicherlimit dieses Browser-Renderers.');
      }
      totalBytes = nextTotalBytes;
      chunks.push(chunk);
    },
    async finalize() {
      if (settled) throw new Error('Video-Speicher wurde bereits abgeschlossen.');
      settled = true;
      const blob = new Blob(chunks, { type: mimeType });
      chunks.length = 0;
      totalBytes = 0;
      return blob;
    },
    async abort() {
      settled = true;
      chunks.length = 0;
      totalBytes = 0;
    },
  };
}

// An OPFS File can refer to the entry on disk even after getFile() succeeds.
async function supportsRemovedOpfsSnapshot(root: OpfsDirectory): Promise<boolean> {
  if (typeof root.getFileHandle !== 'function' || typeof root.removeEntry !== 'function') return false;
  const name = `zero-video-probe-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`;
  let writer: OpfsWritable | undefined;
  let entryExists = false;
  try {
    const handle = await root.getFileHandle(name, { create: true });
    entryExists = true;
    if (typeof handle.createWritable !== 'function' || typeof handle.getFile !== 'function') return false;
    writer = await handle.createWritable();
    await writer.write(new Blob(['1']));
    await writer.close();
    writer = undefined;
    const snapshot = await handle.getFile();
    await root.removeEntry(name);
    entryExists = false;
    return await snapshot.text() === '1';
  } catch {
    return false;
  } finally {
    await abortWritable(writer);
    if (entryExists) await removeTemporaryEntry(root, name);
  }
}

/**
 * Prefer the browser's origin-private file system when its writable-stream
 * path is actually present. OPFS is a private browser sandbox, not the user's
 * Files/Photos directory. If unavailable (for example private browsing or an
 * older Safari build), retain the bounded in-memory Blob fallback.
 */
export async function createVideoChunkSink(mimeType: string, signal?: AbortSignal): Promise<VideoChunkSink> {
  const storage = (globalThis.navigator as Navigator & { storage?: OpfsStorage } | undefined)?.storage;
  if (typeof storage?.getDirectory !== 'function') return createMemorySink(mimeType);

  let root: OpfsDirectory | undefined;
  let fileName = '';
  let writer: OpfsWritable | undefined;
  let handle: OpfsFileHandle | undefined;
  const throwIfAborted = () => { if (signal?.aborted) throw new DOMException('OPFS-Export wurde abgebrochen.', 'AbortError'); };
  let pendingSetupCleanup: Promise<void> | null = null;
  const cleanupPendingSetup = () => {
    if (!root || !fileName) return Promise.resolve();
    pendingSetupCleanup ??= removeTemporaryEntry(root, fileName);
    return pendingSetupCleanup;
  };
  const onSetupAbort = () => { void cleanupPendingSetup().catch(() => {}); };
  signal?.addEventListener('abort', onSetupAbort, { once: true });
  try {
    throwIfAborted();
    root = await storage.getDirectory();
    throwIfAborted();
    if (!(await supportsRemovedOpfsSnapshot(root)) || typeof root.getFileHandle !== 'function') {
      throwIfAborted();
      signal?.removeEventListener('abort', onSetupAbort);
      return createMemorySink(mimeType);
    }
    throwIfAborted();
    fileName = `zero-video-${Date.now()}-${Math.random().toString(36).slice(2)}.part`;
    handle = await root.getFileHandle(fileName, { create: true });
    throwIfAborted();
    if (typeof handle.createWritable !== 'function' || typeof handle.getFile !== 'function') {
      await cleanupPendingSetup();
      signal?.removeEventListener('abort', onSetupAbort);
      return createMemorySink(mimeType);
    }
    writer = await handle.createWritable({ keepExistingData: false });
    throwIfAborted();
  } catch (error) {
    await abortWritable(writer);
    await cleanupPendingSetup();
    signal?.removeEventListener('abort', onSetupAbort);
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
    return createMemorySink(mimeType);
  }

  signal?.removeEventListener('abort', onSetupAbort);
  let pendingWrite = Promise.resolve();
  let totalBytes = 0;
  let settled = false;
  let finalizing = false;
  let abortRequested = false;
  let finalizePromise: Promise<Blob> | null = null;
  let abortPromise: Promise<void> | null = null;
  let writerAbortPromise: Promise<void> | null = null;
  let cleanupPromise: Promise<void> | null = null;
  let writeFailure: unknown = null;
  let rejectFinalizeAbort!: (reason?: unknown) => void;
  const finalizeAbort = new Promise<never>((_resolve, reject) => { rejectFinalizeAbort = reject; });
  void finalizeAbort.catch(() => {});
  const cleanupEntry = () => {
    cleanupPromise ??= Promise.resolve().then(() => root!.removeEntry!(fileName));
    return cleanupPromise;
  };
  const abortWriterOnce = () => {
    writerAbortPromise ??= abortWritable(writer);
    return writerAbortPromise;
  };
  return {
    mode: 'opfs',
    append(chunk) {
      if (settled || finalizing || abortRequested) return Promise.reject(new Error('Video-Speicher ist bereits abgeschlossen.'));
      if (writeFailure) return Promise.reject(writeFailure);
      if (!chunk.size) return Promise.resolve();
      const nextTotalBytes = totalBytes + chunk.size;
      if (!Number.isSafeInteger(nextTotalBytes) || nextTotalBytes > MAX_VIDEO_CHUNK_BYTES) {
        const error = new Error('Der Export überschreitet das sichere 220-MiB-Speicherlimit dieses Browser-Renderers.');
        writeFailure = error;
        return Promise.reject(error);
      }
      totalBytes = nextTotalBytes;
      pendingWrite = pendingWrite.then(() => writer!.write(chunk)).catch((error) => {
        writeFailure = error;
        throw error;
      });
      return pendingWrite;
    },
    finalize() {
      if (settled || abortRequested) return Promise.reject(new Error('Video-Speicher wurde bereits abgeschlossen.'));
      if (finalizePromise) return finalizePromise;
      finalizing = true;
      finalizePromise = (async () => {
        try {
          await Promise.race([pendingWrite, finalizeAbort]);
          if (abortRequested) throw new DOMException('OPFS-Export wurde abgebrochen.', 'AbortError');
          await Promise.race([writer!.close(), finalizeAbort]);
          if (abortRequested) throw new DOMException('OPFS-Export wurde abgebrochen.', 'AbortError');
          const file = await Promise.race([handle!.getFile!(), finalizeAbort]);
          if (abortRequested) throw new DOMException('OPFS-Export wurde abgebrochen.', 'AbortError');
          if (file.size !== totalBytes) {
            throw new Error('Der lokale Safari-Zwischenspeicher hat eine unvollständige Videodatei geliefert.');
          }
          // The snapshot is not transferred to the caller until the OPFS
          // staging entry has actually settled its cleanup. Keep the sink
          // abortable during this await so an AbortSignal in this exact window
          // wins and the snapshot cannot escape as a completed export.
          await cleanupEntry();
          if (abortRequested) throw new DOMException('OPFS-Export wurde abgebrochen.', 'AbortError');
          settled = true;
          // Keep the OPFS File snapshot itself. Calling slice() here creates an
          // avoidable intermediate Blob wrapper before the final named File is
          // built for Web Share. The preflight verifies readability
          // after unlinking the private entry.
          return file;
        } catch (error) {
          settled = true;
          await abortWriterOnce();
          await cleanupEntry().catch(() => {});
          throw error;
        } finally {
          finalizing = false;
        }
      })();
      return finalizePromise;
    },
    abort() {
      if (abortPromise) return abortPromise;
      if (settled && !abortRequested) return cleanupPromise ?? Promise.resolve();
      abortRequested = true;
      settled = true;
      rejectFinalizeAbort(new DOMException('OPFS-Export wurde abgebrochen.', 'AbortError'));
      // Abort the writable stream before waiting on queued writes. A Safari
      // write, close or getFile promise can remain pending during storage
      // pressure; cleanup must not wait for those abandoned operations.
      abortPromise = (async () => {
        await abortWriterOnce();
        await cleanupEntry().catch(() => {});
      })();
      return abortPromise;
    },
  };
}
