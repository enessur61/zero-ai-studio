import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
const originalSetTimeout = window.setTimeout.bind(window);
window.setTimeout = (callback, delay = 0, ...args) => { if (delay > 1000) return 0; queueMicrotask(() => callback(...args)); return 1; };
window.clearTimeout = () => {};
function concatBytes(...parts) {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.length; }
  return output;
}
function mp4Box(type, payload) {
  const output = new Uint8Array(8 + payload.length);
  new DataView(output.buffer).setUint32(0, output.length);
  output.set([...type].map((char) => char.charCodeAt(0)), 4);
  output.set(payload, 8);
  return output;
}
function mp4Track(kind) {
  const payload = new Uint8Array(24);
  payload.set([...kind].map((char) => char.charCodeAt(0)), 8);
  return mp4Box('trak', mp4Box('mdia', mp4Box('hdlr', payload)));
}
function makeMp4Fixture(audio = true) {
  const moov = mp4Box('moov', audio ? concatBytes(mp4Track('vide'), mp4Track('soun')) : mp4Track('vide'));
  return concatBytes(mp4Box('ftyp', new Uint8Array(16)), moov, mp4Box('mdat', new Uint8Array([1, 2, 3])));
}
const tracks = []; let recorderMode = 'success', audioCloseCount = 0, sourceStopCount = 0, supportsMp4 = false, forceEmptyMime = false, recordedContainer = 'webm';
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
  }
  start() {
    this.state = 'recording';
    if (recorderMode === 'early-stop') window.setTimeout(() => this.stop(), 0);
    if (recorderMode === 'error') window.setTimeout(() => { this.state = 'inactive'; this.onerror?.({ error: new Error('fake-recorder-error') }); this.onstop?.(); }, 0);
  }
  stop() {
    if (this.state !== 'recording') return;
    this.state = 'inactive';
    if (recorderMode !== 'empty' && recorderMode !== 'error') {
      const bytes = recordedContainer === 'webm'
        ? new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42])
        : makeMp4Fixture(recordedContainer !== 'mp4-no-audio');
      this.ondataavailable?.({ data: new Blob([bytes], { type: this.mimeType }) });
    }
    this.onstop?.();
  }
}
class FakeAudioContext {
  state = 'running'; currentTime = 0;
  constructor() { if (recorderMode === 'audio-suspended') this.state = 'suspended'; }
  async decodeAudioData() { return { duration: 1 }; }
  createMediaStreamDestination() { return { stream: new FakeMediaStream([new FakeTrack('audio')]) }; }
  createBufferSource() { return { connect(node) { return node; }, start() {}, stop() { sourceStopCount += 1; } }; }
  createGain() { return { gain: { value: 1 }, connect(node) { return node; } }; }
  async close() { audioCloseCount += 1; }
  async resume() { if (recorderMode !== 'audio-suspended') this.state = 'running'; }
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
  return element;
});
window.AudioContext = FakeAudioContext;
Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: 'ZERO JSDOM integration test' });
Object.assign(globalThis, { window, document: window.document, HTMLVideoElement: window.HTMLVideoElement, MediaRecorder: FakeMediaRecorder, MediaStream: FakeMediaStream, AudioContext: FakeAudioContext });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator });
globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
URL.createObjectURL = () => 'blob:zero-test';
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
  run = await render('empty'); await assert.rejects(run.promise, /keine Videodaten/i);
  assert.ok(tracks.every((track) => track.stopped)); assert.equal(audioCloseCount, run.beforeClose + 1);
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

  const originalUserAgent = window.navigator.userAgent;
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });
  supportsMp4 = true;
  run = await render('success');
  const iphoneMp4 = await run.promise;
  assert.equal(iphoneMp4.mimeType, 'video/mp4', 'iPhone export must be based on actual MP4 container signature');
  assert.equal(iphoneMp4.hasAudioTrack, true);
  assert.equal(iphoneMp4.audioTrackVerified, true, 'MP4 audio must be confirmed from its hdlr track metadata');
  recordedContainer = 'mp4-no-audio';
  run = await render('success');
  await assert.rejects(run.promise, /nicht in das fertige MP4 gemuxt/);
  assert.ok(tracks.every((track) => track.stopped));
  recordedContainer = 'mp4';
  assert.ok(tracks.every((track) => track.stopped));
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
  assert.equal(defaultRecorderMp4.audioTrackVerified, true);
  assert.equal(defaultRecorderMp4.blob?.type, '');
  forceEmptyMime = false;
  recordedContainer = 'webm';
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: originalUserAgent });
  console.log('renderTimelineVideo JSDOM/FakeMediaRecorder integration: MP4/WebM signatures, iPhone MP4 gate, empty chunks, error, early stop, suspended audio and cleanup checks passed');
} finally { window.setTimeout = originalSetTimeout; dom.window.close(); }
