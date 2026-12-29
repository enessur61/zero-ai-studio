import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVideoExportCheckpointStore, recoverConfirmedMp4, type StoredMp4 } from '../lib/videoExportCheckpoint.ts';
import { checkDirectorRenderPrerequisites } from '../src/zero/evolution/exportReadiness.ts';
import { directorResumeIntent, recoverDirectorExport } from '../lib/directorExportResume.mjs';

const project = { id: 'episode-a', ownerId: 'owner-a', version: 3, updatedAt: '2026-12-06T12:00:00Z' };
const bytes = new Uint8Array(1024 * 1024 + 17).map((_, i) => i % 251);
const video = { blob: new Blob([bytes], { type: 'video/mp4' }), sizeBytes: bytes.length, mimeType: 'video/mp4', durationSec: 80,
  hasAudioTrack: true, audioTrackMetadataVerified: true, videoDecodeVerified: true, audioPlaybackVerified: false as const,
  fullSceneClipsUsed: true, subtitleSrt: '1\n00:00:00,000 --> 00:00:01,000\nHallo\n',
  mp4Recovery: { width: 1080, height: 1920, allowRecorderLeadIn: false, useVideoPresentationEnd: false } };
const strictResume = {
  intent: JSON.stringify(['director-full-clip-v1', 'qwen', false, true, true, true, false]),
  warnings: ['Lippensynchronisation unbestätigt.'],
};
const alternateBlob = new Blob(['alternate test payload'], { type: 'video/mp4' });
const alternateVideo = { ...video, blob: alternateBlob, sizeBytes: alternateBlob.size, fullSceneClipsUsed: false };
function fixture() {
  let file: Blob | undefined;
  let failWrite = false, writes = 0, aborts = 0;
  const root = {
    async getFileHandle(_name: string, options?: { create?: boolean }) {
      if (!file && !options?.create) throw new DOMException('missing', 'NotFoundError');
      return { async getFile() { if (!file) throw new DOMException('missing', 'NotFoundError'); return file; }, async createWritable() {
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


test('alternate or untagged exports cannot replace the regular Director checkpoint for the same revision', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  const metadata = { ...strictResume, warnings: [...strictResume.warnings] };
  assert.equal(await store.save(project, video, undefined, metadata), true);
  const original = f.file!;
  metadata.warnings.push('later mutation');

  assert.equal(await store.save(project, alternateVideo), false);
  assert.equal(await store.save(project, alternateVideo, undefined, metadata), false);
  assert.equal(await store.save(project, video, undefined, { ...metadata, warnings: ['x'.repeat(1501)] }), false);
  assert.equal(await store.save(project, video), false);
  const unavailableRead = createVideoExportCheckpointStore(async () => ({
    ...f.root,
    async getFileHandle(name, options) {
      if (!options?.create) throw new DOMException('temporary read failure', 'NotReadableError');
      return f.root.getFileHandle(name, options);
    },
  }));
  assert.equal(await unavailableRead.save(project, alternateVideo), false);
  assert.equal(f.file, original);
  assert.equal(f.writes, 2);

  const afterReload = createVideoExportCheckpointStore(async () => f.root);
  const restored = await afterReload.read(project);
  assert.deepEqual(restored?.manifest.directorResume, strictResume);
  assert.deepEqual(new Uint8Array(await restored!.blob.arrayBuffer()), bytes);
});

test('same-slot protection reads only the prefix and manifest and allows a regular replacement', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video, undefined, strictResume), true);
  const original = f.file!;
  const headerLength = new DataView(await original.slice(0, 4).arrayBuffer()).getUint32(0);
  const tracked = new Blob([original]);
  const ranges: Array<[number | undefined, number | undefined]> = [];
  tracked.slice = (start?, end?, type?) => {
    ranges.push([start, end]);
    return Blob.prototype.slice.call(tracked, start, end, type);
  };
  f.file = tracked;
  assert.equal(await store.save(project, alternateVideo), false);
  assert.deepEqual(ranges, [[0, 36], [36, 36 + headerLength]]);
  const replacement = { ...alternateVideo, fullSceneClipsUsed: true };
  assert.equal(await store.save(project, replacement, undefined, strictResume), true);
  assert.equal((await store.read(project))?.blob.size, replacement.sizeBytes);
});

test('the last-export slot still accepts another project or revision and replaces a corrupt header', async () => {
  for (const other of [{ ...project, id: 'episode-b' }, { ...project, version: 4 }]) {
    const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
    assert.equal(await store.save(project, video, undefined, strictResume), true);
    assert.equal(await store.save(other, alternateVideo), true);
    assert.equal(await store.read(project), undefined);
    assert.equal((await store.read(other))?.blob.size, alternateVideo.sizeBytes);
  }
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video, undefined, strictResume), true);
  const stored = f.file!;
  const digestByte = new Uint8Array(await stored.slice(4, 5).arrayBuffer());
  digestByte[0] ^= 1;
  f.file = new Blob([stored.slice(0, 4), digestByte, stored.slice(5)]);
  assert.equal(await store.save(project, alternateVideo), true);
  const restored = await store.read(project);
  assert.equal(restored?.blob.size, alternateVideo.sizeBytes);
  assert.equal(restored?.manifest.directorResume, undefined);
});

