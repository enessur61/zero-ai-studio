import scriptUrl from 'espeak-ng/dist/espeak-ng.js?url';
import wasmUrl from 'espeak-ng/dist/espeak-ng.wasm?url';

self.onmessage = async (event: MessageEvent<string>) => {
  try {
    const { default: createSpeech } = await import(/* @vite-ignore */ scriptUrl);
    const speech = await createSpeech({
      locateFile: () => wasmUrl,
      arguments: ['-b', '1', '-v', 'de+m3', '-s', '150', '-p', '38', '-w', 'voice.wav', '--', event.data],
    });
    const wav = speech.FS.readFile('voice.wav') as Uint8Array;
    const bytes = wav.slice().buffer;
    self.postMessage({ bytes }, { transfer: [bytes] });
  } catch {
    self.postMessage({ error: true });
  }
};
