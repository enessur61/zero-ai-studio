import { devicePiperLengthScale } from './voicePerformance.ts';
import { assertPiperText } from '../src/zero/core/mediaContracts.ts';
import { DEVICE_PIPER_MODEL, DevicePiperPreparationError, type DevicePiperRequest, type DevicePiperResponse } from './devicePiperContract.ts';

export function createDevicePiperSession(onDownloadProgress?: (label: string, percent: number) => void) {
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
          const request: DevicePiperRequest = { text, speed };
          try { active.postMessage(request); } catch (error) { finish(error); }
        }
      });
      signal?.throwIfAborted();
      const audioDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Die lokale WAV-Aufnahme konnte nicht gelesen werden.'));
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(new Blob([bytes], { type: 'audio/wav' }));
      });
      signal?.throwIfAborted();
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
