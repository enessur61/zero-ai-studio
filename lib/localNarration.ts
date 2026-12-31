import type { LocalVoice } from '../src/zero/memory/localCast.ts';
import type { NarratorDirection } from './narratorDirection.ts';

import {readLocalVoice} from './localVoiceWav.ts';
export {isNarrationWav} from './localVoiceWav.ts';

export async function synthesizeLocalNarration(text: string, signal?: AbortSignal, role?: { voice: LocalVoice; direction?: NarratorDirection }) {
  signal?.throwIfAborted();
  const narration = text.trim();
  if (!narration || narration.length > 1600) throw new Error('Der lokale Sprechertext muss 1 bis 1.600 Zeichen lang sein.');

  const worker = new Worker(new URL('./localNarration.worker.ts', import.meta.url), { type: 'module' });
  try {
    const bytes = await readLocalVoice(worker,narration,signal,role);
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
