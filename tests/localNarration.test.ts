import assert from 'node:assert/strict';
import { test } from 'node:test';
import { synthesizeLocalNarration } from '../lib/localNarration.ts';

// Browser transport fixtures; no model downloads or provider requests.
function pcmWav(samples = 8, silent = false): ArrayBuffer {
  const bytes = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(bytes);
  view.setUint32(0, 0x52494646); view.setUint32(4, bytes.byteLength - 8, true);
  view.setUint32(8, 0x57415645); view.setUint32(12, 0x666d7420);
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 22050, true); view.setUint32(28, 44100, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461); view.setUint32(40, samples * 2, true);
  if (!silent) for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, i % 2 ? -500 : 500, true);
  return bytes;
}
let payload: unknown;
let holdRead = false;
let terminated = 0;
let reads = 0;
let abortedReads = 0;
let onRead: (() => void) | undefined;
class WorkerFixture {
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  onmessageerror?: () => void;
  postMessage() { queueMicrotask(() => this.onmessage?.({ data: payload })); }
  terminate() { terminated++; }
}
class ReaderFixture {
  result: string | null = null;
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  readAsDataURL(blob: Blob) {
    reads++;
    onRead?.();
    if (!holdRead) void blob.arrayBuffer().then(bytes => {
      this.result = 'data:audio/wav;base64,' + Buffer.from(bytes).toString('base64');
      this.onload?.();
    });
  }
  abort() { abortedReads++; this.onabort?.(); }
}
const oldWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
const oldReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
function restore(name: string, previous: PropertyDescriptor | undefined) {
  if (previous) Object.defineProperty(globalThis, name, previous);
  else Reflect.deleteProperty(globalThis, name);
}
test('local narration: WAV, worker failures and abort during encoding', async t => {
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: WorkerFixture });
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: ReaderFixture });
  try {
    await t.test('valid PCM is returned with actual model identity', async () => {
      payload = { bytes: pcmWav() };
      const result = await synthesizeLocalNarration('Hallo');
      assert.equal(result.modelUsed, 'Lokale deutsche Stimme (eSpeak NG)');
      assert.equal(result.audioDataUrl, 'data:audio/wav;base64,' + Buffer.from(pcmWav()).toString('base64'));
    });
    await t.test('empty PCM data must not be reported as a voice recording', async () => {
      payload = { bytes: pcmWav(0) };
      const before = reads;
      await assert.rejects(synthesizeLocalNarration('Hallo'), /gültige WAV/);
      assert.equal(reads, before);
    });
    await t.test('silent PCM is rejected even when the WAV container is valid', async () => {
      payload = { bytes: pcmWav(8, true) };
      const before = reads;
      await assert.rejects(synthesizeLocalNarration('Hallo'), /stumme WAV/);
      assert.equal(reads, before);
    });
    await t.test('truncated data chunk is rejected before encoding', async () => {
      const bytes = pcmWav(); new DataView(bytes).setUint32(40, 1000, true);
      payload = { bytes };
      await assert.rejects(synthesizeLocalNarration('Hallo'), /gültige WAV/);
    });
    await t.test('worker error response rejects', async () => {
      payload = { error: true };
      await assert.rejects(synthesizeLocalNarration('Hallo'), /WAV-Datei/);
    });
    await t.test('abort during FileReader releases worker promptly', async () => {
      payload = { bytes: pcmWav() }; holdRead = true;
      const controller = new AbortController();
      onRead = () => controller.abort();
      const before = terminated;
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('FileReader stayed pending')), 100));
      await assert.rejects(Promise.race([synthesizeLocalNarration('Hallo', controller.signal), timeout]), { name: 'AbortError' });
      assert.equal(abortedReads, 1);
      assert.equal(terminated, before + 1);
      holdRead = false; onRead = undefined;
    });
  } finally { restore('Worker', oldWorker); restore('FileReader', oldReader); }
});