test('storyboard checkpoint keeps its resume tag and cannot label an all-clip export', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  const metadata = { intent: JSON.stringify(['director-storyboard-v1', 'local', false, false, false, false, false]), warnings: [] };
  assert.equal(await store.save(project, { ...video, fullSceneClipsUsed: undefined }, undefined, metadata), true);
  const restored = await store.read(project);
  assert.equal(restored?.manifest.fullSceneClipsUsed, false);
  assert.deepEqual(restored?.manifest.directorResume, metadata);
  assert.equal(await store.save(project, video, undefined, metadata), false);
  assert.deepEqual((await store.read(project))?.manifest.directorResume, metadata);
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
test('cancellation during the alternate save header check cannot overwrite the regular export', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video, undefined, strictResume), true);
  const original = f.file!;
  const stall = stalledBlob(original), controller = new AbortController();
  f.file = stall.blob;
  const pending = store.save(project, alternateVideo, controller.signal);
  await bounded(stall.started);
  controller.abort();
  await assert.rejects(bounded(pending), { name: 'AbortError' });
  f.file = original;
  assert.deepEqual((await bounded(store.read(project)))?.manifest.directorResume, strictResume);
  stall.finish(new ArrayBuffer(36));
  assert.equal(f.file, original);
  assert.equal(f.writes, 2);
});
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
test('only explicit local routes can preflight WebCodecs without MediaRecorder', t => {
  const browser = browserFixture(t);
  for (const [key, value] of [['VideoEncoder',class {static isConfigSupported() {}}],['VideoFrame',class {}]] as const) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(() => { if(previous) Object.defineProperty(globalThis,key,previous); else Reflect.deleteProperty(globalThis,key); });
  }
  assert.equal(checkDirectorRenderPrerequisites(false,false,true), undefined);
  assert.throws(() => checkDirectorRenderPrerequisites(false,false,false), /Videoexport/);
  assert.throws(() => checkDirectorRenderPrerequisites(true,false,true), /Videoexport/);
  assert.ok(checkDirectorRenderPrerequisites(true,true,true) instanceof Error);
  assert.throws(() => checkDirectorRenderPrerequisites(true,false,false,true), /Videoexport/);
  const offline = Object.getOwnPropertyDescriptor(globalThis,'OfflineAudioContext');
  Object.defineProperty(globalThis,'OfflineAudioContext',{configurable:true,value:class {}});
  t.after(() => {
    if (offline) Object.defineProperty(globalThis,'OfflineAudioContext',offline);
    else Reflect.deleteProperty(globalThis,'OfflineAudioContext');
  });
  assert.throws(() => checkDirectorRenderPrerequisites(true,false,false,true), /Sprachprüfung/);
  browser.window.AudioContext = class {};
  assert.equal(checkDirectorRenderPrerequisites(true,false,false,true),undefined);
  assert.throws(() => checkDirectorRenderPrerequisites(false,false,false,true), /Videoexport/);
  assert.throws(() => checkDirectorRenderPrerequisites(true,false,false,false), /Videoexport/);
  browser.document.visibilityState = 'hidden';
  assert.throws(() => checkDirectorRenderPrerequisites(true,true,false,true), /Vordergrund/);
  assert.throws(() => checkDirectorRenderPrerequisites(false,true,true), /Vordergrund/);
});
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

