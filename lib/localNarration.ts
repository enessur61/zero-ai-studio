export async function synthesizeLocalNarration(text: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const narration = text.trim();
  if (!narration || narration.length > 1600) throw new Error('Der lokale Sprechertext muss 1 bis 1.600 Zeichen lang sein.');

  const worker = new Worker(new URL('./localNarration.worker.ts', import.meta.url), { type: 'module' });
  try {
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const finish = (error?: unknown, result?: ArrayBuffer) => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        if (error || !result) reject(error ?? new Error('Die lokale Stimme lieferte keine WAV-Datei.'));
        else resolve(result);
      };
      const abort = () => finish(signal?.reason ?? new DOMException('Spracherzeugung abgebrochen.', 'AbortError'));
      const timeout = setTimeout(() => finish(new Error('Die lokale Stimme konnte nicht rechtzeitig starten.')), 25_000);
      worker.onmessage = (event: MessageEvent<{ bytes?: ArrayBuffer }>) => finish(undefined, event.data.bytes);
      worker.onerror = () => finish(new Error('Die lokale deutsche Stimme konnte nicht geladen werden.'));
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      else {
        try { worker.postMessage(narration); }
        catch (error) { finish(error); }
      }
    });
    signal?.throwIfAborted();
    if (bytes.byteLength < 44 || bytes.byteLength > 16 * 1024 * 1024 ||
        new DataView(bytes).getUint32(0) !== 0x52494646 || new DataView(bytes).getUint32(8) !== 0x57415645) {
      throw new Error('Die lokale Stimme lieferte keine gültige WAV-Datei.');
    }
    const audioDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Die lokale Sprachaufnahme konnte nicht gelesen werden.'));
      reader.readAsDataURL(new Blob([bytes], { type: 'audio/wav' }));
    });
    signal?.throwIfAborted();
    return { audioDataUrl, modelUsed: 'Lokale deutsche Stimme (eSpeak NG)' };
  } finally {
    worker.terminate();
  }
}
