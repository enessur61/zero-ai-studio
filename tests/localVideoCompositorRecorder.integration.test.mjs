import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
const originalSetTimeout = window.setTimeout.bind(window);
const longTimers = [];
let timerSequence = 0;
window.setTimeout = (callback, delay = 0, ...args) => {
  const id = ++timerSequence;
  if (delay > 1000) { longTimers.push({ id, callback: () => callback(...args), delay, cleared: false }); return id; }
  queueMicrotask(() => callback(...args)); return id;
};
window.clearTimeout = (id) => { const timer = longTimers.find((item) => item.id === id); if (timer) timer.cleared = true; };
function fireLongTimer(delay) { const timer = longTimers.find((item) => item.delay === delay && !item.cleared); assert.ok(timer, `expected active ${delay}ms timer`); timer.cleared = true; timer.callback(); }
function concatBytes(...parts) { const out = new Uint8Array(parts.reduce((n,p)=>n+p.length,0)); let o=0; for(const p of parts){out.set(p,o);o+=p.length;} return out; }
function mp4U32(n) { const a=new Uint8Array(4);new DataView(a.buffer).setUint32(0,n);return a; }
function mp4Box(type,payload) { const a=new Uint8Array(8+payload.length);new DataView(a.buffer).setUint32(0,a.length);a.set([...type].map(c=>c.charCodeAt(0)),4);a.set(payload,8);return a; }
function mp4Full(type,payload) { return mp4Box(type,concatBytes(new Uint8Array(4),payload)); }
function mp4Track(kind,id,offset) {
 const tkhd=mp4Full('tkhd',concatBytes(mp4U32(0),mp4U32(0),mp4U32(id),mp4U32(0),mp4U32(1000)));
 const hdlr=mp4Full('hdlr',concatBytes(new Uint8Array(4),new TextEncoder().encode(kind),new Uint8Array(4)));
 const descriptor=(tag,payload)=>concatBytes(new Uint8Array([tag,payload.length]),payload);
 const sampleEntry=new Uint8Array(kind==='soun'?28:78),entryView=new DataView(sampleEntry.buffer);
 entryView.setUint16(6,1);
 let codecConfig;
 if(kind==='vide'){
  entryView.setUint16(24,640);entryView.setUint16(26,360);
  codecConfig=mp4Box('avcC',new Uint8Array([1,0x42,0,0x1e,0xff,0xe1,0,4,0x67,0x42,0,0x1e,1,0,2,0x68,0xce]));
 }else{
  entryView.setUint16(16,2);entryView.setUint16(18,16);entryView.setUint32(24,48000*65536);
  const asc=descriptor(5,new Uint8Array([0x11,0x90]));
  const decoder=descriptor(4,concatBytes(new Uint8Array([0x40,0x15,0,0,0,0,0,0,0,0,0,0,0]),asc));
  codecConfig=mp4Full('esds',descriptor(3,concatBytes(new Uint8Array([0,1,0]),decoder,descriptor(6,new Uint8Array([2])))));
 }
 const stsd=mp4Full('stsd',concatBytes(mp4U32(1),mp4Box(kind==='soun'?'mp4a':'avc1',concatBytes(sampleEntry,codecConfig))));
 const mdhd=mp4Full('mdhd',concatBytes(mp4U32(0),mp4U32(0),mp4U32(1000),mp4U32(1000)));
 const stsz=mp4Full('stsz',concatBytes(mp4U32(0),mp4U32(1),mp4U32(4)));
 const stts=mp4Full('stts',concatBytes(mp4U32(1),mp4U32(1),mp4U32(1000)));
 const stco=mp4Full('stco',concatBytes(mp4U32(1),mp4U32(offset)));
 const stsc=mp4Full('stsc',concatBytes(mp4U32(1),mp4U32(1),mp4U32(1),mp4U32(1)));
 return mp4Box('trak',concatBytes(tkhd,mp4Box('mdia',concatBytes(mdhd,hdlr,mp4Box('minf',mp4Box('stbl',concatBytes(stsd,stsz,stts,stco,stsc)))))));
}
function makeMp4Fixture(audio = true) {
 const ftyp=mp4Box('ftyp',new Uint8Array(16));
 const movieHeader=mp4Full('mvhd',concatBytes(mp4U32(0),mp4U32(0),mp4U32(1000),mp4U32(1000)));
 const placeholder=mp4Box('moov',concatBytes(movieHeader,mp4Track('vide',1,0),...(audio?[mp4Track('soun',2,0)]:[])));
 const start=ftyp.length+placeholder.length+8;
 const moov=mp4Box('moov',concatBytes(movieHeader,mp4Track('vide',1,start),...(audio?[mp4Track('soun',2,start+4)]:[])));
 return concatBytes(ftyp,moov,mp4Box('mdat',new Uint8Array(8)));
}
let opfsTestMode = 'off', opfsWriterAbortCount = 0, opfsEntryRemoveCount = 0, opfsGetFileCount = 0, resolvePendingOpfsWrite = null;
const originalStorageDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'storage');
function installOpfsTestMode(mode) {
  opfsTestMode = mode; opfsWriterAbortCount = 0; opfsEntryRemoveCount = 0; opfsGetFileCount = 0; resolvePendingOpfsWrite = null;
  if (mode === 'off') { delete window.navigator.storage; return; }
  Object.defineProperty(window.navigator, 'storage', { configurable: true, value: { async getDirectory() {
    return { async getFileHandle() {
      return { async createWritable() { return {
        async write() {
          if (opfsTestMode === 'quota') throw Object.assign(new Error('simulated OPFS quota'), { name: 'QuotaExceededError' });
          if (opfsTestMode === 'pending-write') await new Promise((resolve) => { resolvePendingOpfsWrite = resolve; });
        },
        async close() {},
        async abort() { opfsWriterAbortCount++; },
      }; },
      async getFile() { opfsGetFileCount++; if (opfsTestMode === 'unreadable') throw Object.assign(new Error('simulated snapshot read failure'), { name: 'NotReadableError' }); return new File(['unused'], 'opfs-test.mp4'); } };
    }, async removeEntry() { opfsEntryRemoveCount++; } };
  } } });
}
const tracks = []; let createdObjectUrls = 0, revokedObjectUrls = 0; let recorderMode = 'success', audioCloseCount = 0, sourceStopCount = 0, keepAliveStopCount = 0, supportsMp4 = false, forceEmptyMime = false, recordedContainer = 'webm', recorderStopCount = 0, latestRecorder = null;
class FakeTrack {
  constructor(kind) { this.kind = kind; this.stopped = false; tracks.push(this); }
  stop() { this.stopped = true; }
}
class FakeMediaStream {
  constructor(streamTracks = []) { this.streamTracks = streamTracks; }
  getTracks() { return this.streamTracks; }
  getVideoTracks() { return this.streamTracks.filter((track) => track.kind === 'video'); }
  getAudioTracks() { return this.streamTracks.filter((track) => track.kind === 'audio'); }
}
class FakeMediaRecorder {
  static isTypeSupported(type) { return !forceEmptyMime && type.startsWith(supportsMp4 ? 'video/mp4' : 'video/webm'); }
  constructor(stream, options = {}) {
    this.stream = stream;
    // Simulate a browser normalizing the requested codec MIME to its actual
    // negotiated container MIME.
    this.mimeType = forceEmptyMime ? '' : options.mimeType?.split(';')[0] || 'video/webm';
    this.state = 'inactive';
    latestRecorder = this;
  }
  start() {
    if (recorderMode === 'start-throws') throw new Error('fake-recorder-start-failure');
    this.state = 'recording';
    if (recorderMode === 'early-stop') window.setTimeout(() => this.stop(), 0);
    if (recorderMode === 'error') window.setTimeout(() => { this.state = 'inactive'; this.onerror?.({ error: new Error('fake-recorder-error') }); this.onstop?.(); }, 0);
  }
  stop() {
    if (this.state !== 'recording') return;
    recorderStopCount += 1;
    this.state = 'inactive';
    if (recorderMode === 'stop-no-event') return;
    const finish = () => {
      if (recorderMode !== 'empty' && recorderMode !== 'error') {
        const bytes = recordedContainer === 'webm'
          ? new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42])
          : recorderMode === 'bad-mp4-offset' ? (() => { const invalid = makeMp4Fixture(false); for (let i = 0; i < invalid.length - 4; i++) { if (String.fromCharCode(...invalid.slice(i, i + 4)) === 'stco') { new DataView(invalid.buffer, invalid.byteOffset, invalid.byteLength).setUint32(i + 12, 0xffffffff); break; } } return invalid; })() : recorderMode === 'bad-mp4-codec' ? (() => { const invalid = makeMp4Fixture(false); for (let i = 0; i < invalid.length - 4; i++) { if (String.fromCharCode(...invalid.slice(i, i + 4)) === 'avcC') { invalid[i + 9] = 0x64; break; } } return invalid; })() : makeMp4Fixture(recordedContainer !== 'mp4-no-audio');
        this.ondataavailable?.({ data: recorderMode === 'oversized' ? { size: 221 * 1024 * 1024 } : new Blob([bytes], { type: this.mimeType }) });
      }
      this.onstop?.();
      if (recorderMode === 'late-data') queueMicrotask(() => this.ondataavailable?.({ data: new Blob(['late-data'], { type: this.mimeType }) }));
      if (recorderMode === 'duplicate-stop') queueMicrotask(() => this.onstop?.());
    };
    if (recorderMode === 'delayed-stop') window.setTimeout(finish, 25);
    else finish();
  }
}
class FakeAudioContext {
  state = 'running'; currentTime = 0; destination = {};
  constructor() { if (recorderMode === 'audio-suspended' || recorderMode === 'audio-resume-pending') this.state = 'suspended'; }
  async decodeAudioData() { return { duration: 1 }; }
  createMediaStreamDestination() { return { stream: new FakeMediaStream([new FakeTrack('audio')]) }; }
  createBufferSource() { return { connect(node) { return node; }, start() {}, stop() { sourceStopCount += 1; } }; }
  createOscillator() { return { connect(node) { return node; }, start() {}, stop() { keepAliveStopCount += 1; }, disconnect() {} }; }
  createGain() { return { gain: { value: 1 }, connect(node) { return node; } }; }
  async close() { audioCloseCount += 1; }
  async resume() { if (recorderMode === 'audio-resume-pending') return await new Promise((resolve) => { resolveAudioResume = () => { this.state = 'running'; resolve(); }; }); if (recorderMode !== 'audio-suspended') this.state = 'running'; }
}
const context = new Proxy({}, {
  get(_target, property) {
    if (property === 'measureText') return () => ({ width: 10 });
    if (property === 'createLinearGradient' || property === 'createRadialGradient') return () => ({ addColorStop() {} });
    if (property === 'canvas') return { width: 1080, height: 1920 };
    return () => {};
  }, set() { return true; },
});
window.HTMLCanvasElement.prototype.getContext = () => context;
window.HTMLCanvasElement.prototype.captureStream = () => new FakeMediaStream([new FakeTrack('video')]);
const createdCanvases = [];
const originalCreateElement = window.document.createElement.bind(window.document);
window.document.createElement = ((tagName, options) => {
  const element = originalCreateElement(tagName, options);
  if (tagName.toLowerCase() === 'canvas') createdCanvases.push(element);
  if (tagName.toLowerCase() === 'video') {
    let currentTime = 0;
    Object.defineProperties(element, {
      readyState: { configurable: true, get: () => element.src ? 3 : 0 },
      duration: { configurable: true, get: () => 1 },
      videoWidth: { configurable: true, get: () => 720 },
      videoHeight: { configurable: true, get: () => 1280 },
      error: { configurable: true, get: () => recorderMode === 'browser-decoder-error' ? { code: 3, message: 'synthetic browser decoder failure' } : null },
      seeking: { configurable: true, get: () => false },
      currentTime: { configurable: true, get: () => currentTime, set: (value) => { currentTime = value; if (recorderMode !== 'browser-seek-timeout' || value < 0.4 || value > 0.6) queueMicrotask(() => element.dispatchEvent(new window.Event('seeked'))); } },
    });
    element.load = () => queueMicrotask(() => {
      if (recorderMode === 'browser-decoder-error') element.dispatchEvent(new window.Event('error'));
      else { element.dispatchEvent(new window.Event('loadedmetadata')); element.dispatchEvent(new window.Event('canplay')); }
    });
    element.play = async () => {};
    element.pause = () => {};
    element.requestVideoFrameCallback = (callback) => {
      const time = currentTime;
      if (recorderMode === 'browser-missing-last-frame' && time > 0.7) return 1;
      queueMicrotask(() => callback(0, { mediaTime: time, presentedFrames: 1 }));
      return 1;
    };
    element.cancelVideoFrameCallback = () => {};
  }
  return element;
});
window.AudioContext = FakeAudioContext;
Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: 'ZERO JSDOM integration test' });
Object.assign(globalThis, { window, document: window.document, HTMLVideoElement: window.HTMLVideoElement, MediaRecorder: FakeMediaRecorder, MediaStream: FakeMediaStream, AudioContext: FakeAudioContext });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator });
globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
URL.createObjectURL = () => { createdObjectUrls++; return 'blob:zero-test-' + createdObjectUrls; };
URL.revokeObjectURL = () => { revokedObjectUrls++; };
const { renderTimelineVideo } = await import('../lib/localVideoCompositor.ts');
const scene = { id: 'scene-1', index: 1, title: 'Testszene', location: 'Innen', timeOfDay: 'Nacht', durationSec: 1, cameraMovement: 'Statisch', characterIds: [], narrationText: 'Test', dialogueText: '', subtitleText: 'Test', soundCue: '', imagePrompt: '', videoPrompt: '', status: 'Entwurf' };
async function render(mode, withAudio = true, extraOptions = {}) {
  recorderMode = mode; tracks.length = 0;
  const beforeClose = audioCloseCount, beforeSourceStop = sourceStopCount;
  const promise = renderTimelineVideo({ scenes: [scene], aspectRatio: '9:16', burnSubtitles: false, ...(withAudio ? { audioUrl: 'data:audio/test' } : {}), ...extraOptions });
  return { promise, beforeClose, beforeSourceStop };
}
try {
  let run = await render('success'); const result = await run.promise;
  assert.ok(result.sizeBytes > 0); assert.ok(result.mimeType.startsWith('video/webm'));
  assert.ok(tracks.length >= 2 && tracks.every((track) => track.stopped));
  assert.equal(createdCanvases.at(-1)?.width, 0, 'canvas backing store must be released after recording');
  assert.equal(createdCanvases.at(-1)?.height, 0, 'canvas backing store must be released after recording');
  assert.equal(audioCloseCount, run.beforeClose + 1); assert.equal(sourceStopCount, run.beforeSourceStop + 1);
  assert.equal(result.videoDecodeVerified, true, 'the compositor returns only after browser-native frame decode succeeds');
  assert.equal(result.audioPlaybackVerified, false, 'a decoded video never implies audible AAC output');
  assert.equal(result.audioTrackMetadataVerified, false, 'WebM audio is not claimed as MP4 sample-table verified');
  const keepAliveContext = new FakeAudioContext();
  const silentKeepAlive = keepAliveContext.createOscillator();
  const beforeKeepAliveStop = keepAliveStopCount;
  run = await render('success', true, { audioContext: keepAliveContext, audioKeepAlive: silentKeepAlive });
  await run.promise;
  assert.equal(keepAliveStopCount, beforeKeepAliveStop + 1, 'gesture-authorized silent oscillator must stop after real audio sources are scheduled');
  run = await render('start-throws', false);
  await assert.rejects(run.promise, /fake-recorder-start-failure/);
  assert.ok(tracks.every((track) => track.stopped), 'MediaRecorder.start failure stops all stream tracks');
  assert.equal(createdCanvases.at(-1)?.width, 0, 'MediaRecorder.start failure releases canvas backing memory');
  run = await render('empty'); await assert.rejects(run.promise, /keine Videodaten/i);
  assert.ok(tracks.every((track) => track.stopped)); assert.equal(audioCloseCount, run.beforeClose + 1);
  run = await render('oversized'); await assert.rejects(run.promise, /220-MiB-Speicherlimit/);
  assert.ok(tracks.every((track) => track.stopped), 'oversized output must stop every stream track');
  run = await render('error'); await assert.rejects(run.promise, /fake-recorder-error/);
  assert.ok(tracks.every((track) => track.stopped)); assert.equal(audioCloseCount, run.beforeClose + 1);
  run = await render('early-stop'); await assert.rejects(run.promise, /vorzeitig gestoppt/);
  assert.ok(tracks.every((track) => track.stopped)); assert.equal(audioCloseCount, run.beforeClose + 1);
  run = await render('audio-suspended'); await assert.rejects(run.promise, /Audiospur nicht starten/);
  assert.ok(tracks.every((track) => track.stopped)); assert.equal(audioCloseCount, run.beforeClose + 1);
  const abortController = new AbortController();
  run = await render('success', true, { signal: abortController.signal, onProgress: (percent) => { if (percent > 10) abortController.abort(); } });
  await assert.rejects(run.promise, (error) => error.name === 'AbortError');
  assert.ok(tracks.every((track) => track.stopped), 'cancel must stop every stream track');
  assert.equal(audioCloseCount, run.beforeClose + 1, 'cancel must close AudioContext');
  assert.equal(createdCanvases.at(-1)?.width, 0, 'cancel must release canvas backing memory');

  // Abort while Safari's AudioContext.resume() is unresolved must not hang
  // before MediaRecorder setup; audio tracks and canvas are still released.
  const resumeAbort = new AbortController();
  run = await render('audio-resume-pending', true, { signal: resumeAbort.signal });
  for (let i = 0; i < 12 && !resolveAudioResume; i++) await Promise.resolve();
  assert.equal(typeof resolveAudioResume, 'function', 'AudioContext.resume is pending');
  resumeAbort.abort();
  await assert.rejects(run.promise, (error) => error.name === 'AbortError');
  resolveAudioResume?.(); // settle the fake browser promise after ZERO has detached from it
  assert.ok(tracks.every((track) => track.stopped));
  assert.equal(createdCanvases.at(-1)?.width, 0, 'abort during AudioContext activation releases canvas');

  // A background transition during pre-recorder AudioContext activation
  // is also observed; lifecycle monitoring starts before asynchronous setup.
  const earlyVisibilityDescriptor = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  run = await render('audio-resume-pending', true);
  for (let i = 0; i < 12 && !resolveAudioResume; i++) await Promise.resolve();
  assert.equal(typeof resolveAudioResume, 'function');
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  await assert.rejects(run.promise, /Hintergrund verschoben/);
  resolveAudioResume?.();
  assert.ok(tracks.every((track) => track.stopped));
  assert.equal(createdCanvases.at(-1)?.width, 0, 'backgrounding during audio setup releases canvas');
  if (earlyVisibilityDescriptor) Object.defineProperty(window.document, 'visibilityState', earlyVisibilityDescriptor);
  else delete window.document.visibilityState;

  // OPFS quota exhaustion after recorder start is terminal: stop once,
  // abort/remove the OPFS staging file, release media resources and never
  // create a decoder/share object URL.
  installOpfsTestMode('quota');
  const urlsBeforeQuotaFailure = createdObjectUrls;
  const stopsBeforeQuotaFailure = recorderStopCount;
  const closesBeforeQuotaFailure = audioCloseCount;
  const sourceStopsBeforeQuotaFailure = sourceStopCount;
  run = await render('success');
  await assert.rejects(run.promise, /Zwischenspeicher konnte einen Recorder-Abschnitt nicht sichern/);
  assert.equal(recorderStopCount, stopsBeforeQuotaFailure + 1, 'OPFS write failure stops MediaRecorder exactly once');
  assert.equal(audioCloseCount, closesBeforeQuotaFailure + 1, 'OPFS write failure closes AudioContext');
  assert.equal(sourceStopCount, sourceStopsBeforeQuotaFailure + 1, 'OPFS write failure stops scheduled audio sources');
  assert.equal(opfsWriterAbortCount, 1, 'OPFS writer is aborted after quota failure');
  assert.equal(opfsEntryRemoveCount, 1, 'quota failure removes the temporary OPFS entry once');
  assert.equal(opfsGetFileCount, 0, 'quota failure never snapshots or finalizes partial bytes');
  assert.equal(createdObjectUrls, urlsBeforeQuotaFailure, 'failed OPFS bytes never reach decoder or share URL creation');
  assert.ok(tracks.every((track) => track.stopped), 'quota failure releases every MediaStream track');
  assert.equal(createdCanvases.at(-1)?.width, 0, 'quota failure releases canvas backing memory');
  installOpfsTestMode('off');

  // A NotReadableError from the OPFS snapshot rejects finalization before
  // decoder/share handoff and still releases the recorder's resources.
  installOpfsTestMode('unreadable');
  const urlsBeforeSnapshotFailure = createdObjectUrls;
  const stopsBeforeSnapshotFailure = recorderStopCount;
  const closesBeforeSnapshotFailure = audioCloseCount;
  const sourceStopsBeforeSnapshotFailure = sourceStopCount;
  run = await render('success');
  await assert.rejects(run.promise, /simulated snapshot read failure/);
  assert.equal(recorderStopCount, stopsBeforeSnapshotFailure + 1);
  assert.equal(audioCloseCount, closesBeforeSnapshotFailure + 1, 'snapshot failure closes AudioContext');
  assert.equal(sourceStopCount, sourceStopsBeforeSnapshotFailure + 1, 'snapshot failure stops scheduled audio sources');
  assert.equal(opfsGetFileCount, 1);
  assert.equal(opfsWriterAbortCount, 1);
  assert.equal(opfsEntryRemoveCount, 1);
  assert.equal(createdObjectUrls, urlsBeforeSnapshotFailure, 'unreadable OPFS snapshot never reaches browser decoder');
  assert.ok(tracks.every((track) => track.stopped));
  assert.equal(createdCanvases.at(-1)?.width, 0);
  installOpfsTestMode('off');

  // A pending OPFS write plus Safari backgrounding must abort the writer,
  // reject the render, and never wait for the unresolved write to complete.
  installOpfsTestMode('pending-write');
  const urlsBeforeSuspendedWrite = createdObjectUrls;
  const closesBeforeSuspendedWrite = audioCloseCount;
  const sourceStopsBeforeSuspendedWrite = sourceStopCount;
  const stopsBeforeSuspendedWrite = recorderStopCount;
  run = await render('success');
  for (let i = 0; i < 20 && !resolvePendingOpfsWrite; i++) await Promise.resolve();
  assert.equal(typeof resolvePendingOpfsWrite, 'function', 'the OPFS write is intentionally pending');
  const suspendedVisibility = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  await assert.rejects(run.promise, /Hintergrund verschoben/);
  assert.equal(recorderStopCount, stopsBeforeSuspendedWrite + 1, 'backgrounding during OPFS write stops MediaRecorder exactly once');
  assert.equal(audioCloseCount, closesBeforeSuspendedWrite + 1, 'backgrounding during OPFS write closes AudioContext');
  assert.equal(sourceStopCount, sourceStopsBeforeSuspendedWrite + 1, 'backgrounding during OPFS write stops scheduled audio sources');
  assert.equal(opfsWriterAbortCount, 1, 'backgrounding aborts the pending OPFS writer');
  assert.equal(opfsEntryRemoveCount, 1, 'backgrounding removes the temporary entry best-effort');
  assert.equal(createdObjectUrls, urlsBeforeSuspendedWrite, 'suspended incomplete output never reaches decode/share');
  assert.ok(tracks.every((track) => track.stopped));
  assert.equal(createdCanvases.at(-1)?.width, 0);
  resolvePendingOpfsWrite();
  if (suspendedVisibility) Object.defineProperty(window.document, 'visibilityState', suspendedVisibility);
  else delete window.document.visibilityState;
  installOpfsTestMode('off');

  // MediaRecorder.onerror can race the asynchronous onstop finalizer after
  // the OPFS File snapshot exists but before its staging entry is removed.
  // The recorder error must win: no preview URL is created and cleanup is
  // shared with the in-flight finalize operation.
  installOpfsTestMode('pending-removal');
  const urlsBeforeRecorderErrorRace = createdObjectUrls;
  run = await render('success', false);
  for (let i = 0; i < 30 && (!opfsGetFileCount || !resolvePendingOpfsRemoval); i++) await Promise.resolve();
  assert.equal(opfsGetFileCount, 1, 'onstop finalizer obtained the OPFS snapshot');
  assert.equal(typeof resolvePendingOpfsRemoval, 'function', 'onstop finalizer is waiting for OPFS removal');
  latestRecorder.onerror?.({ error: new Error('simulated recorder error during snapshot cleanup') });
  // Resolve the shared removeEntry promise so both finalize and abort cleanup
  // can settle; the render must not claim cleanup before this point.
  resolvePendingOpfsRemoval();
  await assert.rejects(run.promise, /simulated recorder error during snapshot cleanup/);
  assert.equal(opfsWriterAbortCount, 1, 'recorder error and finalizer share one writer abort');
  assert.equal(opfsEntryRemoveCount, 1, 'recorder error and finalizer share one staging-entry removal');
  assert.equal(createdObjectUrls, urlsBeforeRecorderErrorRace, 'recorder error during finalize never creates a decoder/share URL');
  resolvePendingOpfsRemoval();
  await Promise.resolve();
  installOpfsTestMode('off');

  // Abort while detectRecordedContainer is waiting for its 16-byte header
  // read. The pending Blob read may finish later, but it must not allocate a
  // decoder/share ObjectURL or revive the completed render.
  const originalBlobSlice = Blob.prototype.slice;
  let resolvePendingContainerRead = null;
  Blob.prototype.slice = function(start, end, contentType) {
    const part = originalBlobSlice.call(this, start, end, contentType);
    if (recorderMode === 'container-header-pending' && this.size === 6 && start === 0) {
      return { arrayBuffer: () => new Promise((resolve) => {
        resolvePendingContainerRead = () => { void part.arrayBuffer().then(resolve); };
      }) };
    }
    return part;
  };
  const containerAbort = new AbortController();
  const urlsBeforeContainerAbort = createdObjectUrls;
  run = await render('container-header-pending', false, { signal: containerAbort.signal });
  for (let i = 0; i < 30 && !resolvePendingContainerRead; i++) await Promise.resolve();
  assert.equal(typeof resolvePendingContainerRead, 'function', 'container signature read is deferred');
  containerAbort.abort();
  await assert.rejects(run.promise, (error) => error.name === 'AbortError');
  assert.equal(createdObjectUrls, urlsBeforeContainerAbort, 'aborted container signature read never creates a decoder URL');
  resolvePendingContainerRead();
  Blob.prototype.slice = originalBlobSlice;
  recorderMode = 'success';

  // Abort during an unresolved image load must actively cancel the image
  // request and settle the export without waiting for a future load event.
  const originalImage = globalThis.Image;
  const pendingImages = [];
  globalThis.Image = class PendingImage {
    width = 100; height = 100; crossOrigin = ''; onload = null; onerror = null; _src = '';
    constructor() { pendingImages.push(this); }
    set src(value) { this._src = value; }
    get src() { return this._src; }
  };
  const loadAbort = new AbortController();
  run = await render('success', false, { scenes: [{ ...scene, imageUrl: 'https://example.test/pending.jpg' }], signal: loadAbort.signal });
  for (let i = 0; i < 12 && pendingImages.length === 0; i++) await Promise.resolve();
  assert.equal(pendingImages.length, 1, 'image loading is pending before cancellation');
  loadAbort.abort();
  await assert.rejects(run.promise, (error) => error.name === 'AbortError');
  assert.equal(pendingImages[0].src, '', 'abort clears the pending image source');
  assert.ok(tracks.every((track) => track.stopped));
  assert.equal(createdCanvases.at(-1)?.width, 0);
  globalThis.Image = originalImage;

  // A Safari background transition aborts the export, and simultaneous
  // external abort/background events must still call MediaRecorder.stop once.
  const visibilityDescriptor = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  const visibilityAbort = new AbortController();
  const beforeStopCount = recorderStopCount;
  run = await render('success', false, { signal: visibilityAbort.signal });
  for (let i = 0; i < 12 && (!latestRecorder || latestRecorder.state !== 'recording'); i++) await Promise.resolve();
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  visibilityAbort.abort();
  await assert.rejects(run.promise, /Hintergrund verschoben|AbortError/);
  assert.equal(recorderStopCount, beforeStopCount + 1, 'racing lifecycle aborts stop the recorder exactly once');
  assert.ok(tracks.every((track) => track.stopped));
  assert.equal(createdCanvases.at(-1)?.width, 0);
  if (visibilityDescriptor) Object.defineProperty(window.document, 'visibilityState', visibilityDescriptor);
  else delete window.document.visibilityState;

  // pagehide is handled independently from visibilitychange and also
  // prevents a navigation from leaving an active recorder behind.
  run = await render('success', false);
  for (let i = 0; i < 12 && (!latestRecorder || latestRecorder.state !== 'recording'); i++) await Promise.resolve();
  window.dispatchEvent(new window.Event('pagehide'));
  await assert.rejects(run.promise, /ZERO-Seite verlassen/);
  assert.ok(tracks.every((track) => track.stopped));
  assert.equal(createdCanvases.at(-1)?.width, 0);

  // stop may be delivered asynchronously by Safari; the final dataavailable
  // event must be flushed before the OPFS/memory sink is finalized.
  run = await render('delayed-stop', false);
  const delayed = await run.promise;
  assert.ok(delayed.sizeBytes > 0);
  assert.ok(tracks.every((track) => track.stopped));

  // MediaRecorder's final dataavailable must precede stop. Any non-standard
  // late data or duplicate stop event is ignored, never appended after finalize.
  run = await render('late-data', false);
  const lateDataResult = await run.promise;
  assert.equal(lateDataResult.sizeBytes, 6, 'dataavailable after stop is ignored');
  assert.ok(tracks.every((track) => track.stopped));
  run = await render('duplicate-stop', false);
  const duplicateStopResult = await run.promise;
  assert.equal(duplicateStopResult.sizeBytes, 6, 'duplicate stop event does not finalize twice');
  assert.ok(tracks.every((track) => track.stopped));

  // If Safari changes recorder state but never dispatches stop, the 60s
  // watchdog rejects the export and still releases all media resources.
  run = await render('stop-no-event', false);
  for (let i = 0; i < 200 && !longTimers.some((timer) => timer.delay === 60_000 && !timer.cleared); i++) await Promise.resolve();
  fireLongTimer(60_000);
  await assert.rejects(run.promise, /kein stop-Event/);
  assert.ok(tracks.every((track) => track.stopped));
  assert.equal(createdCanvases.at(-1)?.width, 0);

  const originalUserAgent = window.navigator.userAgent;
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });
  supportsMp4 = true;
  run = await render('success');
  const iphoneMp4 = await run.promise;
  assert.equal(iphoneMp4.mimeType, 'video/mp4', 'iPhone export must be based on actual MP4 container signature');
  assert.equal(iphoneMp4.hasAudioTrack, true);
  assert.equal(iphoneMp4.audioTrackMetadataVerified, true, 'MP4 audio must be confirmed from sample tables and mdat payload');
  assert.equal(iphoneMp4.audioPlaybackVerified, false, 'MP4 AAC samples are not proof of audible audio playback');
  recordedContainer = 'mp4';
  const urlsBeforeMp4DecoderFailure = createdObjectUrls, revokedBeforeMp4DecoderFailure = revokedObjectUrls;
  run = await render('browser-decoder-error', false);
  await assert.rejects(run.promise, /konnte das MP4 nicht decodieren/);
  assert.equal(createdObjectUrls, urlsBeforeMp4DecoderFailure + 1);
  assert.equal(revokedObjectUrls, revokedBeforeMp4DecoderFailure + 1, 'a structurally valid but undecodable MP4 never reaches preview/share');
  recordedContainer = 'mp4-no-audio';
  run = await render('success');
  await assert.rejects(run.promise, /keine Audio-Samples/);
  assert.ok(tracks.every((track) => track.stopped));
  recordedContainer = 'mp4';
  const urlsBeforeInvalidByteMap = createdObjectUrls;
  run = await render('bad-mp4-offset', false);
  await assert.rejects(run.promise, /mdat-Nutzdatenbox/);
  assert.equal(createdObjectUrls, urlsBeforeInvalidByteMap, 'an MP4 with sample offsets outside mdat is rejected before a shareable object URL is created');
  assert.ok(tracks.every((track) => track.stopped));
  const urlsBeforeDecoderFailure = createdObjectUrls, revokedBeforeDecoderFailure = revokedObjectUrls;
  run = await render('browser-decoder-error', false);
  await assert.rejects(run.promise, /konnte das MP4 nicht decodieren/);
  assert.equal(createdObjectUrls, urlsBeforeDecoderFailure + 1, 'a private decode URL is created for the media element');
  assert.equal(revokedObjectUrls, revokedBeforeDecoderFailure + 1, 'a failed decode URL is revoked and never returned for sharing');
  const urlsBeforeInvalidCodec = createdObjectUrls;
  run = await render('bad-mp4-codec', false);
  await assert.rejects(run.promise, /SPS-NAL passt nicht/);
  assert.equal(createdObjectUrls, urlsBeforeInvalidCodec, 'MP4 with inconsistent AVC decoder configuration is rejected before a shareable URL is created');
  supportsMp4 = false;
  run = await render('success');
  await assert.rejects(run.promise, /Safari hat keinen MP4-Container|keinen MP4-Export/);

  // Some browser builds leave MediaRecorder.mimeType empty when the default
  // recorder is selected. Verify that the final bytes, not a guessed WebM
  // fallback, decide whether the iPhone MP4 export is accepted.
  forceEmptyMime = true;
  recordedContainer = 'mp4';
  run = await render('success');
  const defaultRecorderMp4 = await run.promise;
  assert.equal(defaultRecorderMp4.mimeType, 'video/mp4');
  assert.equal(defaultRecorderMp4.videoDecodeVerified, true);
  assert.equal(defaultRecorderMp4.audioPlaybackVerified, false);
  assert.equal(defaultRecorderMp4.audioTrackMetadataVerified, true);
  assert.equal(defaultRecorderMp4.blob?.type, '');
  forceEmptyMime = false;
  recordedContainer = 'webm';
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: originalUserAgent });
  console.log('renderTimelineVideo JSDOM/FakeMediaRecorder integration: MP4/WebM, abort during image load, Safari background, idempotent stop, delayed/missing stop event and cleanup checks passed');
} finally { window.setTimeout = originalSetTimeout; dom.window.close(); }