function fixtureProvenance() {
  return {format: 1 as const, projectId: project.id, clips: Array.from({length: 8}, (_,i) => ({
    sceneId: 'scene-'+i, clipId: `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12,'0')}`, sha256: 'a'.repeat(64), sizeBytes: 2048,
    contentType: 'video/mp4' as const, frameCount: 240,
  }))};
}
test('strict source hashes and frame ordering survive reload, and older checkpoints remain readable', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video, undefined, strictResume), true);
  assert.equal((await store.read(project))?.manifest.sourceClipProvenance, undefined);
  const proof = fixtureProvenance();
  assert.equal(await store.save(project, {...video,sourceClipProvenance:proof}, undefined, strictResume), true);
  const restored = await createVideoExportCheckpointStore(async () => f.root).read(project);
  assert.ok(restored);
  assert.deepEqual(restored.manifest.sourceClipProvenance, proof);
  assert.deepEqual(new Uint8Array(await restored.blob.arrayBuffer()), bytes);
  const stored = f.file;
  assert.equal(await store.save(project, video, undefined, strictResume), false, 'unproven replacement must not downgrade the saved cut');
  assert.equal(f.file, stored);
  assert.equal(await store.save(project, {...video,sourceClipProvenance:{...proof,projectId:'other'}}, undefined, strictResume), false);
  assert.equal(await store.save(project, {...alternateVideo,sourceClipProvenance:proof}), false);
  assert.equal(f.file, stored);
});
test('a submitted source proof is copied before async writes and covered by the manifest digest', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  const proof = fixtureProvenance(), expected=structuredClone(proof);
  const pending=store.save(project,{...video,sourceClipProvenance:proof},undefined,strictResume);
  proof.clips[0].sha256='b'.repeat(64);
  proof.clips.reverse();
  assert.equal(await pending,true);
  assert.deepEqual((await store.read(project))?.manifest.sourceClipProvenance,expected);
  const original=f.file!, prefix=await original.slice(0,36).arrayBuffer();
  const length=new DataView(prefix).getUint32(0);
  const manifest=JSON.parse(await original.slice(36,36+length).text());
  manifest.sourceClipProvenance.clips[0].sha256='c'.repeat(64);
  f.file=new Blob([prefix,JSON.stringify(manifest),original.slice(36+length)]);
  assert.equal(await store.read(project),undefined,'changing the proof without the header digest fails verification');
});

