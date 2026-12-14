import scriptUrl from 'espeak-ng/dist/espeak-ng.js?url';
import wasmUrl from 'espeak-ng/dist/espeak-ng.wasm?url';
import { localSpeechSettings, type LocalVoice } from '../src/zero/memory/localCast.ts';
import type { NarratorDirection } from './narratorDirection.ts';

self.onmessage = async (event: MessageEvent<{ text: string; voice: LocalVoice; direction?: NarratorDirection }>) => {
  try {
    const { text, voice, direction } = event.data;
    if (typeof text !== 'string' || !text.trim() || text.length > 1600 || text.includes('\0')) throw Error();
    const settings = localSpeechSettings(voice, direction);
    const { default: createSpeech } = await import(/* @vite-ignore */ scriptUrl);
    const speech = await createSpeech({
      locateFile: () => wasmUrl,
      arguments: ['-b', '1', '-v', settings.voice, '-s', String(settings.speed), '-p', String(settings.pitch), '-w', 'voice.wav', '--', text],
    });
    const wav = speech.FS.readFile('voice.wav') as Uint8Array;
    const bytes = wav.slice().buffer;
    self.postMessage({ bytes }, { transfer: [bytes] });
  } catch {
    self.postMessage({ error: true });
  }
};
