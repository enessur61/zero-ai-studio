import { devicePiperLengthScale } from './voicePerformance.ts';
import { assertPiperText } from '../src/zero/core/mediaContracts.ts';
import { readCachedPinnedArtifact } from './resumablePinnedDownload.ts';
import { DEVICE_PIPER_ARTIFACTS, DEVICE_PIPER_CACHE_NAME, DEVICE_PIPER_MODEL, DevicePiperPreparationError, type DevicePiperRequest, type DevicePiperResponse } from './devicePiperContract.ts';

export function supportsCachedDevicePiper(): boolean {
  return typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && Boolean(globalThis.caches && globalThis.crypto?.subtle);
}

/** Actual cache proof, not merely browser support. Does not open/create a cache.
 * Check one artifact at a time instead of retaining the entire model bundle. */
export async function hasVerifiedDevicePiperCache(signal = new AbortController().signal): Promise<boolean> {
  signal.throwIfAborted();
  if (!supportsCachedDevicePiper()) return false;
  try {
    const cache = { match: (url: RequestInfo | URL) => globalThis.caches.match(url, { cacheName: DEVICE_PIPER_CACHE_NAME }) };
    for (const artifact of DEVICE_PIPER_ARTIFACTS) {
      const bytes = await readCachedPinnedArtifact(artifact.url, artifact.size, artifact.sha256, { cache, signal });
      signal.throwIfAborted();
      if (!bytes) return false;
    }
    signal.throwIfAborted();
    return true;
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

export function createDevicePiperSession(onDownloadProgress?: (label: string, percent: number) => void, cacheOnly = false) {
  let worker: Worker | undefined;
  let busy = false;
  const dispose = () => { worker?.terminate(); worker = undefined; };

  async function synthesize(text: string, signal?: AbortSignal, speed = 1): Promise<{ audioDataUrl: string; modelUsed: string }> {
    signal?.throwIfAborted();
    assertPiperText(text, 'device');
    devicePiperLengthScale(speed);
    if (busy) throw new Error('Die lokale Thorsten-Stimme verarbeitet bereits eine Aufnahme.');
    busy = true;
    try {
      try {
        worker ??= new Worker(new URL('./devicePiper.worker.ts', import.meta.url), { type: 'module' });
      } catch {
        throw new DevicePiperPreparationError('Die lokale Thorsten-Stimme konnte in diesem Browser nicht gestartet werden.');
      }
      const active = worker;
      const timeout = AbortSignal.timeout(150_000);
      const lifetime = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
        const finish = (error?: unknown, wav?: ArrayBuffer) => {
          active.onmessage = active.onerror = active.onmessageerror = null;
          lifetime.removeEventListener('abort', abort);
          if (wav) resolve(wav);
          else reject(error);
        };
        const abort = () => {
          dispose();
          finish(signal?.aborted ? signal.reason : new Error('Thorsten benötigte zu lange für diese Aufnahme.'));
        };
        active.onerror = active.onmessageerror = () => finish(new Error('Die lokale Thorsten-Stimme konnte in diesem Browser nicht gestartet werden.'));
        active.onmessage = ({ data }: MessageEvent<DevicePiperResponse>) => {
          if ('downloadProgress' in data) {
            onDownloadProgress?.(data.downloadLabel, data.downloadProgress);
            return;
          }
          if ('wav' in data) finish(undefined, data.wav);
          else finish(data.preparationFailed ? new DevicePiperPreparationError(data.error) : new Error(data.error));
        };
        lifetime.addEventListener('abort', abort, { once: true });
        if (lifetime.aborted) abort();
        else {
          const request: DevicePiperRequest = { text, speed, cacheOnly };
          try { active.postMessage(request); } catch (error) { finish(error); }
        }
      });
      signal?.throwIfAborted();
      const audioDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        let settled = false;
        const finish = (error?: unknown, result?: string) => {
          if (settled) return;
          settled = true;
          lifetime.removeEventListener('abort', abortRead);
          reader.onload = reader.onerror = reader.onabort = null;
          if (error || !result) reject(error ?? new Error('Die lokale WAV-Aufnahme konnte nicht gelesen werden.'));
          else resolve(result);
        };
        const abortRead = () => {
          finish(signal?.aborted ? signal.reason : new Error('Thorsten benötigte zu lange für diese Aufnahme.'));
          try { reader.abort(); } catch { /* read already stopped */ }
        };
        reader.onerror = () => finish(new Error('Die lokale WAV-Aufnahme konnte nicht gelesen werden.'));
        reader.onabort = () => finish(new DOMException('Spracherzeugung abgebrochen.', 'AbortError'));
        reader.onload = () => finish(undefined, typeof reader.result === 'string' && reader.result.startsWith('data:audio/wav;base64,') && reader.result.length > 'data:audio/wav;base64,'.length ? reader.result : undefined);
        lifetime.addEventListener('abort', abortRead, { once: true });
        if (lifetime.aborted) abortRead();
        else {
          try { reader.readAsDataURL(new Blob([bytes], { type: 'audio/wav' })); }
          catch (error) { finish(error); }
        }
      });
      signal?.throwIfAborted();
      if (timeout.aborted) throw new Error('Thorsten benötigte zu lange für diese Aufnahme.');
      return { audioDataUrl, modelUsed: DEVICE_PIPER_MODEL };
    } catch (error) {
      dispose();
      throw error;
    } finally { busy = false; }
  }

  return { synthesize, dispose };
}

export async function synthesizeDevicePiper(text: string, signal?: AbortSignal) {
  const session = createDevicePiperSession();
  try { return await session.synthesize(text, signal); }
  finally { session.dispose(); }
}

/** AUTO must never trigger model or phonemizer downloads. */
export async function synthesizeCachedDevicePiper(text: string, signal?: AbortSignal) {
  const session = createDevicePiperSession(undefined, true);
  try { return await session.synthesize(text, signal); }
  finally { session.dispose(); }
}