test('damaged finished MP4 retains only its verified source manifest for automatic resume', async () => {
  const f=fixture(), store=createVideoExportCheckpointStore(async()=>f.root), proof=fixtureProvenance();
  assert.equal(await store.save(project,{...video,sourceClipProvenance:proof},undefined,strictResume),true);
  const original=f.file!, length=new DataView(await original.slice(0,4).arrayBuffer()).getUint32(0), offset=36+length;
  for(const damaged of [new Blob([original.slice(0,-1),new Uint8Array([255])]),original.slice(0,-1),original.slice(0,offset)]) {
    f.file=damaged;
    assert.equal(await store.read(project),undefined);
    const resume=await store.readForResume(project);
    assert.ok(resume && 'mediaUnavailable' in resume && resume.mediaUnavailable);
    assert.deepEqual(resume.manifest.sourceClipProvenance,proof);
    assert.equal('blob' in resume,false);
    assert.equal(await store.readForResume({...project,ownerId:'another-owner'}),undefined);
    assert.equal(await store.save(project,video,undefined,strictResume),false);
    assert.equal(f.file,damaged);
  }
  assert.equal(await store.save(project,{...video,sourceClipProvenance:proof},undefined,strictResume),true);
  assert.ok(await store.read(project));
});
test('legacy damaged bodies and unreadable source headers do not become provenance', async () => {
  const f=fixture(), store=createVideoExportCheckpointStore(async()=>f.root);
  assert.equal(await store.save(project,video,undefined,strictResume),true);
  f.file=f.file!.slice(0,-1);
  assert.equal(await store.readForResume(project),undefined);
  assert.equal(await store.save(project,{...video,sourceClipProvenance:fixtureProvenance()},undefined,strictResume),true);
  const original=f.file!;
  f.file=new Blob([original.slice(0,4),new Uint8Array(32),original.slice(36)]);
  assert.equal(await store.readForResume(project),undefined);
});

function fixtureAudioProof() {
  return {format:1 as const,projectId:project.id,includeVoices:true,voices:[{sceneId:'scene-0',sha256:'c'.repeat(64),sizeBytes:10,speechSha256:'d'.repeat(64)}],music:{sha256:'e'.repeat(64),sizeBytes:20}};
}
test('source audio and role identity persists on reload and prevents a same-revision proof downgrade or change',async()=>{
  const f=fixture(), store=createVideoExportCheckpointStore(async()=>f.root);
  const sourceClipProvenance=fixtureProvenance(), sourceAudioProvenance=fixtureAudioProof(), expected=structuredClone(sourceAudioProvenance);
  const saved=store.save(project,{...video,sourceClipProvenance,sourceAudioProvenance},undefined,strictResume);
  sourceAudioProvenance.voices[0].sha256='f'.repeat(64);
  assert.equal(await saved,true);
  const reload=createVideoExportCheckpointStore(async()=>f.root);
  assert.deepEqual((await reload.read(project))?.manifest.sourceAudioProvenance,expected);
  const original=f.file;
  assert.equal(await reload.save(project,{...video,sourceClipProvenance},undefined,strictResume),false);
  assert.equal(await reload.save(project,{...video,sourceClipProvenance,sourceAudioProvenance},undefined,strictResume),false);
  assert.equal(await reload.save(project,{...video,sourceAudioProvenance:expected},undefined,strictResume),false);
  assert.equal(f.file,original);
  f.file=f.file!.slice(0,-1);
  const damaged=await reload.readForResume(project);assert.ok(damaged&&'mediaUnavailable' in damaged);
  assert.deepEqual(damaged.manifest.sourceAudioProvenance,expected);
  assert.equal(await reload.save(project,{...video,sourceClipProvenance,sourceAudioProvenance:expected},undefined,strictResume),true);
});
test('hashed but invalid audio manifest is not treated as an automatic resume miss',async()=>{
  const f=fixture(),store=createVideoExportCheckpointStore(async()=>f.root);
  assert.equal(await store.save(project,{...video,sourceClipProvenance:fixtureProvenance(),sourceAudioProvenance:fixtureAudioProof()},undefined,strictResume),true);
  const original=f.file!, length=new DataView(await original.slice(0,4).arrayBuffer()).getUint32(0), manifest=JSON.parse(await original.slice(36,36+length).text());
  manifest.sourceAudioProvenance.voices[0].sceneId='wrong-slot';
  const header=new TextEncoder().encode(JSON.stringify(manifest)),prefix=new Uint8Array(36);
  new DataView(prefix.buffer).setUint32(0,header.length);prefix.set(new Uint8Array(await crypto.subtle.digest('SHA-256',header)),4);
  f.file=new Blob([prefix,header,original.slice(36+length)]);
  assert.equal(await store.read(project),undefined);
  await assert.rejects(store.readForResume(project),/Neuauftrag/);
  const invalid=f.file;
  assert.equal(await store.save(project,{...video,sourceClipProvenance:fixtureProvenance(),sourceAudioProvenance:fixtureAudioProof()},undefined,strictResume),false);
  assert.equal(f.file,invalid);
});


