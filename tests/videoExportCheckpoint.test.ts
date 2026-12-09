import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVideoExportCheckpointStore } from '../lib/videoExportCheckpoint.ts';
import { checkDirectorRenderPrerequisites } from '../src/zero/evolution/exportReadiness.ts';
import { directorResumeIntent, recoverDirectorExport } from '../lib/directorExportResume.mjs';

const project = { id: 'episode-a', ownerId: 'owner-a', version: 3, updatedAt: '2026-12-06T12:00:00Z' };
const bytes = new Uint8Array(1024 * 1024 + 17).map((_, i) => i % 251);
const video = { blob: new Blob([bytes], { type: 'video/mp4' }), sizeBytes: bytes.length, mimeType: 'video/mp4', durationSec: 80,
  hasAudioTrack: true, audioTrackMetadataVerified: true, videoDecodeVerified: true, audioPlaybackVerified: false as const,
  fullSceneClipsUsed: true, subtitleSrt: '1\n00:00:00,000 --> 00:00:01,000\nHallo\n',
  mp4Recovery: { width: 1080, height: 1920, allowRecorderLeadIn: false, useVideoPresentationEnd: false } };
function fixture() {
  let file: Blob | undefined;
  let failWrite = false, writes = 0, aborts = 0;
  const root = {
    async getFileHandle(_name: string, options?: { create?: boolean }) {
      if (!file && !options?.create) throw Error('missing');
      return { async getFile() { if (!file) throw Error('missing'); return file; }, async createWritable() {
        const parts: Blob[] = [];
        return { async write(blob: Blob) { writes++; if (failWrite) throw Error('quota'); parts.push(blob); },
          async close() { file = new Blob(parts); }, async abort() { aborts++; } };
      } };
    },
    async removeEntry() { file = undefined; },
  };
  return { root, get file() { return file; }, set file(value) { file = value; }, fail() { failWrite = true; }, get writes() { return writes; }, get aborts() { return aborts; } };
}
test('original bytes and render metadata recover after a new store instance, with strict owner/version binding', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const afterReload = createVideoExportCheckpointStore(async () => f.root);
  const recovered = await afterReload.read(project);
  assert.ok(recovered); assert.deepEqual(new Uint8Array(await recovered.blob.arrayBuffer()), bytes);
  assert.equal(recovered.manifest.durationSec, 80); assert.equal(recovered.manifest.fullSceneClipsUsed, true);
  assert.equal(recovered.manifest.subtitleSrt, video.subtitleSrt); assert.deepEqual(recovered.manifest.recovery, video.mp4Recovery);
  for (const other of [{ ...project, ownerId: 'owner-b' }, { ...project, id: 'episode-b' }, { ...project, version: 4 }, { ...project, updatedAt: 'later' }, { ...project, ownerId: undefined }]) {
    assert.equal(await afterReload.read(other), undefined);
  }
  assert.equal(f.writes, 2);
});
test('corrupt/truncated bytes or malformed header never become an export', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const original = f.file!;
  f.file = original.slice(0, original.size - 1); assert.equal(await store.read(project), undefined);
  f.file = new Blob([original.slice(0, original.size - 1), new Uint8Array([255])]); assert.equal(await store.read(project), undefined);
  f.file = new Blob([new Uint8Array([255,255,255,255]), original.slice(4)]); assert.equal(await store.read(project), undefined);
  const headerByte = new Uint8Array(await original.slice(45, 46).arrayBuffer()); headerByte[0] ^= 1;
  f.file = new Blob([original.slice(0, 45), headerByte, original.slice(46)]); assert.equal(await store.read(project), undefined);
  f.file = original; assert.ok(await store.read(project));
});
test('unverified outputs or quota failure do not replace the previous committed file', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true); const original = f.file;
  for (const bad of [{ ...video, videoDecodeVerified: false }, { ...video, audioTrackMetadataVerified: false }, { ...video, mimeType: 'video/webm' }, { ...video, sizeBytes: 1 }, { ...video, mp4Recovery: undefined }]) {
    assert.equal(await store.save(project, bad), false);
  }
  assert.equal(await store.save({ ...project, ownerId: undefined }, video), false);
  assert.equal(f.writes, 2); f.fail();
  assert.equal(await store.save({ ...project, version: 4 }, video), false); assert.equal(f.file, original); assert.equal(f.aborts, 1);
  assert.ok(await store.read(project));
});
test('logout cancels queued writes, blocks new writes and removes the slot; re-login permits fresh save', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const pending = store.save(project, video), clear = store.disableAndClear();
  assert.equal(await pending, false); await clear; assert.equal(f.file, undefined);
  assert.equal(await store.save(project, video), false); assert.equal(await store.read(project), undefined);
  store.enable(); assert.equal(await store.save(project, video), true);
});
test('unsupported OPFS and explicit abort are safe', async () => {
  const unavailable = createVideoExportCheckpointStore(async () => undefined);
  assert.equal(await unavailable.save(project, video), false); assert.equal(await unavailable.read(project), undefined);
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root), controller = new AbortController();
  controller.abort(); await assert.rejects(store.save(project, video, controller.signal), { name: 'AbortError' });
  await assert.rejects(store.read(project, controller.signal), { name: 'AbortError' }); assert.equal(f.writes, 0);
});


