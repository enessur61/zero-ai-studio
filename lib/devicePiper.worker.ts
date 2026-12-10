import { devicePiperLengthScale } from './voicePerformance.ts';
import { downloadPinnedArtifact, readCachedPinnedArtifact } from './resumablePinnedDownload.ts';
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import ortWasm from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import ortLoader from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { DEVICE_PIPER_MAX_TEXT, DEVICE_PIPER_MODEL_BYTES, DEVICE_PIPER_MODEL_SHA256, DEVICE_PIPER_MODEL_URL, DEVICE_PIPER_CACHE_NAME, phonemizerBase, phonemizerFiles, type DevicePiperRequest, type DevicePiperResponse } from './devicePiperContract.ts';

const sampleRate = 22_050;
const cacheName = DEVICE_PIPER_CACHE_NAME;
let session: Promise<InferenceSession> | undefined;
let phonemizer: Promise<{ script: string; wasm: string; data: string }> | undefined;
// End users obtain these artifacts from the publisher's immutable npm release.
// This keeps the GPL eSpeak-linked runtime out of ZERO's distributed bundles.

env.wasm.numThreads = 1;
env.wasm.proxy = false;
env.wasm.wasmPaths = { wasm: ortWasm, mjs: ortLoader };

async function loadPinned(url: string, size: number, sha256: string, cacheOnly: boolean): Promise<ArrayBuffer> {
  const signal = AbortSignal.timeout(90_000);
  let lastPercent = -1;
  const downloadLabel = url === DEVICE_PIPER_MODEL_URL ? 'Thorsten ONNX' : 'Thorsten Aussprache · ' + url.split('.').pop();
  const progress = (received: number, total: number) => {
    const percent = Math.floor(received * 100 / total);
    if (percent === lastPercent) return;
    lastPercent = percent;
    const response: DevicePiperResponse = { downloadProgress: percent, downloadLabel };
    self.postMessage(response);
  };
  if (cacheOnly) {
    const cache = globalThis.caches && { match: (key: RequestInfo | URL) => globalThis.caches.match(key, { cacheName }) };
    const bytes = await readCachedPinnedArtifact(url, size, sha256, { cache, signal });
    if (!bytes) throw new Error('Geprüfter lokaler Modellcache fehlt. Kein Download gestartet.');
    progress(size, size);
    return bytes;
  }
  const cache = await globalThis.caches?.open(cacheName).catch(() => undefined);
  return downloadPinnedArtifact(url, size, sha256, { cache, signal, progress });
}

async function getPhonemeIds(text: string, cacheOnly: boolean): Promise<bigint[]> {
  const files = await (phonemizer ??= (async () => {
    const load = (extension: keyof typeof phonemizerFiles) => {
      const [size, sha256] = phonemizerFiles[extension];
      return loadPinned(`${phonemizerBase}.${extension}`, size, sha256, cacheOnly);
    };
    const [script, wasm, data] = await Promise.all([load('js'), load('wasm'), load('data')]);
    // The pinned package ships a classic script. Export its factory for the module worker.
    return {
      script: URL.createObjectURL(new Blob([script, '\nexport default createPiperPhonemize;'], { type: 'text/javascript' })),
      wasm: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })),
      data: URL.createObjectURL(new Blob([data])),
    };
  })());
  const { default: create } = await import(/* @vite-ignore */ files.script) as {
    default: (options: { print: (line: string) => void; locateFile: (path: string) => string }) => Promise<{ callMain: (args: string[]) => void }>;
  };
  const ids: number[] = [];
  const module = await create({
    print: (line) => {
      const output = JSON.parse(line) as { phoneme_ids?: number[] };
      if (Array.isArray(output.phoneme_ids)) ids.push(...output.phoneme_ids);
    },
    locateFile: (path) => path.endsWith('.wasm') ? files.wasm : files.data,
  });
  module.callMain(['-l', 'de', '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
  if (!ids.length || ids.some(id => !Number.isInteger(id) || id < 0 || id >= 256)) throw new Error('Die deutsche Aussprache konnte nicht vorbereitet werden.');
  return ids.map(BigInt);
}

function encodeWav(samples: Float32Array): ArrayBuffer {
  let peak = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample)) throw new Error('Die Stimme enthält ungültige Audiodaten.');
    peak = Math.max(peak, Math.abs(sample));
  }
  if (peak < 0.015 || samples.length < 441) throw new Error('Die Sprachaufnahme enthält kein brauchbares Signal.');
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(bytes);
  const ascii = (start: number, value: string) => Array.from(value).forEach((character, i) => view.setUint8(start + i, character.charCodeAt(0)));
  ascii(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  const gain = 0.72 / peak;
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.round(samples[i] * gain * 32767), true);
  return bytes;
}

self.onmessage = async ({ data }: MessageEvent<DevicePiperRequest>) => {
  let preparing = false;
  try {
    const text = data.text.trim();
    if (!text || text.length > DEVICE_PIPER_MAX_TEXT) throw new Error('Thorsten benötigt zwischen 1 und 1.600 Zeichen pro Aufnahme.');
    const lengthScale = devicePiperLengthScale(data.speed);
    preparing = true;
    const ids = await getPhonemeIds(text, data.cacheOnly === true);
    session ??= loadPinned(DEVICE_PIPER_MODEL_URL, DEVICE_PIPER_MODEL_BYTES, DEVICE_PIPER_MODEL_SHA256, data.cacheOnly === true).then(bytes => InferenceSession.create(bytes, { executionProviders: ['wasm'] }));
    const voice = await session;
    preparing = false;
    const output = await voice.run({
      input: new Tensor('int64', BigInt64Array.from(ids), [1, ids.length]),
      input_lengths: new Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
      scales: new Tensor('float32', Float32Array.of(0.667, lengthScale, 0.8), [3]),
    });
    const pcm = output.output?.data;
    if (!(pcm instanceof Float32Array)) throw new Error('Thorsten lieferte keinen gültigen Audiostream.');
    const wav = encodeWav(pcm);
    const response: DevicePiperResponse = { wav };
    self.postMessage(response, { transfer: [wav] });
  } catch (error) {
    const response: DevicePiperResponse = { error: error instanceof Error ? error.message : 'Die lokale Thorsten-Stimme konnte nicht gestartet werden.', ...(preparing && { preparationFailed: true }) };
    self.postMessage(response);
  }
};