test('shared historical export recovery reads original bytes, decodes once and confirms the fresh project revision', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video, undefined, strictResume), true);
  const calls: string[] = [];
  const result = await recoverConfirmedMp4(project, {
    read: (identity, signal) => { calls.push('read'); return store.read(identity, signal); },
    async restore(stored) { calls.push('decode'); assert.deepEqual(new Uint8Array(await stored.blob.arrayBuffer()), bytes); return {videoUrl: 'blob:verified', blob: stored.blob}; },
    async confirm() { calls.push('confirm'); return {...project}; },
    isCurrent: () => true,
    release: url => calls.push('release:' + url),
  });
  assert.deepEqual(calls, ['read', 'decode', 'confirm']);
  assert.equal(result.video.videoUrl, 'blob:verified');
  assert.deepEqual(result.manifest.directorResume, strictResume);
  assert.equal(result.manifest.subtitleSrt, video.subtitleSrt);
  assert.equal(f.writes, 2, 'cross-studio opening is read-only');
});
test('shared recovery does not decode a missing or foreign checkpoint and does not fall back to a new export', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const stored = (await store.read(project))!;
  const base = {
    async read() { return stored as StoredMp4 | undefined; },
    async restore() { assert.fail('foreign or missing checkpoint reached decoder'); },
    async confirm() { assert.fail('missing checkpoint reached server confirmation'); },
    isCurrent: () => true,
    release() { assert.fail('no URL should have been produced'); },
  };
  await assert.rejects(recoverConfirmedMp4({...project, ownerId: 'other'}, base), /Keine gültige/);
  await assert.rejects(recoverConfirmedMp4(project, {...base, read: async () => undefined}), /Keine gültige/);
  await assert.rejects(recoverConfirmedMp4({...project, ownerId: undefined}, base), /Projektidentität/);
  await assert.rejects(recoverConfirmedMp4(project, {...base, isCurrent: () => false}), {name: 'AbortError'});
});
test('shared recovery releases unpublished decoder URLs on changed server revision, cancellation or failed confirmation', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  for (const scenario of ['revision', 'owner', 'abort', 'switch', 'unavailable'] as const) {
    const controller = new AbortController();
    let current = true, decoded = 0;
    const released: string[] = [];
    await assert.rejects(recoverConfirmedMp4(project, {
      read: (identity, signal) => store.read(identity, signal),
      async restore() { decoded++; return {videoUrl: 'blob:unpublished'}; },
      async confirm() {
        if (scenario === 'abort') controller.abort();
        if (scenario === 'switch') current = false;
        if (scenario === 'unavailable') throw Error('project read unavailable');
        return {...project, version: scenario === 'revision' ? 4 : project.version, ownerId: scenario === 'owner' ? 'other' : project.ownerId};
      },
      isCurrent: () => current,
      release: url => released.push(url),
    }, controller.signal));
    assert.equal(decoded, 1);
    assert.deepEqual(released, ['blob:unpublished']);
  }
  assert.ok(await store.read(project), 'failed opening preserves saved original');
});

function studioSlotsFixture() {
  const director = fixture(), studio = fixture();
  const files = new Map([
    ['zero-completed-mp4-v1.bin', director],
    ['zero-video-studio-mp4-v1.bin', studio],
  ]);
  const root = {
    async getFileHandle(name: string, options?: { create?: boolean }) {
      assert.ok(files.has(name), 'only the two fixed, bounded slots may be opened');
      return files.get(name)!.root.getFileHandle(name, options);
    },
    async removeEntry(name: string) { assert.ok(files.has(name)); await files.get(name)!.root.removeEntry(); },
  };
  const open = async () => root;
  return { director, studio, root, open };
}

