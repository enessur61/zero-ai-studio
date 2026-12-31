import { studioFetch } from './studioUpload.ts';
import { CPU_MP4_MAX_INPUT_BYTES, cpuMp4Duration } from './cpuMp4ExportPolicy.ts';
import { MAX_VIDEO_EXPORT_BYTES } from './videoValidation.ts';
import { chooseVideoRecorder, hasExplicitAacHint } from './videoRecorderMime.ts';
import { awaitProviderResponse, discardProviderResponse, readProviderMedia } from '../src/zero/core/providerStream.ts';

const CPU_MP4_STATUS_MAX_BYTES = 16 * 1024;

/** Called only after explicit user opt-in and native MP4 recorder failure. */
export async function cpuMp4Ready(signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  try {
    const res = await awaitProviderResponse(() => fetch('/api/video/export/cpu/status', { credentials: 'same-origin', cache: 'no-store', signal }), signal);
    if (!res.ok) { discardProviderResponse(res); return false; }
    const body = await readProviderMedia(res, signal, {
      maxBytes: CPU_MP4_STATUS_MAX_BYTES, mimeType: 'application/json',
      missingMessage: 'CPU-Konverterstatus fehlt.', oversizeMessage: 'CPU-Konverterstatus ist zu groß.',
    });
    const status = JSON.parse(await body.text());
    signal.throwIfAborted();
    return status?.available === true;
  } catch { signal.throwIfAborted(); return false; }
}

export async function convertRecordedWebmOnOwnServer(blob: Blob, durationSec: number, hasAudio: boolean, signal: AbortSignal): Promise<Blob> {
  cpuMp4Duration(durationSec);
  signal.throwIfAborted();
  if (!blob.size || blob.size > CPU_MP4_MAX_INPUT_BYTES) throw new Error('CPU-MP4-Eingabe überschreitet 32 MiB oder ist leer.');
  const res = await awaitProviderResponse(() => studioFetch('/api/video/export/cpu', { method: 'POST', credentials: 'same-origin', signal,
    headers: { 'Content-Type': 'application/octet-stream', 'X-Zero-Duration': String(durationSec), 'X-Zero-Audio': hasAudio ? '1' : '0' }, body: blob }), signal);
  if (!res.ok) {
    discardProviderResponse(res);
    throw new Error(`Eigener ZERO-CPU-Konverter nicht verfügbar (HTTP ${res.status}).`);
  }
  const declaredLength = res.headers.get('Content-Length') ?? '';
  const length = Number(declaredLength);
  if (res.headers.get('Content-Type')?.split(';')[0] !== 'video/mp4' || !/^\d+$/.test(declaredLength) || !Number.isSafeInteger(length) || length <= 0 || length > MAX_VIDEO_EXPORT_BYTES) {
    discardProviderResponse(res);
    throw new Error('CPU-Konverter lieferte keine gültige MP4-Antwort.');
  }
  // Enforce the advertised byte count during streaming, not after an
  // unbounded response.blob() allocation. Never retry a cancelled POST.
  const result = await readProviderMedia(res, signal, {
    maxBytes: length, mimeType: 'video/mp4',
    missingMessage: 'CPU-MP4-Antwort ist unvollständig.', oversizeMessage: 'CPU-MP4-Antwort überschreitet die angekündigte Größe.',
  });
  signal.throwIfAborted();
  if (result.size !== length) throw new Error('CPU-MP4-Antwort ist unvollständig.');
  return result;
}

/** Native AAC first, then explicitly approved CPU conversion, then local Opus remux. */
export async function chooseProductionRecorder<T extends { mimeType: string }>(
  candidates: readonly string[], probe: (mime: string) => boolean, construct: (mime?: string) => T,
  requireMp4: boolean, hasAudio: boolean, audioDecoderAvailable: boolean,
  allowOwnServer: boolean, ready: () => Promise<boolean>,
): Promise<{ recorder: T; mimeType: string; conversion: 'none' | 'opus-aac' | 'webm-cpu' }> {
  if (!requireMp4) return { ...chooseVideoRecorder(candidates, probe, construct, false), conversion: 'none' };
  // A generic "video/mp4" recorder may disclose VP9 only in its start event.
  // Try explicit AVC profiles first; if none works, an approved and available
  // CPU fallback is preferable to an unproven generic MP4 hint.
  const explicit = candidates.filter(candidate => candidate.includes('codecs='));
  const canRepairAudio = hasAudio && audioDecoderAvailable;
  // Use the actual constructor hint rather than the requested candidate. A
  // generic/empty hint may disclose Opus only after recording has started.
  const nativeChoice = (choice: { recorder: T; mimeType: string }) => ({
    ...choice, conversion: canRepairAudio && !hasExplicitAacHint(choice.recorder.mimeType)
      ? 'opus-aac' as const : 'none' as const,
  });
  try {
    return nativeChoice(chooseVideoRecorder(explicit, probe, construct, true, { useDefault: false }));
  } catch { /* try the other available format options */ }
  const webm = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9'].map(mime => mime + (hasAudio ? ',opus' : ''));
  if (allowOwnServer && webm.some(mime => { try { return probe(mime); } catch { return false; } }) && await ready()) {
    // Do not fall back to a possibly wrong native recorder after CPU capture
    // construction has resized the canvas. Fail explicitly instead.
    return { ...chooseVideoRecorder(webm, probe, candidate => {
      const recorder = construct(candidate);
      const actual = (recorder.mimeType || candidate || '').split(';', 1)[0].trim().toLowerCase();
      if (actual !== 'video/webm') throw new Error('CPU-Konvertierung benötigt einen WebM-Recorder.');
      return recorder;
    }, false, { useDefault: false }), conversion: 'webm-cpu' };
  }
  if (canRepairAudio) {
    // Keep the dimension-appropriate AVC profile in the probe. Some browsers
    // only accept a qualified AVC codec string for their Opus recorder.
    const opusProfiles = explicit
      .filter(mime => /^video\/mp4;codecs=avc[13](?:\.[0-9a-f]{6})?,mp4a\.40\.2$/i.test(mime))
      .map(mime => mime.replace(/mp4a\.40\.2$/i, 'opus'));
    const opusCandidates = [...new Set([...opusProfiles, 'video/mp4;codecs=avc1,opus'])];
    try {
      return { ...chooseVideoRecorder(opusCandidates, probe, construct, true,
        { useDefault: false, allowOpusAudio: true }), conversion: 'opus-aac' };
    } catch { /* try Safari’s generic recorder hint */ }
  }
  // Preserve Safari's generic/default MP4 fallback when the CPU path is off.
  return nativeChoice(chooseVideoRecorder(candidates.filter(candidate => !candidate.includes('codecs=')), probe, construct, true,
    { allowOpusAudio: canRepairAudio }));
}