test('full Director checkpoint preserves bounded intent and warnings; alternate or old export cannot acquire it',async()=>{
 const f=fixture(),store=createVideoExportCheckpointStore(async()=>f.root);
 const intent=JSON.stringify(['director-full-clip-v1','qwen',false,true,true,true,false]);
 const metadata={intent,warnings:['Lippensynchronisation unbestätigt.']};
 assert.equal(await store.save(project,video,undefined,metadata),true);
 metadata.warnings.push('later mutation');
 assert.deepEqual((await store.read(project))?.manifest.directorResume,{intent,warnings:['Lippensynchronisation unbestätigt.']});
 assert.equal(await store.save(project,{...video,fullSceneClipsUsed:false},undefined,metadata),true);
 assert.equal((await store.read(project))?.manifest.directorResume,undefined);
 assert.equal(await store.save(project,video,undefined,{intent,warnings:['x'.repeat(1501)]}),true);
 assert.equal((await store.read(project))?.manifest.directorResume,undefined);
 assert.equal(await store.save(project,video),true);
 assert.equal((await store.read(project))?.manifest.directorResume,undefined);
});

// A suspended file read may never settle until Safari resumes it. The queue
// must stop waiting on cancellation without publishing or modifying old bytes.
function stalledBlob(original: Blob) {
  const blob = new Blob([original], { type: original.type });
  let begin!: () => void;
  let finish!: (bytes: ArrayBuffer) => void;
  const started = new Promise<void>(resolve => { begin = resolve; });
  const pending = new Promise<ArrayBuffer>(resolve => { finish = resolve; });
  blob.slice = (start?, end?, type?) => {
    const part = Blob.prototype.slice.call(blob, start, end, type);
    part.arrayBuffer = () => { begin(); return pending; };
    return part;
  };
  return { blob, started, finish };
}
async function bounded<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Checkpoint queue remained blocked')), 500); })]); }
  finally { if (timer !== undefined) clearTimeout(timer); }
}
test('cancelled MP4 read frees the queue and retains the exact previous export', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const original = f.file!, stall = stalledBlob(original), controller = new AbortController();
  f.file = stall.blob;
  const pending = store.read(project, controller.signal);
  await bounded(stall.started);
  controller.abort();
  await assert.rejects(bounded(pending), { name: 'AbortError' });
  f.file = original;
  const recovered = await bounded(store.read(project));
  assert.ok(recovered); assert.deepEqual(new Uint8Array(await recovered.blob.arrayBuffer()), bytes);
  stall.finish(new ArrayBuffer(36));
  assert.equal(f.writes, 2);
});
test('cancellation while opening the OPFS directory frees the queue and stops a late read', async () => {
  const f = fixture();
  const opening = Promise.withResolvers<typeof f.root>();
  const started = Promise.withResolvers<void>();
  let stall = false;
  const store = createVideoExportCheckpointStore(async () => {
    if (!stall) return f.root;
    started.resolve();
    return opening.promise;
  });
  assert.equal(await store.save(project, video), true);
  const original = f.file;
  stall = true;
  const controller = new AbortController();
  const pending = store.read(project, controller.signal);
  await bounded(started.promise);
  controller.abort();
  await assert.rejects(bounded(pending), { name: 'AbortError' });
  stall = false;
  assert.ok(await bounded(store.read(project)));
  let lateLookups = 0;
  opening.resolve({ ...f.root, async getFileHandle() { lateLookups++; throw Error('late directory used'); } });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(lateLookups, 0);
  assert.equal(f.file, original);
});
test('logout releases a stalled OPFS snapshot before removing the checkpoint', async () => {
  const f = fixture();
  const opening = Promise.withResolvers<Blob>();
  const started = Promise.withResolvers<void>();
  let stall = false;
  const store = createVideoExportCheckpointStore(async () => ({
    ...f.root,
    async getFileHandle(name, options) {
      const handle = await f.root.getFileHandle(name, options);
      if (!stall) return handle;
      return { ...handle, async getFile() { started.resolve(); return opening.promise; } };
    },
  }));
  assert.equal(await store.save(project, video), true);
  const original = f.file!;
  stall = true;
  const pending = store.read(project);
  await bounded(started.promise);
  const clear = store.disableAndClear();
  assert.equal(await bounded(pending), undefined);
  await bounded(clear);
  assert.equal(f.file, undefined);
  opening.resolve(original);
  stall = false;
  store.enable();
  assert.equal(await store.save(project, video), true);
  assert.ok(await store.read(project));
});
test('logout releases a stalled MP4 verification without caller signal before clearing the slot', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const stall = stalledBlob(f.file!); f.file = stall.blob;
  const pending = store.read(project);
  await bounded(stall.started);
  const clear = store.disableAndClear();
  assert.equal(await bounded(pending), undefined);
  await bounded(clear); assert.equal(f.file, undefined);
  stall.finish(new ArrayBuffer(36));
  store.enable(); assert.equal(await store.save(project, video), true);
  assert.ok(await store.read(project));
});
test('cancelled export hashing leaves the last committed MP4 untouched', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const original = f.file!, stall = stalledBlob(video.blob), controller = new AbortController();
  const pending = store.save({...project, version: 4}, {...video, blob: stall.blob}, controller.signal);
  await bounded(stall.started);
  controller.abort();
  await assert.rejects(bounded(pending), {name:'AbortError'});
  assert.equal(f.file, original); assert.equal(f.writes, 2);
  assert.ok(await bounded(store.read(project)));
  stall.finish(new ArrayBuffer(1024 * 1024));
});