test('manual studio MP4 survives reload in its own slot without replacing the Director resume target', async () => {
  const f = studioSlotsFixture();
  const director = createVideoExportCheckpointStore(f.open);
  const editor = createVideoExportCheckpointStore(f.open, 'video-studio');
  assert.equal(await director.save(project, video, undefined, strictResume), true);
  const original = f.director.file;
  const warnings = ['Manueller Schnitt: Ton nicht hörgeprüft.'];
  const pending = editor.save(project, {...alternateVideo, mediaWarnings: warnings});
  warnings[0] = 'mutated after submission';
  assert.equal(await pending, true);
  assert.equal(f.director.file, original);
  assert.ok(f.studio.file);
  const reloadedDirector = createVideoExportCheckpointStore(f.open);
  const reloadedEditor = createVideoExportCheckpointStore(f.open, 'video-studio');
  assert.deepEqual((await reloadedDirector.readForResume(project))?.manifest.directorResume, strictResume);
  const stored = await reloadedEditor.read(project);
  assert.ok(stored);
  assert.deepEqual(stored.manifest.studioExport?.warnings, ['Manueller Schnitt: Ton nicht hörgeprüft.']);
  assert.equal(stored.manifest.directorResume, undefined);
  assert.equal(await stored.blob.text(), await alternateBlob.text());
  assert.equal(await reloadedEditor.readForResume(project), undefined, 'historical editor output cannot resume Director automatically');
  for (const foreign of [{...project, ownerId: 'other'}, {...project, version: 4}, {...project, updatedAt: 'later'}, {...project, id: 'other'}]) {
    assert.equal(await reloadedEditor.read(foreign), undefined);
  }
  assert.equal(await reloadedEditor.save(project, video, undefined, strictResume), false, 'manual slot cannot receive a Director resume intent');
  assert.equal(await reloadedEditor.save(project, {...video, mediaWarnings: ['x'.repeat(1501)]}), false);
  assert.equal(f.studio.writes, 2);
});

test('studio success requires an exact committed header and media readback; corrupted output never reports saved', async () => {
  for (const corruption of ['body', 'header', 'read-error'] as const) {
    const f = studioSlotsFixture();
    const director = createVideoExportCheckpointStore(f.open);
    assert.equal(await director.save(project, video, undefined, strictResume), true);
    const original = f.director.file;
    const editor = createVideoExportCheckpointStore(async () => ({...f.root,
      async getFileHandle(name, options) {
        const handle = await f.root.getFileHandle(name, options);
        if (options?.create) return {...handle, async createWritable() {
          const writer = await handle.createWritable();
          return {...writer, async close() {
            await writer.close();
            if (corruption === 'body') f.studio.file = f.studio.file!.slice(0, -1);
            if (corruption === 'header') f.studio.file = new Blob([new Uint8Array([0,0,0,0]), f.studio.file!.slice(4)]);
          }};
        }};
        if (corruption === 'read-error') throw new DOMException('temporary failure', 'NotReadableError');
        return handle;
      },
    }), 'video-studio');
    assert.equal(await editor.save(project, alternateVideo), false, corruption);
    assert.equal(f.director.file, original);
    assert.ok(await director.read(project));
    // The verified in-memory export is unchanged, and an explicit retry can
    // store these same bytes once storage is usable again.
    assert.equal(await alternateVideo.blob.text(), 'alternate test payload');
    const retry = createVideoExportCheckpointStore(f.open, 'video-studio');
    assert.equal(await retry.save(project, alternateVideo), true);
    assert.equal(await (await retry.read(project))!.blob.text(), 'alternate test payload');
  }
});

