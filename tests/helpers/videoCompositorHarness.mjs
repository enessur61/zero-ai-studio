import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createOpfsProbeHandle, isOpfsProbeFile } from './opfsSnapshotProbe.mjs';

export async function createVideoCompositorHarness({ suppliedWindow = null, fetchImpl = null } = {}) {
const dom = suppliedWindow ? null : new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const window = suppliedWindow ?? dom.window;
const originalSetTimeout = window.setTimeout.bind(window);
const originalDateNow = Date.now;
let virtualNow = 0;
let frameClockMs = 0;
const originalPerformanceNow = Object.getOwnPropertyDescriptor(window.performance, 'now');
Object.defineProperty(window.performance, 'now', { configurable: true, value: () => frameClockMs });
Date.now = () => virtualNow;
const longTimers = [];
const heldFrameTimers = [];
let holdFrameWait = false;
let timerSequence = 0;
let failLongTimerSchedulesRemaining = 0;
let nextLongTimerReentryEvent = null;
let longTimerScheduleAttempts = 0;
const listenerAdds = new Map();
const activeListeners = new Map();
window.setTimeout = (callback, delay = 0, ...args) => {
  const id = ++timerSequence;
  if (delay > 1000) {
    longTimerScheduleAttempts += 1;
    if (nextLongTimerReentryEvent) { const eventType = nextLongTimerReentryEvent; nextLongTimerReentryEvent = null; window.dispatchEvent(new window.Event(eventType)); }
    if (failLongTimerSchedulesRemaining > 0) { failLongTimerSchedulesRemaining -= 1; throw new Error('synthetic timer scheduling failure'); }
  }
  if (delay > 1000) { const timer = { id, callback: null, delay, cleared: false, fired: false }; timer.callback = () => { timer.fired = true; callback(...args); }; longTimers.push(timer); return id; }
  if (holdFrameWait && delay > 0 && delay < 1000) { heldFrameTimers.push({ id, callback: () => { frameClockMs += delay; callback(...args); }, delay, cleared: false }); return id; }
  queueMicrotask(() => { frameClockMs += Math.max(0, delay); callback(...args); }); return id;
};
const originalClearTimeout = window.clearTimeout.bind(window);
const originalDocumentRemoveDescriptor = Object.getOwnPropertyDescriptor(window.document, 'removeEventListener');
const originalWindowRemoveDescriptor = Object.getOwnPropertyDescriptor(window, 'removeEventListener');
const originalDocumentRemove = window.document.removeEventListener.bind(window.document);
const originalWindowRemove = window.removeEventListener.bind(window);
const originalDocumentAddDescriptor = Object.getOwnPropertyDescriptor(window.document, 'addEventListener');
const originalWindowAddDescriptor = Object.getOwnPropertyDescriptor(window, 'addEventListener');
const originalDocumentAdd = window.document.addEventListener.bind(window.document);
const originalWindowAdd = window.addEventListener.bind(window);
function trackAdd(target, type, listener) {
  const key = `${target}:${type}`;
  const listeners = activeListeners.get(key) ?? new Set();
  listeners.add(listener);
  activeListeners.set(key, listeners);
}
const addFailurePlans = new Map();
const addReentryPlans = new Map();
function failNextAddEventListener(target, type, phase = 'before', count = 1) {
  addFailurePlans.set(`${target}:${type}`, { phase, count });
}
function reenterOnNextAddEventListener(target, type, events, phase = 'before') {
  addReentryPlans.set(`${target}:${type}`, { phase, events: [...events] });
}
function runAddReentry(target, type, phase) {
  const key = `${target}:${type}`;
  const plan = addReentryPlans.get(key);
  if (!plan || plan.phase !== phase) return;
  addReentryPlans.delete(key);
  for (const event of plan.events) {
    if (event.startsWith('fire:')) fireLongTimer(Number(event.slice(5)));
    else if (event === 'visibilitychange') window.document.dispatchEvent(new window.Event(event));
    else window.dispatchEvent(new window.Event(event));
  }
}
function checkAddFailure(target, type, phase) {
  const key = `${target}:${type}`;
  const plan = addFailurePlans.get(key);
  if (!plan || plan.phase !== phase || plan.count <= 0) return;
  plan.count -= 1;
  if (plan.count === 0) addFailurePlans.delete(key);
  throw new Error(`synthetic addEventListener ${phase} failure`);
}
function trackAddAttempt(target, type) {
  const key = `${target}:${type}`;
  listenerAdds.set(key, (listenerAdds.get(key) ?? 0) + 1);
  runAddReentry(target, type, 'before');
  checkAddFailure(target, type, 'before');
}
function trackAddComplete(target, type, listener) {
  trackAdd(target, type, listener);
  runAddReentry(target, type, 'after');
  checkAddFailure(target, type, 'after');
}
window.document.addEventListener = (type, listener, options) => {
  trackAddAttempt('document', type);
  const result = originalDocumentAdd(type, listener, options);
  trackAddComplete('document', type, listener);
  return result;
};
window.addEventListener = (type, listener, options) => {
  trackAddAttempt('window', type);
  const result = originalWindowAdd(type, listener, options);
  trackAddComplete('window', type, listener);
  return result;
};
let failClearTimeoutRemaining = 0;
let clearTimeoutAttempts = 0;
const removeFailureCounts = new Map();
const removeReentryEvents = new Map();
const removeAttempts = new Map();
window.clearTimeout = (id) => {
  clearTimeoutAttempts += 1;
  if (failClearTimeoutRemaining > 0) { failClearTimeoutRemaining -= 1; throw new Error('synthetic clearTimeout failure'); }
  const timer = [...longTimers, ...heldFrameTimers].find((item) => item.id === id);
  if (timer) timer.cleared = true;
};
function failNextClearTimeout(count = 1) { failClearTimeoutRemaining += Math.max(0, Math.floor(count)); }
function getClearTimeoutAttempts() { return clearTimeoutAttempts; }
function failNextRemoveEventListener(target, type, count = 1) { removeFailureCounts.set(`${target}:${type}`, count); }
function reenterOnNextRemoveEventListener(target, type, events) {
  removeReentryEvents.set(`${target}:${type}`, [...events]);
}
function trackRemove(target, type, listener) {
  const key = `${target}:${type}`;
  removeAttempts.set(key, (removeAttempts.get(key) ?? 0) + 1);
  const reentry = removeReentryEvents.get(key);
  if (reentry) {
    removeReentryEvents.delete(key);
    for (const event of reentry) {
      if (event === 'visibilitychange') window.document.dispatchEvent(new window.Event(event));
      else window.dispatchEvent(new window.Event(event));
    }
  }
  const remaining = removeFailureCounts.get(key) ?? 0;
  if (remaining > 0) { removeFailureCounts.set(key, remaining - 1); throw new Error('synthetic removeEventListener failure'); }
  activeListeners.get(key)?.delete(listener);
}
window.document.removeEventListener = (type, listener, options) => {
  trackRemove('document', type, listener);
  return originalDocumentRemove(type, listener, options);
};
window.removeEventListener = (type, listener, options) => {
  trackRemove('window', type, listener);
  return originalWindowRemove(type, listener, options);
};
function getRemoveAttempts(target, type) { return removeAttempts.get(`${target}:${type}`) ?? 0; }
function fireLongTimer(delay, elapsedMs = delay) { const timer = longTimers.find((item) => item.delay === delay && !item.cleared && !item.fired); assert.ok(timer, `expected active ${delay}ms timer`); assert.ok(Number.isFinite(elapsedMs) && elapsedMs >= 0, 'elapsed timer time must be finite and non-negative'); timer.cleared = true; advanceTime(elapsedMs); timer.callback(); }
function advanceTime(ms) { assert.ok(Number.isFinite(ms) && ms >= 0); virtualNow += ms; }
function failNextLongTimer() { failLongTimerSchedulesRemaining += 1; }
function reenterOnNextLongTimer(eventType) { nextLongTimerReentryEvent = eventType; }
function failNextLongTimers(count) { failLongTimerSchedulesRemaining += Math.max(0, Math.floor(count)); }
function getLongTimerScheduleAttempts() { return longTimerScheduleAttempts; }
function getListenerAddAttempts(target, type) { return listenerAdds.get(`${target}:${type}`) ?? 0; }
function getActiveListenerCount(target, type) { return activeListeners.get(`${target}:${type}`)?.size ?? 0; }
function getActiveLongTimer(delay) { return [...longTimers].reverse().find((item) => item.delay === delay && !item.cleared && !item.fired) ?? null; }
function concatBytes(...parts) { const out = new Uint8Array(parts.reduce((n,p)=>n+p.length,0)); let o=0; for(const p of parts){out.set(p,o);o+=p.length;} return out; }
function mp4U32(n) { const a=new Uint8Array(4);new DataView(a.buffer).setUint32(0,n);return a; }
function mp4Box(type,payload) { const a=new Uint8Array(8+payload.length);new DataView(a.buffer).setUint32(0,a.length);a.set([...type].map(c=>c.charCodeAt(0)),4);a.set(payload,8);return a; }
function mp4Full(type,payload) { return mp4Box(type,concatBytes(new Uint8Array(4),payload)); }
function mp4Track(kind,id,offset,durationTicks) {
 const tkhd=mp4Full('tkhd',concatBytes(mp4U32(0),mp4U32(0),mp4U32(id),mp4U32(0),mp4U32(durationTicks)));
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
 const mdhd=mp4Full('mdhd',concatBytes(mp4U32(0),mp4U32(0),mp4U32(1000),mp4U32(durationTicks)));
 const stsz=mp4Full('stsz',concatBytes(mp4U32(0),mp4U32(1),mp4U32(4)));
 const stts=mp4Full('stts',concatBytes(mp4U32(1),mp4U32(1),mp4U32(durationTicks)));
 const stco=mp4Full('stco',concatBytes(mp4U32(1),mp4U32(offset)));
 const stsc=mp4Full('stsc',concatBytes(mp4U32(1),mp4U32(1),mp4U32(1),mp4U32(1)));
 return mp4Box('trak',concatBytes(tkhd,mp4Box('mdia',concatBytes(mdhd,hdlr,mp4Box('minf',mp4Box('stbl',concatBytes(stsd,stsz,stts,stco,stsc)))))));
}
function makeMp4Fixture(audio = true) {
 const durationTicks = Math.round(fixtureDurationSec * 1000);
 const audioDurationTicks = durationTicks + (recordedContainer === 'mp4-audio-tail' ? 200 : 0);
 const movieDurationTicks = audio ? Math.max(durationTicks, audioDurationTicks) : durationTicks;
 const ftyp=mp4Box('ftyp',new Uint8Array(16));
 const movieHeader=mp4Full('mvhd',concatBytes(mp4U32(0),mp4U32(0),mp4U32(1000),mp4U32(movieDurationTicks)));
 const placeholder=mp4Box('moov',concatBytes(movieHeader,mp4Track('vide',1,0,durationTicks),...(audio?[mp4Track('soun',2,0,audioDurationTicks)]:[])));
 const start=ftyp.length+placeholder.length+8;
 const moov=mp4Box('moov',concatBytes(movieHeader,mp4Track('vide',1,start,durationTicks),...(audio?[mp4Track('soun',2,start+4,audioDurationTicks)]:[])));
 return concatBytes(ftyp,moov,mp4Box('mdat',new Uint8Array(8)));
}
let resolveAudioResume = null;
let resolvePendingOpfsRemoval = null;
let opfsTestMode = 'off', opfsWriterAbortCount = 0, opfsEntryRemoveCount = 0, opfsGetFileCount = 0, resolvePendingOpfsWrite = null;
const originalStorageDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'storage');
function installOpfsTestMode(mode) {
  opfsTestMode = mode; opfsWriterAbortCount = 0; opfsEntryRemoveCount = 0; opfsGetFileCount = 0; resolvePendingOpfsWrite = null; resolvePendingOpfsRemoval = null;
  if (mode === 'off') { delete window.navigator.storage; return; }
  Object.defineProperty(window.navigator, 'storage', { configurable: true, value: { async getDirectory() {
    return { async getFileHandle(name) {
      if (isOpfsProbeFile(name)) return createOpfsProbeHandle();
      return { async createWritable() { return {
        async write() {
          if (opfsTestMode === 'quota') throw Object.assign(new Error('simulated OPFS quota'), { name: 'QuotaExceededError' });
          if (opfsTestMode === 'pending-write') await new Promise((resolve) => { resolvePendingOpfsWrite = resolve; });
        },
        async close() {},
        async abort() { opfsWriterAbortCount++; },
      }; },
      async getFile() { opfsGetFileCount++; if (opfsTestMode === 'unreadable') throw Object.assign(new Error('simulated snapshot read failure'), { name: 'NotReadableError' }); return new File(['unused'], 'opfs-test.mp4'); } };
    }, async removeEntry(name) {
      if (isOpfsProbeFile(name)) return;
      opfsEntryRemoveCount++;
      if (opfsTestMode === 'pending-removal') await new Promise((resolve) => { resolvePendingOpfsRemoval = resolve; });
    } };
  } } });
}
let fixtureDurationSec = 2;
let recorderStartFrameMs = 0;
let recorderStopFrameMs = 0;
const audioSourceStarts = [];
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
    recorderStartFrameMs = frameClockMs;
    if (recorderMode === 'unsupported-mp4-codec') { this.mimeType = 'video/mp4;codecs=vp9,opus'; queueMicrotask(() => this.onstart?.()); }
    if (recorderMode === 'early-stop') window.setTimeout(() => this.stop(), 0);
    if (recorderMode === 'error') window.setTimeout(() => { this.state = 'inactive'; this.onerror?.({ error: new Error('fake-recorder-error') }); this.onstop?.(); }, 0);
  }
  stop() {
    if (this.state !== 'recording') return;
    recorderStopCount += 1;
    recorderStopFrameMs = frameClockMs;
    this.state = 'inactive';
    if (recorderMode === 'stop-no-event') return;
    const finish = () => {
      if (recorderMode !== 'empty' && recorderMode !== 'error') {
        const bytes = recordedContainer === 'webm'
          ? new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42])
          : recorderMode === 'bad-mp4-offset' ? (() => { const invalid = makeMp4Fixture(false); for (let i = 0; i < invalid.length - 4; i++) { if (String.fromCharCode(...invalid.slice(i, i + 4)) === 'stco') { new DataView(invalid.buffer, invalid.byteOffset, invalid.byteLength).setUint32(i + 12, 0xffffffff); break; } } return invalid; })() : recorderMode === 'bad-mp4-codec' ? (() => { const invalid = makeMp4Fixture(false); for (let i = 0; i < invalid.length - 4; i++) { if (String.fromCharCode(...invalid.slice(i, i + 4)) === 'avcC') { invalid[i + 5] = 0x64; break; } } return invalid; })() : makeMp4Fixture(recordedContainer === 'mp4-unexpected-audio' || (recordedContainer !== 'mp4-no-audio' && this.stream.getAudioTracks().length > 0));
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
const mediaDestinations = new WeakSet();
let carrierStartCount = 0, carrierStopCount = 0;
class FakeAudioContext {
  audioState = 'running'; destination = {};
  get state() {
    if (recorderMode === 'audio-interrupted-during-recording' && latestRecorder?.state === 'recording' &&
        frameClockMs - recorderStartFrameMs >= 125) return 'interrupted';
    return this.audioState;
  }
  set state(value) { this.audioState = value; }
  get currentTime() {
    if (recorderMode === 'audio-clock-frozen') return 0;
    const elapsed = Math.max(0, frameClockMs - recorderStartFrameMs) / 1000;
    return elapsed * (recorderMode === 'audio-clock-slow' ? 0.98 : 1);
  }
  constructor() { if (recorderMode === 'audio-suspended' || recorderMode === 'audio-resume-pending') this.state = 'suspended'; }
  async decodeAudioData() {
    const sampleRate = 8000;
    const pcm = Float32Array.from({ length: sampleRate }, (_, index) => Math.sin(index / 8) * 0.1);
    return { duration: 1, sampleRate, length: pcm.length, numberOfChannels: 1, getChannelData: () => pcm };
  }
  createBuffer(numberOfChannels, length, sampleRate) {
    const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    return { numberOfChannels, length, sampleRate, duration: length / sampleRate, getChannelData: (index) => channels[index] };
  }
  createMediaStreamDestination() { const dest = { stream: new FakeMediaStream([new FakeTrack('audio')]) }; mediaDestinations.add(dest); return dest; }
  createBufferSource() { return { playbackRate: { value: 1 }, connect(node) { return node; }, start(when, offset, duration) { audioSourceStarts.push({ when, offset, duration }); }, stop() { sourceStopCount += 1; } }; }
  createOscillator() { let connectedGain; const isCarrier = () => mediaDestinations.has(connectedGain?.destination); return { connect(node) { connectedGain = node; return node; }, start() { if (isCarrier()) carrierStartCount += 1; }, stop() { if (isCarrier()) carrierStopCount += 1; else keepAliveStopCount += 1; }, disconnect() {} }; }
  createGain() {
    return {
      gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} },
      destination: undefined,
      connect(node) { this.destination = node; return node; },
      disconnect() {},
    };
  }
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
const capturedCanvases = [];
let capturedWidth = 0, capturedHeight = 0;
window.HTMLCanvasElement.prototype.captureStream = function () {
  capturedWidth = this.width;
  capturedHeight = this.height;
  capturedCanvases.push(this);
  return new FakeMediaStream([new FakeTrack('video')]);
};
const createdCanvases = [];
const originalCreateElement = window.document.createElement.bind(window.document);
window.document.createElement = ((tagName, options) => {
  const element = originalCreateElement(tagName, options);
  if (tagName.toLowerCase() === 'canvas') createdCanvases.push(element);
  if (tagName.toLowerCase() === 'video') {
    let currentTime = 0;
    let seekPastVideoEnd = false;
    Object.defineProperties(element, {
      readyState: { configurable: true, get: () => element.src ? 3 : 0 },
      duration: { configurable: true, get: () => fixtureDurationSec + (recordedContainer === 'mp4-audio-tail' ? 0.2 : 0) },
      videoWidth: { configurable: true, get: () => recorderMode === 'wrong-dimensions' ? capturedHeight : capturedWidth },
      videoHeight: { configurable: true, get: () => capturedHeight },
      error: { configurable: true, get: () => seekPastVideoEnd ? { code: 3, message: 'fixture seek reached the audio-only tail' }
        : recorderMode === 'browser-decoder-error' ? { code: 3, message: 'synthetic browser decoder failure' } : null },
      seeking: { configurable: true, get: () => false },
      currentTime: { configurable: true, get: () => currentTime, set: (value) => {
        currentTime = value;
        seekPastVideoEnd = recordedContainer === 'mp4-audio-tail' && value >= fixtureDurationSec;
        if (recorderMode !== 'browser-seek-timeout' || value < 0.4 || value > 0.6) queueMicrotask(() => element.dispatchEvent(new window.Event('seeked')));
      } },
    });
    element.load = () => queueMicrotask(() => {
      if (recorderMode === 'browser-decoder-error') element.dispatchEvent(new window.Event('error'));
      else { element.dispatchEvent(new window.Event('loadedmetadata')); element.dispatchEvent(new window.Event('loadeddata')); element.dispatchEvent(new window.Event('canplay')); }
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
const defaultFetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
globalThis.fetch = fetchImpl ?? defaultFetch;
window.fetch = globalThis.fetch;
URL.createObjectURL = () => { createdObjectUrls++; return 'blob:zero-test-' + createdObjectUrls; };
URL.revokeObjectURL = () => { revokedObjectUrls++; };
const { renderTimelineVideo } = await import('../../lib/localVideoCompositor.ts');
const { normalizeSceneDurationsForRender } = await import('../../server/filmLimits.ts');
const { createVideoFramePlan, VIDEO_EXPORT_FPS } = await import('../../lib/videoFramePlan.ts');
function renderFixture(options) {
  const scenes = normalizeSceneDurationsForRender(options.scenes, options.requireFullSceneClips || options.preserveSceneTiming);
  fixtureDurationSec = createVideoFramePlan(scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS).reduce((sum, item) => sum + item.frameCount, 0) / VIDEO_EXPORT_FPS;
  audioSourceStarts.length = 0;
  recorderStartFrameMs = frameClockMs;
  recorderStopFrameMs = frameClockMs;
  return renderTimelineVideo(options);
}
const scene = { id: 'scene-1', index: 1, title: 'Testszene', location: 'Innen', timeOfDay: 'Nacht', durationSec: 1, cameraMovement: 'Statisch', characterIds: [], narrationText: 'Test', dialogueText: '', subtitleText: 'Test', soundCue: '', imagePrompt: '', videoPrompt: '', status: 'Entwurf' };
async function render(mode, withAudio = true, extraOptions = {}) {
  recorderMode = mode; tracks.length = 0;
  const beforeClose = audioCloseCount, beforeSourceStop = sourceStopCount;
  const promise = renderFixture({ scenes: [scene], aspectRatio: '9:16', burnSubtitles: false, ...(withAudio ? { audioUrl: 'data:audio/test' } : {}), ...extraOptions });
  return { promise, beforeClose, beforeSourceStop };
}

  const harness = {
    window,
    dom,
    scene,
    renderActual: (options, mode = 'success') => { recorderMode = mode; tracks.length = 0; return renderFixture(options); },
    render: async (mode = 'success', withAudio = true, extraOptions = {}) => {
      recorderMode = mode;
      tracks.length = 0;
      const beforeClose = audioCloseCount;
      const beforeSourceStop = sourceStopCount;
      const promise = renderFixture({
        scenes: [scene],
        aspectRatio: '9:16',
        burnSubtitles: false,
        ...(withAudio ? { audioUrl: 'data:audio/test' } : {}),
        ...extraOptions,
      });
      return { promise, beforeClose, beforeSourceStop };
    },
    fireLongTimer,
    advanceTime,
    failNextLongTimer,
    reenterOnNextLongTimer,
    failNextLongTimers,
    getLongTimerScheduleAttempts,
    getListenerAddAttempts,
    getActiveListenerCount,
    failNextAddEventListener,
    reenterOnNextAddEventListener,
    failNextClearTimeout,
    getClearTimeoutAttempts,
    failNextRemoveEventListener,
    reenterOnNextRemoveEventListener,
    getRemoveAttempts,
    getActiveLongTimer,
    installOpfsTestMode,
    get recorderMode() { return recorderMode; },
    set recorderMode(value) { recorderMode = value; },
    get resolveAudioResume() { return resolveAudioResume; },
    get tracks() { return tracks; },
    get latestRecorder() { return latestRecorder; },
    get createdCanvases() { return createdCanvases; },
    get capturedCanvases() { return capturedCanvases; },
    get createdObjectUrls() { return createdObjectUrls; },
    get revokedObjectUrls() { return revokedObjectUrls; },
    get recorderStopCount() { return recorderStopCount; },
    get audioCloseCount() { return audioCloseCount; },
    get sourceStopCount() { return sourceStopCount; },
    get keepAliveStopCount() { return keepAliveStopCount; },
    get carrierStartCount() { return carrierStartCount; },
    get carrierStopCount() { return carrierStopCount; },
    get opfsWriterAbortCount() { return opfsWriterAbortCount; },
    get opfsEntryRemoveCount() { return opfsEntryRemoveCount; },
    get opfsGetFileCount() { return opfsGetFileCount; },
    get resolvePendingOpfsWrite() { return resolvePendingOpfsWrite; },
    get resolvePendingOpfsRemoval() { return resolvePendingOpfsRemoval; },
    get longTimers() { return longTimers; },
    get heldFrameTimers() { return heldFrameTimers; },
    get recordedFrameClockMs() { return recorderStopFrameMs - recorderStartFrameMs; },
    get audioSourceStarts() { return [...audioSourceStarts]; },
    set holdFrameWait(value) { holdFrameWait = value; },
    get originalStorageDescriptor() { return originalStorageDescriptor; },
    set supportsMp4(value) { supportsMp4 = value; },
    set forceEmptyMime(value) { forceEmptyMime = value; },
    set recordedContainer(value) { recordedContainer = value; },
    close() {
      window.setTimeout = originalSetTimeout;
      window.clearTimeout = originalClearTimeout;
      if (originalDocumentAddDescriptor) Object.defineProperty(window.document, 'addEventListener', originalDocumentAddDescriptor);
      else delete window.document.addEventListener;
      if (originalWindowAddDescriptor) Object.defineProperty(window, 'addEventListener', originalWindowAddDescriptor);
      else delete window.addEventListener;
      if (originalDocumentRemoveDescriptor) Object.defineProperty(window.document, 'removeEventListener', originalDocumentRemoveDescriptor);
      else delete window.document.removeEventListener;
      if (originalWindowRemoveDescriptor) Object.defineProperty(window, 'removeEventListener', originalWindowRemoveDescriptor);
      else delete window.removeEventListener;
      Date.now = originalDateNow;
      if (originalPerformanceNow) Object.defineProperty(window.performance, 'now', originalPerformanceNow);
      else delete window.performance.now;
      if (originalStorageDescriptor) Object.defineProperty(window.navigator, 'storage', originalStorageDescriptor);
      else delete window.navigator.storage;
      if (dom) dom.window.close();
    },
  };
  return harness;
}
