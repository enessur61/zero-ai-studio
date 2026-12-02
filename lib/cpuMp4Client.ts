import { CPU_MP4_MAX_INPUT_BYTES, cpuMp4Duration } from './cpuMp4ExportPolicy.ts';
import { MAX_VIDEO_EXPORT_BYTES } from './videoValidation.ts';
import { chooseVideoRecorder } from './videoRecorderMime.ts';

/** Called only after explicit user opt-in and native MP4 recorder failure. */
export async function cpuMp4Ready(signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  try {
    const res = await fetch('/api/video/export/cpu/status', { credentials: 'same-origin', cache: 'no-store', signal });
    return res.ok && (await res.json()).available === true;
  } catch { signal.throwIfAborted(); return false; }
}

export async function convertRecordedWebmOnOwnServer(blob: Blob, durationSec: number, hasAudio: boolean, signal: AbortSignal): Promise<Blob> {
  cpuMp4Duration(durationSec);
  signal.throwIfAborted();
  if (!blob.size || blob.size > CPU_MP4_MAX_INPUT_BYTES) throw new Error('CPU-MP4-Eingabe überschreitet 32 MiB oder ist leer.');
  const res = await fetch('/api/video/export/cpu', { method: 'POST', credentials: 'same-origin', signal,
    headers: { 'Content-Type': 'application/octet-stream', 'X-Zero-Duration': String(durationSec), 'X-Zero-Audio': hasAudio ? '1' : '0' }, body: blob });
  if (!res.ok) throw new Error(`Eigener ZERO-CPU-Konverter nicht verfügbar (HTTP ${res.status}).`);
  const length = Number(res.headers.get('Content-Length'));
  if (res.headers.get('Content-Type')?.split(';')[0] !== 'video/mp4' || !Number.isSafeInteger(length) || length <= 0 || length > MAX_VIDEO_EXPORT_BYTES) {
    await res.body?.cancel().catch(() => {});
    throw new Error('CPU-Konverter lieferte keine gültige MP4-Antwort.');
  }
  const result = await res.blob();
  signal.throwIfAborted();
  if (result.size !== length) throw new Error('CPU-MP4-Antwort ist unvollständig.');
  return result;
}

/** Native MP4 first; Opus remux second; explicitly approved CPU fallback last. */
export async function chooseProductionRecorder<T extends { mimeType: string }>(
  candidates: readonly string[], probe: (mime: string) => boolean, construct: (mime?: string) => T,
  requireMp4: boolean, hasAudio: boolean, audioDecoderAvailable: boolean,
  allowOwnServer: boolean, ready: () => Promise<boolean>,
): Promise<{ recorder: T; mimeType: string; conversion: 'none' | 'opus-aac' | 'webm-cpu' }> {
  const hasOpusFallback = requireMp4 && hasAudio && audioDecoderAvailable && probe('video/mp4;codecs=avc1,opus');
  try {
    const selected = chooseVideoRecorder(hasOpusFallback ? candidates.filter(c => c.includes('mp4a')) : candidates,
      probe, construct, requireMp4, { useDefault: !hasOpusFallback });
    return { ...selected, conversion: 'none' };
  } catch (nativeError) {
    if (hasOpusFallback) {
      try {
        return { ...chooseVideoRecorder(['video/mp4;codecs=avc1,opus'], probe, construct, true,
          { useDefault: false, allowOpusAudio: true }), conversion: 'opus-aac' };
      } catch { /* only an explicitly enabled CPU path may follow */ }
    }
    if (!requireMp4 || !allowOwnServer || !(await ready())) throw nativeError;
    const webm = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8'].map(mime => mime + (hasAudio ? ',opus' : ''));
    return { ...chooseVideoRecorder(webm, probe, construct, false, { useDefault: false }), conversion: 'webm-cpu' };
  }
}