test('a file copied between source slots cannot be relabelled as another production; quota errors preserve both committed cuts', async () => {
  const f = studioSlotsFixture(), director = createVideoExportCheckpointStore(f.open), editor = createVideoExportCheckpointStore(f.open, 'video-studio');
  assert.equal(await director.save(project, video, undefined, strictResume), true);
  assert.equal(await editor.save(project, alternateVideo), true);
  const originalDirector = f.director.file!, originalEditor = f.studio.file!;
  f.director.file = originalEditor; f.studio.file = originalDirector;
  assert.equal(await director.read(project), undefined);
  assert.equal(await editor.read(project), undefined);
  f.director.file = originalDirector; f.studio.file = originalEditor;
  f.studio.fail();
  assert.equal(await editor.save({...project, version: 4}, video), false);
  assert.equal(f.studio.file, originalEditor);
  assert.equal(f.director.file, originalDirector);
  assert.ok(await editor.read(project));
});

test('logout invalidates pending writes and clears both independent slots before re-login', async () => {
  const f = studioSlotsFixture(), director = createVideoExportCheckpointStore(f.open), editor = createVideoExportCheckpointStore(f.open, 'video-studio');
  assert.equal(await director.save(project, video, undefined, strictResume), true);
  assert.equal(await editor.save(project, alternateVideo), true);
  const pending = editor.save(project, video);
  const clear = Promise.all([director.disableAndClear(), editor.disableAndClear()]);
  assert.equal(await pending, false);
  await clear;
  assert.equal(f.director.file, undefined); assert.equal(f.studio.file, undefined);
  assert.equal(await director.read(project), undefined); assert.equal(await editor.read(project), undefined);
  assert.equal(await editor.save(project, video), false);
  director.enable(); editor.enable();
  assert.equal(await editor.save(project, alternateVideo), true);
  assert.equal(await director.readForResume(project), undefined);
});

test('studio persistence checks the fresh identity before writes and retries a verified Blob without rendering', async () => {
  const { persistConfirmedStudioMp4 } = await import('../lib/videoExportCheckpoint.ts');
  const f = studioSlotsFixture(), editor = createVideoExportCheckpointStore(f.open, 'video-studio');
  const calls: string[] = [];
  const io = { confirm: async () => { calls.push('confirm'); return {...project}; },
    save: (...args: Parameters<typeof editor.save>) => { calls.push('save'); return editor.save(...args); },
    isCurrent: () => true };
  assert.equal(await persistConfirmedStudioMp4(project, alternateVideo, {...io, confirm: async () => { throw Error('temporary connection failure'); }}), false);
  assert.equal(await persistConfirmedStudioMp4({...project, ownerId: undefined}, alternateVideo, io), false);
  for (const changed of [{...project, version: 4}, {...project, ownerId: 'other'}, {...project, updatedAt: 'new'}, undefined]) {
    await assert.rejects(persistConfirmedStudioMp4(project, alternateVideo, {...io, confirm: async () => changed}), /verändert/);
  }
  assert.equal(f.studio.writes, 0); assert.deepEqual(calls, []);
  assert.equal(await persistConfirmedStudioMp4(project, alternateVideo, {...io, save: async () => false}), false);
  assert.equal(await persistConfirmedStudioMp4(project, alternateVideo, io), true);
  assert.deepEqual(calls, ['confirm', 'confirm', 'save', 'confirm']);
  assert.equal(await (await editor.read(project))!.blob.text(), await alternateBlob.text());
});

test('studio save never publishes success after a late revision switch or cancellation', async () => {
  const { persistConfirmedStudioMp4 } = await import('../lib/videoExportCheckpoint.ts');
  for (const stage of ['confirm', 'save', 'abort'] as const) {
    let current = true, writes = 0;
    const controller = new AbortController();
    await assert.rejects(persistConfirmedStudioMp4(project, alternateVideo, {
      async confirm() { if (stage === 'confirm') current = false; return {...project}; },
      async save() { writes++; if (stage === 'abort') controller.abort(); else current = false; return true; },
      isCurrent: () => current,
    }, controller.signal), {name: 'AbortError'});
    assert.equal(writes, stage === 'confirm' ? 0 : 1);
  }
});

