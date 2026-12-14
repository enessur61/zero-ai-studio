import type { LocalVoice } from '../src/zero/memory/localCast.ts';
import type { NarratorDirection } from './narratorDirection.ts';

/** Validate the PCM WAV emitted by the local eSpeak worker before handing it to the film pipeline. */
export function isNarrationWav(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < 44 || bytes.byteLength > 16 * 1024 * 1024) return false;
  const view = new DataView(bytes);
  if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645 ||
      view.getUint32(4, true) !== bytes.byteLength - 8) return false;
  let blockAlign = 0;
  let audioBytes = 0;
  let minimum = Infinity;
  let maximum = -Infinity;
  for (let offset = 12; offset + 8 <= bytes.byteLength;) {
    const kind = view.getUint32(offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const next = start + size + (size % 2);
    if (next > bytes.byteLength) return false;
    if (kind === 0x666d7420) {
      if (size < 16 || view.getUint16(start, true) !== 1) return false;
      const channels = view.getUint16(start + 2, true);
      const sampleRate = view.getUint32(start + 4, true);
      const bits = view.getUint16(start + 14, true);
      blockAlign = view.getUint16(start + 12, true);
      if (!channels || !sampleRate || bits !== 16 || blockAlign !== channels * 2 ||
          view.getUint32(start + 8, true) !== sampleRate * blockAlign) return false;
    } else if (kind === 0x64617461) {
      if (!size || !blockAlign || size % blockAlign) return false;
      audioBytes += size;
      // Check the actual PCM before converting it to a Data URL. Valid RIFF
      // metadata can accompany digital silence or a constant DC value.
      for (let sample = start; sample < start + size && maximum - minimum < 32; sample += 2) {
        const value = view.getInt16(sample, true);
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
    }
    offset = next;
    if (offset === bytes.byteLength) {
      if (!blockAlign || !audioBytes) return false;
      if (maximum - minimum < 32) throw new Error('Die lokale Stimme lieferte eine stumme WAV-Datei.');
      return true;
    }
  }
  return false;
}

export async function synthesizeLocalNarration(text: string, signal?: AbortSignal, role?: { voice: LocalVoice; direction?: NarratorDirection }) {
  signal?.throwIfAborted();
  const narration = text.trim();
  if (!narration || narration.length > 1600) throw new Error('Der lokale Sprechertext muss 1 bis 1.600 Zeichen lang sein.');

  const worker = new Worker(new URL('./localNarration.worker.ts', import.meta.url), { type: 'module' });
  try {
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      let settled = false;
      const finish = (error?: unknown, result?: ArrayBuffer) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        if (error || !result) reject(error ?? new Error('Die lokale Stimme lieferte keine WAV-Datei.'));
        else resolve(result);
      };
      const abort = () => finish(signal?.reason ?? new DOMException('Spracherzeugung abgebrochen.', 'AbortError'));
      const timeout = setTimeout(() => finish(new Error('Die lokale Stimme konnte nicht rechtzeitig starten.')), 25_000);
      worker.onmessage = (event: MessageEvent<{ bytes?: ArrayBuffer } | null>) => {
        const bytes = event.data?.bytes;
        finish(undefined, bytes instanceof ArrayBuffer ? bytes : undefined);
      };
      worker.onmessageerror = () => finish(new Error('Die lokale Stimme lieferte keine WAV-Datei.'));
      worker.onerror = () => finish(new Error('Die lokale deutsche Stimme konnte nicht geladen werden.'));
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      else {
        try { worker.postMessage({ text: narration, voice: role?.voice ?? 'de', direction: role?.direction }); }
        catch (error) { finish(error); }
      }
    });
    signal?.throwIfAborted();
    if (!isNarrationWav(bytes)) {
      throw new Error('Die lokale Stimme lieferte keine gültige WAV-Datei.');
    }
    const audioDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      let settled = false;
      const finish = (error?: unknown, result?: string) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', abort);
        reader.onload = reader.onerror = reader.onabort = null;
        if (error || !result) reject(error ?? new Error('Die lokale Sprachaufnahme konnte nicht gelesen werden.'));
        else resolve(result);
      };
      const abort = () => {
        finish(signal?.reason ?? new DOMException('Spracherzeugung abgebrochen.', 'AbortError'));
        try { reader.abort(); } catch { /* read already stopped */ }
      };
      reader.onload = () => finish(undefined, typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => finish(new Error('Die lokale Sprachaufnahme konnte nicht gelesen werden.'));
      reader.onabort = () => finish(new DOMException('Spracherzeugung abgebrochen.', 'AbortError'));
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      else {
        try { reader.readAsDataURL(new Blob([bytes], { type: 'audio/wav' })); }
        catch (error) { finish(error); }
      }
    });
    signal?.throwIfAborted();
    return { audioDataUrl, modelUsed: 'Lokale deutsche Stimme (eSpeak NG)' };
  } finally {
    worker.terminate();
  }
}