function browserFixture(t: import('node:test').TestContext) {
  const keys = ['document', 'window', 'MediaRecorder'] as const;
  const previous = keys.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  const canvas = { width: 0, height: 0, getContext: () => ({}), captureStream: undefined as (() => void) | undefined };
  const document = { visibilityState: 'visible', createElement: (tag: string) => tag === 'canvas' ? canvas : { requestVideoFrameCallback() {} } };
  const window = { AudioContext: undefined as (new () => object) | undefined };
  for (const [key, value] of [['document', document], ['window', window], ['MediaRecorder', undefined]] as const) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  t.after(() => keys.forEach((key, i) => previous[i] ? Object.defineProperty(globalThis, key, previous[i]!) : Reflect.deleteProperty(globalThis, key)));
  return { canvas, document, window };
}
test('decoder-only strict resume can recover the exact saved MP4 without requiring an encoder or audio mixer', async t => {
  const browser = browserFixture(t);
  const settings = { strictClipRun:true, localFinish:false, voice:'qwen', localRoleFallback:false,
    mixProjectMusic:true, sendClipReferences:true, sendAudioReferences:true, allowOwnServerCpuMp4:false };
  const fresh = {...project, status:'Schnittbereit', directorMode:'ltx-full', directorVoice:'qwen', directorInput:settings} as unknown as Parameters<typeof directorResumeIntent>[0];
  const intent = directorResumeIntent(fresh, settings);
  assert.ok(intent);
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(fresh, video, undefined, {intent, warnings:['Lippensynchronisation unbestätigt.']}), true);
  const blocked = checkDirectorRenderPrerequisites(true, true);
  assert.ok(blocked instanceof Error); assert.match(blocked.message,/Kein neuer KI-Medienauftrag/);
  assert.equal(browser.canvas.width, 0); assert.equal(browser.canvas.height, 0);
  assert.throws(() => checkDirectorRenderPrerequisites(true, false), /Kein neuer KI-Medienauftrag/);
  let decoded = 0, confirmed = 0;
  const io = { read: (p: typeof fresh, signal?: AbortSignal) => store.read(p, signal),
    // Controlled decoder boundary; actual Blob bytes and SHA-256 verified by the store.
    restore: async (stored: NonNullable<Awaited<ReturnType<typeof store.read>>>) => {
      decoded++; assert.deepEqual(new Uint8Array(await stored.blob.arrayBuffer()), bytes);
      return { ...video, videoUrl:'blob:restored-fixture', browserAudioTrackDetected: null };
    },
    confirm: async () => {confirmed++; return fresh;}, release: () => assert.fail('must retain restored URL') };
  const recovered = await recoverDirectorExport(fresh,intent,80,true,io);
  assert.ok(recovered); assert.equal(recovered.video.videoUrl,'blob:restored-fixture');
  assert.deepEqual(recovered.warnings,['Lippensynchronisation unbestätigt.']);
  assert.equal(decoded,1); assert.equal(confirmed,1);
  // Changed identity is a miss, not a bypass of the original render gate.
  const miss = await recoverDirectorExport({...fresh,version:4},intent,80,true,io);
  assert.equal(miss,undefined); assert.equal(decoded,1); assert.equal(confirmed,1);
  assert.ok(blocked); assert.equal(f.writes,2);
});
test('normal production retains the hard preflight and hidden tabs cannot opt into recovery-only mode', t => {
  const browser = browserFixture(t);
  browser.canvas.captureStream = () => {};
  Object.defineProperty(globalThis,'MediaRecorder',{configurable:true,value:class {}});
  assert.equal(checkDirectorRenderPrerequisites(false,false),undefined);
  assert.throws(()=>checkDirectorRenderPrerequisites(true,false),/Sprachprüfung/);
  assert.match(checkDirectorRenderPrerequisites(true,true)!.message,/Sprachprüfung/);
  browser.window.AudioContext = class {};
  assert.equal(checkDirectorRenderPrerequisites(true,false),undefined);
  browser.document.visibilityState='hidden';
  assert.throws(()=>checkDirectorRenderPrerequisites(false,true),/Vordergrund/);
});