// Another device can change or delete a project while OPFS commits the bytes.
// A successful write is not authority to mark those historical bytes current.
test('studio readback must still match the server revision after committing the checkpoint', async () => {
  const { persistConfirmedStudioMp4, StudioExportProjectChangedError } = await import('../lib/videoExportCheckpoint.ts');
  for (const changed of [{...project, version: 4}, undefined]) {
    const f = studioSlotsFixture(), editor = createVideoExportCheckpointStore(f.open, 'video-studio');
    let confirmed = 0;
    await assert.rejects(persistConfirmedStudioMp4(project, alternateVideo, {
      async confirm() { return confirmed++ === 0 ? project : changed; },
      save: (...args) => editor.save(...args), isCurrent: () => true,
    }), StudioExportProjectChangedError);
    assert.equal(confirmed, 2);
    assert.ok(await editor.read(project), 'historical checkpoint is left intact');
    assert.equal(await editor.read({...project, version: 4}), undefined);
  }
});


test('Director acknowledges an export only after reading back the exact committed MP4 and manifest', async () => {
  for (const corruption of ['body', 'header', 'read-error'] as const) {
    const f = fixture();
    const store = createVideoExportCheckpointStore(async () => ({...f.root,
      async getFileHandle(name, options) {
        if (corruption === 'read-error' && f.file && !options?.create) throw new DOMException('readback unavailable', 'NotReadableError');
        const handle = await f.root.getFileHandle(name, options);
        if (!options?.create) return handle;
        return {...handle, async createWritable() {
          const writer = await handle.createWritable();
          return {...writer, async close() {
            await writer.close();
            if (corruption === 'body') f.file = f.file!.slice(0, -1);
            if (corruption === 'header') f.file = new Blob([new Uint8Array([0,0,0,0]), f.file!.slice(4)]);
          }};
        }};
      },
    }));
    assert.equal(await store.save(project, video, undefined, strictResume), false, corruption);
    const retry = createVideoExportCheckpointStore(async () => f.root);
    assert.equal(await retry.save(project, video, undefined, strictResume), true);
    assert.deepEqual(new Uint8Array(await (await retry.read(project))!.blob.arrayBuffer()), bytes);
  }
});

test('storyboard music proof survives reload and corrupt media, and cannot be replaced by an unproven export',async()=>{
  const f=fixture(), store=createVideoExportCheckpointStore(async()=>f.root);
  const proof={sha256:'a'.repeat(64),sizeBytes:1920044};
  const scored={...alternateVideo,verifiedMusicSource:{...proof}};
  const metadata={intent:JSON.stringify(['director-storyboard-v1','local',false,true,false,false,false]),warnings:[]};
  const pending=store.save(project,scored,undefined,metadata);
  scored.verifiedMusicSource.sha256='b'.repeat(64);
  assert.equal(await pending,true);
  const reloaded=createVideoExportCheckpointStore(async()=>f.root);
  const recovered=await reloaded.read(project);
  assert.deepEqual(recovered?.manifest.verifiedMusicSource,proof);
  const original=f.file!;
  assert.equal(await reloaded.save(project,alternateVideo,undefined,metadata),false);
  assert.equal(await reloaded.save(project,scored,undefined,metadata),false);
  assert.equal(await reloaded.save(project,{...video,verifiedMusicSource:proof},undefined,strictResume),false);
  assert.equal(await reloaded.save(project,{...scored,hasAudioTrack:false},undefined,metadata),false);
  assert.equal(await reloaded.save(project,{...scored,verifiedMusicSource:{...proof,sizeBytes:0}},undefined,metadata),false);
  assert.equal(f.file,original);
  f.file=original.slice(0,original.size-1);
  assert.equal(await reloaded.read(project),undefined);
  const unavailable=await reloaded.readForResume(project);
  assert.ok(unavailable && 'mediaUnavailable' in unavailable && unavailable.mediaUnavailable===true);
  assert.deepEqual(unavailable.manifest.verifiedMusicSource,proof);
});
