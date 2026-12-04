import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import ortWasm from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import ortLoader from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { DEVICE_PIPER_MAX_TEXT, DEVICE_PIPER_MODEL_BYTES, DEVICE_PIPER_MODEL_SHA256, DEVICE_PIPER_MODEL_URL, type DevicePiperRequest, type DevicePiperResponse } from './devicePiperContract.ts';

const sampleRate = 22_050;
const cacheName = 'zero-device-piper-cc0-v1';
let session: Promise<InferenceSession> | undefined;
let phonemizer: Promise<{ script: string; wasm: string; data: string }> | undefined;
// End users obtain these artifacts from the publisher's immutable npm release.
// This keeps the GPL eSpeak-linked runtime out of ZERO's distributed bundles.
const phonemizerBase = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
const phonemizerFiles = {
  js: [120_714, 'fef0c2fc442d24fdef5c7c7cc37d5da2314407640fe11ab1bfe347c723dff19b'],
  wasm: [635_212, 'b777cd107a91d2bcc6a1ea46f2c26a662a7407394fe84589198aeaa83dd7a9d6'],
  data: [18_077_249, '29f1025eb23a5b5c192cd14a6efbce4509402ff265405072ee6f7d1a09b78f8c'],
} as const;

env.wasm.numThreads = 1;
env.wasm.proxy = false;
env.wasm.wasmPaths = { wasm: ortWasm, mjs: ortLoader };

async function checkBytes(bytes: ArrayBuffer, size: number, sha256: string): Promise<boolean> {
  if (bytes.byteLength !== size) return false;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') === sha256;
}

async function loadPinned(url: string, size: number, sha256: string): Promise<ArrayBuffer> {
  const cache = await globalThis.caches?.open(cacheName).catch(() => undefined);
  const cached = await cache?.match(url).catch(() => undefined);
  if (cached) {
    const bytes = await cached.arrayBuffer();
    if (await checkBytes(bytes, size, sha256)) return bytes;
    await cache?.delete(url).catch(() => undefined);
  }
  const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error('Die Thorsten-Stimme konnte nicht vollständig geladen werden. Verbindung prüfen und erneut starten.');
  const length = Number(response.headers.get('content-length'));
  if (length > size) throw new Error('Eine Sprachdatei überschreitet die erwartete Größe.');
  if (!response.body) throw new Error('Die Sprachdatei wurde ohne Inhalt geliefert.');
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let lengthRead = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (lengthRead + value.length > size) throw new Error('Eine Sprachdatei überschreitet die erwartete Größe.');
      bytes.set(value, lengthRead);
      lengthRead += value.length;
    }
  } finally { await reader.cancel().catch(() => undefined); }
  if (lengthRead !== size || !await checkBytes(bytes.buffer, size, sha256)) {
    throw new Error('Die Prüfsumme der Thorsten-Stimme stimmt nicht. Die Datei wurde verworfen.');
  }
  await cache?.put(url, new Response(bytes)).catch(() => undefined);
  return bytes.buffer;
}

async function getPhonemeIds(text: string): Promise<bigint[]> {
  const files = await (phonemizer ??= (async () => {
    const load = (extension: keyof typeof phonemizerFiles) => {
      const [size, sha256] = phonemizerFiles[extension];
      return loadPinned(`${phonemizerBase}.${extension}`, size, sha256);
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
  try {
    const text = data.text.trim();
    if (!text || text.length > DEVICE_PIPER_MAX_TEXT) throw new Error('Thorsten benötigt zwischen 1 und 1.600 Zeichen pro Aufnahme.');
    session ??= loadPinned(DEVICE_PIPER_MODEL_URL, DEVICE_PIPER_MODEL_BYTES, DEVICE_PIPER_MODEL_SHA256).then(bytes => InferenceSession.create(bytes, { executionProviders: ['wasm'] }));
    const voice = await session;
    const ids = await getPhonemeIds(text);
    const output = await voice.run({
      input: new Tensor('int64', BigInt64Array.from(ids), [1, ids.length]),
      input_lengths: new Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
      scales: new Tensor('float32', Float32Array.of(0.667, 1, 0.8), [3]),
    });
    const pcm = output.output?.data;
    if (!(pcm instanceof Float32Array)) throw new Error('Thorsten lieferte keinen gültigen Audiostream.');
    const wav = encodeWav(pcm);
    const response: DevicePiperResponse = { wav };
    self.postMessage(response, { transfer: [wav] });
  } catch (error) {
    const response: DevicePiperResponse = { error: error instanceof Error ? error.message : 'Die lokale Thorsten-Stimme konnte nicht gestartet werden.' };
    self.postMessage(response);
  }
};