test('queued save cannot acquire verification flags supplied only after submission', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  const unverified = { ...video, videoDecodeVerified: false };
  const pending = store.save(project, unverified);
  unverified.videoDecodeVerified = true;
  assert.equal(await pending, false);
  assert.equal(f.writes, 0);
});

test('MP4 checkpoint retains the verified Blob and metadata across asynchronous header writes', async () => {
  const f = fixture();
  const start = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  let first = true;
  const store = createVideoExportCheckpointStore(async () => ({
    ...f.root,
    async getFileHandle(name, options) {
      const handle = await f.root.getFileHandle(name, options);
      return { ...handle, async createWritable() {
        const writer = await handle.createWritable();
        return { ...writer, async write(part: Blob) {
          if (first) { first = false; start.resolve(); await finish.promise; }
          await writer.write(part);
        } };
      } };
    },
  }));
  const supplied = { ...video, mp4Recovery: { ...video.mp4Recovery } };
  const pending = store.save(project, supplied);
  await bounded(start.promise);
  supplied.blob = new Blob([new Uint8Array(bytes.length)], { type: 'video/mp4' });
  supplied.durationSec = 20;
  supplied.mp4Recovery.width = 640;
  finish.resolve();
  assert.equal(await bounded(pending), true);
  const recovered = await store.read(project);
  assert.ok(recovered, 'hashes and stored bytes must describe the same verified MP4');
  assert.deepEqual(new Uint8Array(await recovered.blob.arrayBuffer()), bytes);
  assert.equal(recovered.manifest.durationSec, 80);
  assert.equal(recovered.manifest.recovery.width, 1080);
});

test('queued save keeps recovery dimensions and duration from the original verified export', async () => {
  const f = fixture();
  const start = Promise.withResolvers<void>(), finish = Promise.withResolvers<typeof f.root>();
  const store = createVideoExportCheckpointStore(async () => { start.resolve(); return finish.promise; });
  const supplied = { ...video, mp4Recovery: { ...video.mp4Recovery } };
  const pending = store.save(project, supplied);
  await bounded(start.promise);
  supplied.durationSec = 20;
  supplied.mp4Recovery.width = 640;
  supplied.subtitleSrt = 'changed';
  finish.resolve(f.root);
  assert.equal(await bounded(pending), true);
  const recovered = await store.read(project);
  assert.ok(recovered);
  assert.equal(recovered.manifest.durationSec, 80);
  assert.equal(recovered.manifest.recovery.width, 1080);
  assert.equal(recovered.manifest.subtitleSrt, video.subtitleSrt);
});
