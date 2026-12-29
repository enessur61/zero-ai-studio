import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { createHash } from 'node:crypto';
import { createVideoCompositorHarness } from './helpers/videoCompositorHarness.mjs';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
});
const { window } = dom;
Object.assign(globalThis, {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLSelectElement: window.HTMLSelectElement,
  Event: window.Event,
  MouseEvent: window.MouseEvent,
  Node: window.Node,
  getComputedStyle: window.getComputedStyle.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true,
});

const soundtrackUrl = 'https://audio.example.test/borrowed-track.wav';
const tone = Float32Array.from({ length: 8000 }, (_, i) => 0.1 * Math.sin(i * Math.PI / 10));
const soundtrack = audioBufferToWavBlob({ numberOfChannels: 1, sampleRate: 8000, length: tone.length,
  getChannelData: () => tone });
const soundtrackDigest = createHash('sha256').update(Buffer.from(await soundtrack.arrayBuffer())).digest('hex');
const requests = [];
const fetchImpl = async (input, init = {}) => {
  const url = String(input);
  requests.push({ url, method: init.method ?? 'GET' });
  if (/^\/api\/projects\/[^/]+\/videos$/.test(url)) {
    return new Response(JSON.stringify({ assets: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.startsWith('/api/video/engine/jobs?')) {
    return new Response(JSON.stringify({ jobs: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.startsWith('/api/video/engine/status')) {
    return new Response(JSON.stringify({ online: false, status: 'OFFLINE' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url === soundtrackUrl) return new Response(soundtrack, { status: 200, headers: { 'content-type': 'audio/wav' } });
  return new Response(new Uint8Array(8), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
};
const harness = await createVideoCompositorHarness({ suppliedWindow: window, fetchImpl });
harness.supportsMp4 = true;
harness.recordedContainer = 'mp4';
const revoked = [];
const originalRevoke = URL.revokeObjectURL;
URL.revokeObjectURL = (url) => { revoked.push(url); };
const renderCalls = [];
const renderVideo = (options) => {
  const entry = { options, promise: null, error: null, result: null };
  if (harness.recorderMode === 'late-render-pending') {
    entry.pending = deferred();
    entry.promise = entry.pending.promise.then((result) => { entry.result = result; return result; });
  } else {
    entry.promise = harness.renderActual(options, harness.recorderMode).then(
      (result) => { entry.result = result; return result; },
      (error) => { entry.error = error; throw error; },
    );
  }
  renderCalls.push(entry);
  return entry.promise;
};
const nativeShareCalls = [];
const anchorHandoffs = [];
let nativeShareMode = 'pending';
let resolveNativeShare = null;
Object.defineProperty(window.navigator, 'canShare', { configurable: true, value: (data) => {
  assert.ok(data?.files?.[0] instanceof File, 'canShare receives the actual File payload');
  return true;
} });
Object.defineProperty(window.navigator, 'share', { configurable: true, value: (data) => {
  const file = data?.files?.[0];
  nativeShareCalls.push({ data, file });
  if (nativeShareMode === 'abort') return Promise.reject(new DOMException('user cancelled', 'AbortError'));
  if (nativeShareMode === 'unavailable') return Promise.reject(new DOMException('share unavailable', 'NotAllowedError'));
  return new Promise((resolve) => { resolveNativeShare = resolve; });
} });
const originalAnchorClick = window.HTMLAnchorElement.prototype.click;
window.HTMLAnchorElement.prototype.click = function () {
  anchorHandoffs.push({ href: this.href, download: this.download, target: this.target });
};
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const scene = (id, title) => ({
  id, index: 0, title, location: 'Innen', timeOfDay: 'Nacht', durationSec: 1,
  cameraMovement: 'Statisch', characterIds: [], narrationText: 'Test',
  dialogueText: '', subtitleText: 'Test', soundCue: '', imagePrompt: '',
  videoPrompt: '', status: 'Szenenbereit',
});
const projects = [
  { id: 'project-a', title: 'Projekt A', logline: '', genre: 'Drama', targetDurationSec: 1, concept: '', story: '', screenplay: '', characterIds: [], scenes: [scene('scene-a', 'Szene A')], assets: [], snapshots: [], status: 'In Produktion', version: 1 },
  { id: 'project-b', title: 'Projekt B', logline: '', genre: 'Drama', targetDurationSec: 1, concept: '', story: '', screenplay: '', characterIds: [], scenes: [scene('scene-b', 'Szene B')], assets: [], snapshots: [], status: 'In Produktion', version: 1 },
];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const root = null;

try {
  const { act, createElement, StrictMode } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { VideoStudioView } = await import('../components/VideoStudioView.tsx');
  const { shareOrDownloadVideo } = await import('../lib/videoExport.ts');
  const reactRoot = createRoot(window.document.getElementById('root'));
  const renderView = () => createElement(StrictMode, null, createElement(VideoStudioView, {
    projects,
    activeProjectId: 'project-a',
    soundtrack: { projectId: 'project-a', url: soundtrackUrl, title: 'Borrowed track' },
    exportDependencies: { render: renderVideo, share: shareOrDownloadVideo },
  }));
  const selectProject = async (id) => {
    await act(async () => {
      const selector = window.document.querySelector('select');
      assert.ok(selector, 'project selector remains mounted');
      selector.value = id;
      selector.dispatchEvent(new window.Event('change', { bubbles: true }));
      await tick();
    });
    assert.equal(window.document.querySelector('select')?.value, id);
  };
  const selectSoundtrack = async (url) => {
    await act(async () => {
      const selectors = [...window.document.querySelectorAll('select')];
      const soundtrackSelect = selectors.find((item) => [...item.options].some((option) => option.value === url));
      assert.ok(soundtrackSelect, 'soundtrack selector is present');
      soundtrackSelect.value = url;
      soundtrackSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
      await tick();
    });
  };
  const clickButton = async (matcher) => {
    const button = [...window.document.querySelectorAll('button')].find((item) => matcher(item.textContent ?? ''));
    assert.ok(button, 'expected VideoStudioView action button to exist');
    await act(async () => { button.click(); await Promise.resolve(); });
  };
  const waitUntil = async (predicate, message) => {
    for (let i = 0; i < 80; i++) {
      if (predicate()) return;
      // WebCrypto and ReadableStream settle between event loop turns.
      await tick();
    }
    assert.ok(predicate(), message);
  };
  const settleRender = async (index) => {
    await act(async () => { await renderCalls[index].promise; await tick(); });
  };
  const rejectRender = async (index) => {
    await assert.rejects(renderCalls[index].promise);
    await act(async () => { await tick(); });
  };

  await act(async () => { reactRoot.render(renderView()); await tick(); });
  assert.equal(window.document.querySelector('select')?.value, 'project-a');
  assert.ok(window.document.body.textContent.includes('ZERO VIDEO STUDIO'));
  assert.ok(window.document.body.textContent.includes('Szene A'));
  assert.ok(requests.some((request) => request.url === '/api/projects/project-a/videos'));

  // The actual renderer is called from a real StrictMode-mounted component.
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 1, 'one real component click starts one actual compositor');
  assert.equal(renderCalls[0].options.audioUrl, soundtrackUrl, 'selected soundtrack remains a borrowed source');
  await settleRender(0);
  const firstResult = renderCalls[0].result;
  assert.ok(firstResult?.blob instanceof Blob);
  assert.equal(firstResult.sourceAudioProvenance?.music?.sha256, soundtrackDigest, 'proof binds the bytes read from the borrowed track');
  let fullBlobArrayBufferCalls = 0;
  const originalBlobArrayBuffer = firstResult.blob.arrayBuffer.bind(firstResult.blob);
  firstResult.blob.arrayBuffer = async () => { fullBlobArrayBufferCalls++; return originalBlobArrayBuffer(); };
  assert.equal(renderCalls[0].options.preserveSceneTiming, true, 'the real editor hands the confirmed cut to the renderer');
  assert.equal(firstResult.durationSec, 1, 'a one-second confirmed scene is not rounded up to two seconds');
  assert.equal(firstResult.videoDecodeVerified, true, 'actual compositor completed its browser-decoder gate');
  assert.equal(firstResult.audioPlaybackVerified, false, 'MP4/WebM metadata never claims audible playback');
  assert.ok(firstResult.sizeBytes > 0);
  assert.equal(harness.capturedCanvases.at(-1)?.width, 0, 'successful React export releases compositor canvas memory');
  assert.ok(window.document.body.textContent.includes('Export fertig'));

  // Explicit downloads use an independent leased URL, not the preview URL.
  await clickButton((label) => label.includes('Videodatei herunterladen'));
  assert.equal(nativeShareCalls.length, 0, 'direct download never opens the native share dialog');
  assert.equal(anchorHandoffs.length, 1);
  const directDownloadUrl = anchorHandoffs[0].href;
  assert.notEqual(directDownloadUrl, firstResult.videoUrl);
  assert.ok(window.document.body.textContent.includes('Der Abschluss ist nicht bestätigt'));

  // Keep the actual compositor Blob alive during a pending native-share handoff
  // even after React changes projects and releases its preview ObjectURL.
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(nativeShareCalls.length, 1, 'real navigator.share is invoked synchronously by the user click');
  const pendingShare = nativeShareCalls[0];
  assert.ok(pendingShare.file instanceof File, 'native share receives a real File');
  assert.equal(pendingShare.file.type, firstResult.mimeType);
  assert.equal(pendingShare.file.size, firstResult.blob.size);
  assert.match(pendingShare.file.name, /\.(mp4|webm)$/);
  assert.equal(fullBlobArrayBufferCalls, 0, 'verified native share never materializes the complete compositor Blob as an ArrayBuffer');
  await selectProject('project-b');
  assert.equal(pendingShare.file.size, firstResult.blob.size, 'native File payload remains retained during project switch');
  assert.ok(revoked.includes(firstResult.videoUrl), 'project switch releases the old compositor preview URL');
  assert.ok(!revoked.includes(directDownloadUrl), 'project switch does not revoke a separate download lease');
  harness.fireLongTimer(60_000);
  assert.equal(revoked.filter(url => url === directDownloadUrl).length, 1);
  resolveNativeShare?.();
  await act(async () => { await tick(); });

  // Exercise a real MediaRecorder in A→B→A. Hold the compositor at its frame
  // wait after recorder.start(), then change projects twice. The exact
  // AbortSignal passed by React must stop the actual recorder and suppress
  // subsequent progress from the stale operation.
  await selectProject('project-a');
  harness.holdFrameWait = true;
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 2);
  const switchedExport = renderCalls[1];
  await waitUntil(() => harness.latestRecorder?.state === 'recording' && harness.heldFrameTimers.some((timer) => !timer.cleared),
    'actual MediaRecorder must be recording while the compositor waits for its next frame');
  assert.equal(switchedExport.options.signal.aborted, false);
  await selectProject('project-b');
  assert.equal(switchedExport.options.signal.aborted, true, 'A→B aborts the real compositor signal');
  await selectProject('project-a');
  switchedExport.options.onProgress(99, 'STALE COMPOSITOR PROGRESS');
  assert.ok(!window.document.body.textContent.includes('STALE COMPOSITOR PROGRESS'),
    'late progress from the aborted real compositor cannot update the new A generation');
  assert.ok(!window.document.body.textContent.includes('Export fertig'), 'A→B→A does not restore the old export preview');
  await rejectRender(1);
  assert.ok(harness.latestRecorder.state === 'inactive');
  assert.ok(harness.tracks.every((track) => track.stopped), 'A→B→A stops real fake-browser tracks');
  assert.equal(harness.capturedCanvases.at(-1)?.width, 0);
  assert.ok(!revoked.includes(soundtrackUrl), 'borrowed soundtrack URL is never revoked');
  harness.holdFrameWait = false;

  // A new export in A succeeds after the stale A operation has settled.
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 3);
  await settleRender(2);
  assert.ok(window.document.body.textContent.includes('Export fertig'));
  const retryPreview = renderCalls[2].result.videoUrl;

  nativeShareMode = 'abort';
  const clicksBeforeAbort = anchorHandoffs.length;
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(nativeShareCalls.length, 2);
  assert.ok(!revoked.includes(retryPreview), 'native share cancellation preserves the current preview URL');
  assert.equal(anchorHandoffs.length, clicksBeforeAbort, 'AbortError never triggers a synthetic download');
  assert.ok(window.document.querySelector('video[src="' + retryPreview + '"]'), 'preview remains mounted after native share cancellation');
  assert.equal(window.document.querySelector('video[src="' + retryPreview + '"]').preload, 'metadata');

  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(nativeShareCalls.length, 3);
  assert.ok(window.document.body.textContent.includes('Safari konnte den Teilen-Dialog nicht öffnen'));
  const nativeCallsBeforeRetry = nativeShareCalls.length;
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(nativeShareCalls.length, nativeCallsBeforeRetry, 'explicit second tap bypasses native share');
  assert.equal(anchorHandoffs.length, clicksBeforeAbort + 1, 'real download fallback dispatches one anchor click');
  assert.match(anchorHandoffs.at(-1).href, /^blob:/);
  assert.match(anchorHandoffs.at(-1).download, /\.(mp4|webm)$/);
  assert.equal(anchorHandoffs.at(-1).target, '');
  const downloadObjectUrl = anchorHandoffs.at(-1).href;
  assert.ok(downloadObjectUrl.startsWith('blob:'));
  assert.ok(!window.document.body.textContent.includes('Safari konnte den Teilen-Dialog nicht öffnen'));
  assert.ok(!revoked.includes(downloadObjectUrl), 'temporary download URL remains alive during the handoff grace period');
  assert.ok(!revoked.includes(retryPreview), 'download handoff does not prematurely revoke the preview URL');
  assert.ok(!revoked.includes(soundtrackUrl), 'borrowed soundtrack URL remains externally owned');
  harness.fireLongTimer(60_000);
  assert.equal(revoked.filter((url) => url === downloadObjectUrl).length, 1,
    'real download lease revokes its temporary URL exactly once after the active-time grace period');
  assert.ok(!revoked.includes(retryPreview), 'download lease never revokes the separate preview URL');

  const downloadDescriptor = Object.getOwnPropertyDescriptor(window.HTMLAnchorElement.prototype, 'download');
  delete window.HTMLAnchorElement.prototype.download;
  try {
    const action = await shareOrDownloadVideo({
      blob: renderCalls[2].result.blob,
      mimeType: renderCalls[2].result.mimeType,
      fileName: 'Opened-Fallback',
      containerVerified: true,
      videoDecodeVerified: true,
      skipNativeShare: true,
    });
    assert.equal(action, 'opened', 'legacy anchor without download support is reported as opened');
    assert.equal(anchorHandoffs.at(-1).target, '_blank');
    assert.equal(window.HTMLAnchorElement.prototype.download, undefined);
    assert.equal(anchorHandoffs.at(-1).download, undefined);
    const openedObjectUrl = anchorHandoffs.at(-1).href;
    assert.ok(!revoked.includes(openedObjectUrl), 'opened-tab URL remains alive for its longer Safari handoff lease');
    harness.fireLongTimer(5 * 60_000);
    assert.equal(revoked.filter((url) => url === openedObjectUrl).length, 1,
      'opened-tab lease revokes its own temporary URL exactly once');
    assert.ok(!revoked.includes(retryPreview), 'opened-tab lease does not revoke the React preview URL');
  } finally {
    if (downloadDescriptor) Object.defineProperty(window.HTMLAnchorElement.prototype, 'download', downloadDescriptor);
  }

  // Unmount while AudioContext.resume() is unresolved, before starting MediaRecorder.
  harness.recorderMode = 'audio-resume-pending';
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 4);
  const resumeExport = renderCalls[3];
  const captureCountBeforeResume = harness.capturedCanvases.length;
  await waitUntil(() => typeof harness.resolveAudioResume === 'function',
    'AudioContext.resume must be pending before MediaRecorder starts');
  await act(async () => { reactRoot.unmount(); });
  assert.equal(resumeExport.options.signal.aborted, true);
  await rejectRender(3);
  assert.equal(harness.capturedCanvases.length, captureCountBeforeResume);
  assert.ok(harness.tracks.every((track) => track.stopped));
  harness.resolveAudioResume?.();
  assert.ok(!revoked.includes(soundtrackUrl));

  // Independently verify unmount while a real recorder is active and waiting
  // for a frame, with no soundtrack/AudioContext involved.
  const secondRootNode = window.document.createElement('div');
  window.document.body.appendChild(secondRootNode);
  const secondRoot = createRoot(secondRootNode);
  await act(async () => {
    secondRoot.render(createElement(StrictMode, null, createElement(VideoStudioView, {
      projects,
      activeProjectId: 'project-a',
      soundtrack: null,
      exportDependencies: { render: renderVideo, share: shareOrDownloadVideo },
    })));
    await tick();
  });
  await selectSoundtrack(''); // no selected external audio source
  harness.recorderMode = 'success';
  harness.holdFrameWait = true;
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 5);
  const recordingUnmount = renderCalls[4];
  await waitUntil(() => harness.latestRecorder?.state === 'recording' && harness.heldFrameTimers.some((timer) => !timer.cleared),
    'recorder reaches an active frame wait before unmount');
  await act(async () => { secondRoot.unmount(); });
  assert.equal(recordingUnmount.options.signal.aborted, true);
  await rejectRender(4);
  harness.holdFrameWait = false;
  assert.ok(harness.latestRecorder.state === 'inactive');
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.capturedCanvases.at(-1)?.width, 0);
  assert.ok(!revoked.includes(soundtrackUrl));

  // Preserve a separate late-result handoff test: a renderer promise resolves
  // after A→B and must not publish the stale Blob URL into project B.
  const thirdRootNode = window.document.createElement('div');
  window.document.body.appendChild(thirdRootNode);
  const thirdRoot = createRoot(thirdRootNode);
  await act(async () => {
    thirdRoot.render(createElement(StrictMode, null, createElement(VideoStudioView, {
      projects,
      activeProjectId: 'project-a',
      soundtrack: null,
      exportDependencies: { render: renderVideo, share: shareOrDownloadVideo },
    })));
    await tick();
  });
  harness.recorderMode = 'late-render-pending';
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 6);
  const lateResultCall = renderCalls[5];
  await selectProject('project-b');
  assert.equal(lateResultCall.options.signal.aborted, true);
  await act(async () => {
    lateResultCall.pending.resolve({
      videoUrl: 'blob:late-react-export',
      mimeType: 'video/webm',
      blob: new Blob(['late-video'], { type: 'video/webm' }),
      durationSec: 1,
      sizeBytes: 10,
      hasAudioTrack: false,
      audioTrackMetadataVerified: false,
      videoDecodeVerified: true,
      audioPlaybackVerified: false,
      browserAudioTrackDetected: null,
    });
    await tick();
  });
  assert.ok(revoked.includes('blob:late-react-export'),
    'late renderer result after project switch is revoked by the real component');
  assert.ok(!window.document.body.textContent.includes('Export fertig'),
    'late renderer result never becomes the new project preview');
  await act(async () => { thirdRoot.unmount(); });

  // End-to-end Safari BFCache + React ownership test: start the real
  // download fallback from a mounted VideoStudioView, pause its actual
  // scheduleDownloadUrlRevocation lease at pagehide, and prove that only
  // pageshow resumes the remaining active-time budget.
  const leaseRootNode = window.document.createElement('div');
  window.document.body.appendChild(leaseRootNode);
  const leaseRoot = createRoot(leaseRootNode);
  harness.recorderMode = 'success';
  nativeShareMode = 'unavailable';
  await act(async () => {
    leaseRoot.render(renderView());
    await tick();
  });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 7);
  await settleRender(6);
  assert.equal(renderCalls[6].result.audioPlaybackVerified, false,
    'BFCache/download path preserves the unverified-audio contract');
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(nativeShareCalls.length, 4, 'first gesture attempts native share');
  harness.failNextLongTimers(3);
  const scheduleAttemptsBeforeDownload = harness.getLongTimerScheduleAttempts();
  const listenerAddsBeforeDownload = {
    visibility: harness.getListenerAddAttempts('document', 'visibilitychange'),
    pageshow: harness.getListenerAddAttempts('window', 'pageshow'),
    pagehide: harness.getListenerAddAttempts('window', 'pagehide'),
  };
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const bfcacheDownloadUrl = anchorHandoffs.at(-1).href;
  assert.equal(anchorHandoffs.length, clicksBeforeAbort + 3);
  assert.match(bfcacheDownloadUrl, /^blob:/);
  assert.ok(!revoked.includes(bfcacheDownloadUrl));
  const bfcachePreviewUrl = renderCalls[6].result.videoUrl;
  assert.ok(window.document.querySelector('video[src="' + bfcachePreviewUrl + '"]'));
  const visibilityDescriptor = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
  assert.equal(harness.getLongTimerScheduleAttempts(), scheduleAttemptsBeforeDownload + 1,
    'initial timer scheduling fails exactly once');
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'initial scheduling failure retains the temporary URL without premature revocation');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getLongTimerScheduleAttempts(), scheduleAttemptsBeforeDownload + 2,
    'visible visibilitychange is the first permitted retry and also fails');
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'second failed scheduling creates no phantom timer');
  window.dispatchEvent(new window.Event('pagehide'));
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getLongTimerScheduleAttempts(), scheduleAttemptsBeforeDownload + 2,
    'visibilitychange cannot retry while pagehide is outstanding');
  window.dispatchEvent(new window.Event('pageshow'));
  assert.equal(harness.getLongTimerScheduleAttempts(), scheduleAttemptsBeforeDownload + 3,
    'pageshow is the sole retry after pagehide and this attempt fails');
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'repeated setTimeout failures retain the URL');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  const firstLeaseTimer = harness.getActiveLongTimer(60_000);
  assert.equal(harness.getLongTimerScheduleAttempts(), scheduleAttemptsBeforeDownload + 4,
    'subsequent visible event successfully re-arms the lease');
  assert.ok(firstLeaseTimer, 'successful retry creates the real download URL lease');
  window.dispatchEvent(new window.Event('pageshow'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getActiveLongTimer(60_000), firstLeaseTimer,
    'repeated lifecycle events cannot create a duplicate active timer');
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 1);
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 1);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 1);
  assert.equal(harness.getListenerAddAttempts('document', 'visibilitychange'), listenerAddsBeforeDownload.visibility + 1);
  assert.equal(harness.getListenerAddAttempts('window', 'pageshow'), listenerAddsBeforeDownload.pageshow + 1);
  assert.equal(harness.getListenerAddAttempts('window', 'pagehide'), listenerAddsBeforeDownload.pagehide + 1);

  // Fifteen seconds of visible time are consumed before Safari backgrounds.
  harness.advanceTime(15_000);
  harness.failNextClearTimeout();
  window.dispatchEvent(new window.Event('pagehide'));
  assert.equal(firstLeaseTimer.cleared, false,
    'synthetic clearTimeout failure leaves the physical callback pending but generation-invalidated');
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  harness.advanceTime(90_000);
  assert.ok(!revoked.includes(bfcacheDownloadUrl), 'ninety seconds hidden do not consume the URL lease');

  // A visibilitychange to visible alone cannot undo pagehide. Even a late
  // callback from the cancelled timer must be rejected by the lease generation.
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'visibilitychange alone cannot re-arm a page hidden by pagehide');
  firstLeaseTimer.callback();
  assert.ok(!revoked.includes(bfcacheDownloadUrl), 'stale pre-pagehide callback cannot revoke the URL');

  // React changes A→B→A while Safari is in the BFCache. The preview lease is
  // component-owned and released; the download lease remains independently held.
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(bfcachePreviewUrl), 'project changes release only the component preview URL');
  assert.ok(!revoked.includes(bfcacheDownloadUrl), 'project A→B→A does not revoke the temporary download URL');
  assert.ok(!revoked.includes(soundtrackUrl), 'foreign soundtrack URL remains borrowed');

  // BFCache restoration is the only resume signal. The lease has 45,000 ms
  // remaining; unmounting React must not clear the browser handoff lease.
  window.dispatchEvent(new window.Event('pageshow'));
  const resumedLeaseTimer = harness.getActiveLongTimer(45_000);
  assert.ok(resumedLeaseTimer, 'pageshow resumes exactly the remaining 45 seconds');
  firstLeaseTimer.callback();
  assert.equal(harness.getActiveLongTimer(45_000), resumedLeaseTimer,
    'late callback from the pre-BFCache timer cannot replace or cancel the resumed lease');
  assert.ok(!revoked.includes(bfcacheDownloadUrl), 'stale callback after pageshow cannot revoke the active download URL');
  // A second BFCache cycle consumes another five visible seconds, pauses
  // again, rejects the previous generation, and resumes only on pageshow.
  harness.advanceTime(5_000);
  window.dispatchEvent(new window.Event('pagehide'));
  assert.ok(resumedLeaseTimer.cleared, 'second pagehide pauses the resumed lease again');
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  harness.advanceTime(120_000);
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getActiveLongTimer(40_000), null,
    'visible event cannot resume the second pagehide without pageshow');
  resumedLeaseTimer.callback();
  assert.ok(!revoked.includes(bfcacheDownloadUrl), 'stale timer from first resume cannot revoke during second BFCache cycle');
  window.dispatchEvent(new window.Event('pageshow'));
  const secondResumeTimer = harness.getActiveLongTimer(40_000);
  assert.ok(secondResumeTimer, 'second pageshow resumes only the 40 seconds still owed');
  firstLeaseTimer.callback();
  resumedLeaseTimer.callback();
  assert.equal(harness.getActiveLongTimer(40_000), secondResumeTimer,
    'callbacks from both earlier generations cannot disturb the second resumed timer');
  assert.ok(!revoked.includes(bfcacheDownloadUrl));
  await act(async () => { leaseRoot.unmount(); });
  assert.ok(!revoked.includes(bfcacheDownloadUrl), 'React unmount does not revoke a live browser download handoff');
  harness.advanceTime(39_999);
  assert.ok(!revoked.includes(bfcacheDownloadUrl), 'URL remains alive until the remaining active time elapses');
  harness.advanceTime(1);
  harness.failNextRemoveEventListener('document', 'visibilitychange', 2);
  harness.failNextRemoveEventListener('window', 'pageshow', 1);
  secondResumeTimer.callback();
  assert.ok(harness.getRemoveAttempts('document', 'visibilitychange') >= 1,
    'failed visibility listener removal is attempted independently');
  assert.ok(harness.getRemoveAttempts('window', 'pageshow') >= 1,
    'failed pageshow listener removal does not prevent other listener cleanup');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('pageshow'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.ok(harness.getRemoveAttempts('document', 'visibilitychange') >= 3,
    'a listener left behind by repeated removal errors retries cleanup on later events');
  assert.ok(harness.getRemoveAttempts('window', 'pagehide') >= 1,
    'pagehide listener cleanup is attempted even when other removals throw');
  assert.equal(revoked.filter((url) => url === bfcacheDownloadUrl).length, 1,
    'repeated BFCache resumes revoke the exact temporary download URL exactly once');
  assert.ok(!revoked.includes(bfcachePreviewUrl) || revoked.filter((url) => url === bfcachePreviewUrl).length === 1,
    'component preview release remains separate and idempotent');
  assert.ok(!revoked.includes(soundtrackUrl), 'borrowed audio is never revoked by the download lease');
  assert.equal(harness.getActiveLongTimer(40_000), null, 'failed listener cleanup cannot re-arm a revoked lease');
  if (visibilityDescriptor) Object.defineProperty(window.document, 'visibilityState', visibilityDescriptor);
  else delete window.document.visibilityState;

  // Early and strongly delayed callbacks through the real React download path.
  const earlyRootNode = window.document.createElement('div');
  window.document.body.appendChild(earlyRootNode);
  const earlyRoot = createRoot(earlyRootNode);
  await act(async () => { earlyRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 8);
  await settleRender(7);
  assert.equal(renderCalls[7].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const earlyDownloadUrl = anchorHandoffs.at(-1).href;
  const earlyPreviewUrl = renderCalls[7].result.videoUrl;
  assert.match(earlyDownloadUrl, /^blob:/);
  assert.ok(window.document.querySelector('video[src="' + earlyPreviewUrl + '"]'));
  const addsBeforeEarly = {
    visibility: harness.getListenerAddAttempts('document', 'visibilitychange'),
    pageshow: harness.getListenerAddAttempts('window', 'pageshow'),
    pagehide: harness.getListenerAddAttempts('window', 'pagehide'),
  };
  const attemptsBeforeEarly = harness.getLongTimerScheduleAttempts();
  const originalEarlyTimer = harness.getActiveLongTimer(60_000);
  assert.ok(originalEarlyTimer, 'real share fallback installs its initial 60-second lease timer');
  harness.failNextLongTimers(2);
  harness.fireLongTimer(60_000, 10_000);
  assert.equal(harness.getLongTimerScheduleAttempts(), attemptsBeforeEarly + 1,
    'early callback tries to re-arm for 50 seconds and scheduling fails');
  assert.equal(harness.getActiveLongTimer(50_000), null);
  assert.ok(!revoked.includes(earlyDownloadUrl), 'early callback cannot revoke the URL');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getLongTimerScheduleAttempts(), attemptsBeforeEarly + 2,
    'first lifecycle retry fails as configured');
  assert.equal(harness.getActiveLongTimer(50_000), null);
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  const earlyRetryTimer = harness.getActiveLongTimer(50_000);
  assert.equal(harness.getLongTimerScheduleAttempts(), attemptsBeforeEarly + 3,
    'later visible event schedules exactly the remaining 50 seconds');
  assert.ok(earlyRetryTimer);
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('pageshow'));
  assert.equal(harness.getActiveLongTimer(50_000), earlyRetryTimer,
    'repeated lifecycle events cannot create a duplicate active timer');
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 1);
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 1);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 1);
  assert.equal(harness.getListenerAddAttempts('document', 'visibilitychange'), addsBeforeEarly.visibility);
  assert.equal(harness.getListenerAddAttempts('window', 'pageshow'), addsBeforeEarly.pageshow);
  assert.equal(harness.getListenerAddAttempts('window', 'pagehide'), addsBeforeEarly.pagehide);
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(earlyPreviewUrl), 'A→B→A releases only the React-owned preview URL');
  assert.ok(!revoked.includes(earlyDownloadUrl), 'project changes do not revoke the active download handoff');
  assert.ok(!revoked.includes(soundtrackUrl), 'borrowed soundtrack URL is never revoked');
  await act(async () => { earlyRoot.unmount(); });
  assert.ok(!revoked.includes(earlyDownloadUrl), 'React unmount does not cancel the browser download lease');
  harness.fireLongTimer(50_000, 55_000);
  assert.equal(revoked.filter((url) => url === earlyDownloadUrl).length, 1,
    'late real download callback revokes its exact temporary URL once');
  earlyRetryTimer.callback();
  originalEarlyTimer.callback();
  assert.equal(revoked.filter((url) => url === earlyDownloadUrl).length, 1,
    'old callbacks after pageshow/unmount/release are generation-protected');
  assert.ok(!revoked.includes(soundtrackUrl), 'foreign audio URL remains borrowed after final release');
  assert.equal(harness.getActiveLongTimer(50_000), null);

  // Real React shareOrDownloadVideo timer races with lifecycle listeners.
  const raceRootNode = window.document.createElement('div');
  window.document.body.appendChild(raceRootNode);
  const raceRoot = createRoot(raceRootNode);
  await act(async () => { raceRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 9);
  await settleRender(8);
  assert.equal(renderCalls[8].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const raceVisibilityDescriptor = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  const setRaceVisibility = (value) => Object.defineProperty(window.document, 'visibilityState', { configurable: true, value });
  let visibilityRaceTimer = null;
  let pagehideRaceTimer = null;
  let pagehideRaceRearmed = null;
  const beforeLeaseVisibility = () => {
    setRaceVisibility('hidden');
    if (visibilityRaceTimer) {
      visibilityRaceTimer.cleared = true;
      visibilityRaceTimer.callback();
    }
  };
  const beforeLeasePagehide = () => {
    if (pagehideRaceTimer) {
      pagehideRaceTimer.cleared = true;
      pagehideRaceTimer.callback();
      pagehideRaceRearmed = harness.getActiveLongTimer(43_000) ??
        harness.getActiveLongTimer(40_000);
    }
  };
  window.document.addEventListener('visibilitychange', beforeLeaseVisibility);
  window.addEventListener('pagehide', beforeLeasePagehide);
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const raceDownloadUrl = anchorHandoffs.at(-1).href;
  const racePreviewUrl = renderCalls[8].result.videoUrl;
  assert.match(raceDownloadUrl, /^blob:/);
  assert.ok(window.document.querySelector('video[src="' + racePreviewUrl + '"]'));
  visibilityRaceTimer = harness.getActiveLongTimer(60_000);
  assert.ok(visibilityRaceTimer);
  harness.advanceTime(12_000);
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.ok(!revoked.includes(raceDownloadUrl), 'callback during hidden transition cannot revoke the URL');
  assert.equal(harness.getActiveLongTimer(48_000), null, 'pre-handler callback cannot re-arm while hidden');
  harness.advanceTime(90_000);
  window.document.removeEventListener('visibilitychange', beforeLeaseVisibility);
  setRaceVisibility('visible');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  const afterVisibilityResume = harness.getActiveLongTimer(48_000);
  assert.ok(afterVisibilityResume, 'visible transition resumes only 48 seconds remaining');
  visibilityRaceTimer.callback();
  assert.equal(harness.getActiveLongTimer(48_000), afterVisibilityResume,
    'late callback after visibility resume cannot replace the current generation');

  // A listener registered before the lease fires its timer before the
  // lease's pagehide handler; the handler must cancel the callback's re-arm.
  harness.advanceTime(5_000);
  pagehideRaceTimer = afterVisibilityResume;
  window.dispatchEvent(new window.Event('pagehide'));
  assert.equal(harness.getActiveLongTimer(43_000), null,
    'pagehide invalidates the timer re-armed by the earlier callback');
  assert.ok(!revoked.includes(raceDownloadUrl));
  setRaceVisibility('hidden');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  harness.advanceTime(120_000);
  setRaceVisibility('visible');
  window.dispatchEvent(new window.Event('pageshow'));
  const afterFirstPageShow = harness.getActiveLongTimer(43_000);
  assert.ok(afterFirstPageShow, 'pageshow restores the 43 seconds remaining');
  pagehideRaceRearmed?.callback();
  visibilityRaceTimer.callback();
  assert.equal(harness.getActiveLongTimer(43_000), afterFirstPageShow,
    'pre-pagehide callbacks cannot replace the restored timer');

  // Repeat the race for a second BFCache cycle, then change A→B→A and unmount.
  harness.advanceTime(3_000);
  pagehideRaceTimer = afterFirstPageShow;
  window.dispatchEvent(new window.Event('pagehide'));
  assert.equal(harness.getActiveLongTimer(40_000), null);
  setRaceVisibility('hidden');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  harness.advanceTime(180_000);
  setRaceVisibility('visible');
  window.dispatchEvent(new window.Event('pageshow'));
  const afterSecondPageShow = harness.getActiveLongTimer(40_000);
  assert.ok(afterSecondPageShow, 'second pageshow restores only 40 seconds');
  pagehideRaceRearmed?.callback();
  afterFirstPageShow.callback();
  assert.equal(harness.getActiveLongTimer(40_000), afterSecondPageShow,
    'callbacks from earlier BFCache generations cannot replace the active timer');
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(racePreviewUrl), 'A→B→A releases the React preview independently');
  assert.ok(!revoked.includes(raceDownloadUrl), 'project changes retain the browser download handoff');
  assert.ok(!revoked.includes(soundtrackUrl), 'borrowed audio URL remains untouched');
  await act(async () => { raceRoot.unmount(); });
  assert.ok(!revoked.includes(raceDownloadUrl), 'React unmount does not revoke the active download URL');
  harness.advanceTime(39_999);
  assert.ok(!revoked.includes(raceDownloadUrl), 'hidden wall time and stale callbacks cannot shorten the lease');
  harness.fireLongTimer(40_000, 1);
  assert.equal(revoked.filter((url) => url === raceDownloadUrl).length, 1,
    'real download URL is released exactly once after remaining visible time');
  afterSecondPageShow.callback();
  pagehideRaceRearmed?.callback();
  assert.equal(revoked.filter((url) => url === raceDownloadUrl).length, 1,
    'late callbacks after release are inert');
  window.removeEventListener('pagehide', beforeLeasePagehide);
  if (raceVisibilityDescriptor) Object.defineProperty(window.document, 'visibilityState', raceVisibilityDescriptor);
  else delete window.document.visibilityState;
  assert.ok(!revoked.includes(soundtrackUrl), 'foreign audio URL remains borrowed after lease completion');

  // Real React download handoff under concurrent lifecycle events and
  // repeated clearTimeout failures; old callbacks cannot own a later generation.
  const clearRaceRootNode = window.document.createElement('div');
  window.document.body.appendChild(clearRaceRootNode);
  const clearRaceRoot = createRoot(clearRaceRootNode);
  await act(async () => { clearRaceRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 10);
  await settleRender(9);
  assert.equal(renderCalls[9].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const clearRaceVisibilityDescriptor = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  const clearRaceDownloadUrl = anchorHandoffs.at(-1).href;
  const clearRacePreviewUrl = renderCalls[9].result.videoUrl;
  assert.match(clearRaceDownloadUrl, /^blob:/);
  const clearRaceInitial = harness.getActiveLongTimer(60_000);
  assert.ok(clearRaceInitial);
  const clearAttemptsBefore = harness.getClearTimeoutAttempts();
  harness.advanceTime(8_000);
  harness.failNextClearTimeout();
  setRaceVisibilityForClearTest('hidden');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getClearTimeoutAttempts(), clearAttemptsBefore + 1);
  clearRaceInitial.callback();
  clearRaceInitial.callback();
  assert.ok(!revoked.includes(clearRaceDownloadUrl), 'stale callbacks after failed clear cannot revoke');
  harness.advanceTime(90_000);
  setRaceVisibilityForClearTest('visible');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  const clearRaceResume1 = harness.getActiveLongTimer(52_000);
  assert.ok(clearRaceResume1, 'visible transition resumes the 52 seconds still owed');
  harness.advanceTime(3_000);
  harness.failNextClearTimeout();
  window.dispatchEvent(new window.Event('pagehide'));
  assert.equal(harness.getClearTimeoutAttempts(), clearAttemptsBefore + 2);
  setRaceVisibilityForClearTest('hidden');
  harness.advanceTime(120_000);
  setRaceVisibilityForClearTest('visible');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getActiveLongTimer(49_000), null,
    'visibilitychange cannot resume a page while pagehide is outstanding');
  window.dispatchEvent(new window.Event('pageshow'));
  clearRaceResume1.callback(); // A failed host clear retains ownership until this callback runs.
  const clearRaceResume2 = harness.getActiveLongTimer(49_000);
  assert.ok(clearRaceResume2, 'pageshow restores exactly 49 visible seconds');
  clearRaceInitial.callback();
  clearRaceInitial.callback();
  clearRaceResume1.callback();
  clearRaceResume1.callback();
  assert.equal(harness.getActiveLongTimer(49_000), clearRaceResume2,
    'stale callbacks cannot clear or replace the active timer owner');
  assert.ok(!revoked.includes(clearRaceDownloadUrl));
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(clearRacePreviewUrl), 'A→B→A releases only the preview URL');
  assert.ok(!revoked.includes(clearRaceDownloadUrl), 'project changes retain the active browser download URL');
  assert.ok(!revoked.includes(soundtrackUrl), 'foreign audio URL remains borrowed');
  await act(async () => { clearRaceRoot.unmount(); });
  assert.ok(!revoked.includes(clearRaceDownloadUrl), 'React unmount does not revoke the download lease');
  harness.advanceTime(48_999);
  assert.ok(!revoked.includes(clearRaceDownloadUrl), 'no early release before all remaining visible time elapses');
  harness.advanceTime(1);
  clearRaceResume2.callback();
  assert.equal(revoked.filter((url) => url === clearRaceDownloadUrl).length, 1,
    'actual download URL is revoked exactly once');
  clearRaceInitial.callback();
  clearRaceResume1.callback();
  clearRaceResume2.callback();
  assert.equal(revoked.filter((url) => url === clearRaceDownloadUrl).length, 1,
    'late duplicate callbacks after release remain inert');
  assert.ok(!revoked.includes(soundtrackUrl));
  if (clearRaceVisibilityDescriptor) Object.defineProperty(window.document, 'visibilityState', clearRaceVisibilityDescriptor);
  else delete window.document.visibilityState;

function setRaceVisibilityForClearTest(value) { Object.defineProperty(window.document, 'visibilityState', { configurable: true, value }); }

  // Real React shareOrDownloadVideo download: failed listener removals are
  // retried by repeated lifecycle events after the lease has already revoked.
  const listenerRetryRootNode = window.document.createElement('div');
  window.document.body.appendChild(listenerRetryRootNode);
  const listenerRetryRoot = createRoot(listenerRetryRootNode);
  await act(async () => { listenerRetryRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 11);
  await settleRender(10);
  assert.equal(renderCalls[10].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const listenerRetryDownloadUrl = anchorHandoffs.at(-1).href;
  const listenerRetryPreviewUrl = renderCalls[10].result.videoUrl;
  const listenerRetryTimer = harness.getActiveLongTimer(60_000);
  assert.ok(listenerRetryTimer);
  const addCountsBefore = {
    visibility: harness.getListenerAddAttempts('document', 'visibilitychange'),
    show: harness.getListenerAddAttempts('window', 'pageshow'),
    hide: harness.getListenerAddAttempts('window', 'pagehide'),
  };
  harness.failNextRemoveEventListener('document', 'visibilitychange', 2);
  harness.failNextRemoveEventListener('window', 'pageshow', 2);
  harness.failNextRemoveEventListener('window', 'pagehide', 2);
  const timerSchedulesBeforeCleanup = harness.getLongTimerScheduleAttempts();
  harness.fireLongTimer(60_000);
  assert.equal(revoked.filter((url) => url === listenerRetryDownloadUrl).length, 1);
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 1);
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 1);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 1);
  assert.equal(harness.getListenerAddAttempts('document', 'visibilitychange') - addCountsBefore.visibility, 0);
  assert.equal(harness.getListenerAddAttempts('window', 'pageshow') - addCountsBefore.show, 0);
  assert.equal(harness.getListenerAddAttempts('window', 'pagehide') - addCountsBefore.hide, 0);
  listenerRetryTimer.callback();
  listenerRetryTimer.callback();
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.dispatchEvent(new window.Event('pageshow'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.dispatchEvent(new window.Event('pageshow'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0);
  assert.equal(harness.getListenerAddAttempts('document', 'visibilitychange') - addCountsBefore.visibility, 0);
  assert.equal(harness.getListenerAddAttempts('window', 'pageshow') - addCountsBefore.show, 0);
  assert.equal(harness.getListenerAddAttempts('window', 'pagehide') - addCountsBefore.hide, 0);
  assert.equal(harness.getLongTimerScheduleAttempts(), timerSchedulesBeforeCleanup);
  listenerRetryTimer.callback();
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('pageshow'));
  assert.equal(revoked.filter((url) => url === listenerRetryDownloadUrl).length, 1);
  assert.ok(!revoked.includes(listenerRetryPreviewUrl), 'lease cleanup does not own the React preview URL');
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(listenerRetryPreviewUrl), 'A→B→A releases the component preview independently');
  assert.equal(revoked.filter((url) => url === listenerRetryDownloadUrl).length, 1, 'A→B→A cannot revoke the completed handoff twice');
  assert.ok(!revoked.includes(soundtrackUrl), 'foreign audio URL remains borrowed');
  await act(async () => { listenerRetryRoot.unmount(); });
  assert.ok(!revoked.includes(soundtrackUrl));


  // Combined real React download path: a failed pagehide clear leaves a
  // stale timer callback queued; the new pageshow generation remains owner.
  const combinedRootNode = window.document.createElement('div');
  window.document.body.appendChild(combinedRootNode);
  const combinedRoot = createRoot(combinedRootNode);
  await act(async () => { combinedRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 12);
  await settleRender(11);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const combinedDownloadUrl = anchorHandoffs.at(-1).href;
  harness.failNextClearTimeout();
  window.dispatchEvent(new window.Event('pagehide'));
  assert.ok(harness.getClearTimeoutAttempts() > 0, 'pagehide attempts to clear the active download timer');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('pageshow'));
  harness.failNextRemoveEventListener('document', 'visibilitychange', 2);
  harness.failNextRemoveEventListener('window', 'pageshow', 2);
  harness.failNextRemoveEventListener('window', 'pagehide', 2);
  harness.fireLongTimer(60_000); // first callback is the stale generation left by failed clearTimeout
  assert.equal(revoked.filter((url) => url === combinedDownloadUrl).length, 0);
  harness.fireLongTimer(60_000); // current pageshow generation owns the lease
  assert.equal(revoked.filter((url) => url === combinedDownloadUrl).length, 1);
  const combinedSchedulesAfterRevoke = harness.getLongTimerScheduleAttempts();
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.dispatchEvent(new window.Event('pageshow'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.dispatchEvent(new window.Event('pageshow'));
  assert.equal(harness.getLongTimerScheduleAttempts(), combinedSchedulesAfterRevoke,
    'post-revoke lifecycle retries only remove listeners and never schedule');
  assert.equal(revoked.filter((url) => url === combinedDownloadUrl).length, 1);
  assert.ok(!revoked.includes(soundtrackUrl), 'combined cleanup never revokes borrowed audio');
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(renderCalls[11].result.videoUrl), 'A→B→A independently releases the preview');
  assert.equal(revoked.filter((url) => url === combinedDownloadUrl).length, 1, 'project changes cannot revoke a completed handoff twice');
  await act(async () => { combinedRoot.unmount(); });


  // Actual React share/download path: pagehide fires synchronously inside
  // setTimeout before its ID returns. The invalid ID must not become owner.
  const reentrantRootNode = window.document.createElement('div');
  window.document.body.appendChild(reentrantRootNode);
  const reentrantRoot = createRoot(reentrantRootNode);
  await act(async () => { reentrantRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 13);
  await settleRender(12);
  assert.equal(renderCalls[12].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  harness.reenterOnNextLongTimer('pagehide');
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const reentrantDownloadUrl = anchorHandoffs.at(-1).href;
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'synchronous pagehide invalidates the in-flight timer reservation');
  window.dispatchEvent(new window.Event('pageshow'));
  const reentrantCurrentTimer = harness.getActiveLongTimer(60_000);
  assert.ok(reentrantCurrentTimer, 'pageshow creates exactly one current timer');
  harness.advanceTime(59_999);
  assert.ok(!revoked.includes(reentrantDownloadUrl));
  harness.advanceTime(1);
  reentrantCurrentTimer.callback();
  assert.equal(revoked.filter((url) => url === reentrantDownloadUrl).length, 1);
  assert.ok(!revoked.includes(soundtrackUrl));
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(renderCalls[12].result.videoUrl));
  assert.ok(!revoked.includes(soundtrackUrl));
  await act(async () => { reentrantRoot.unmount(); });


  // Actual React download: synchronous pagehide/pageshow occurs while the
  // lease callback reads visibilityState; its old generation cannot re-arm.
  const callbackRaceRootNode = window.document.createElement('div');
  window.document.body.appendChild(callbackRaceRootNode);
  const callbackRaceRoot = createRoot(callbackRaceRootNode);
  await act(async () => { callbackRaceRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 14);
  await settleRender(13);
  assert.equal(renderCalls[13].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const callbackRaceUrl = anchorHandoffs.at(-1).href;
  const callbackRaceTimer = harness.getActiveLongTimer(60_000);
  assert.ok(callbackRaceTimer);
  const callbackVisibilityDescriptor = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  let callbackReentered = false;
  Object.defineProperty(window.document, 'visibilityState', {
    configurable: true,
    get() {
      if (!callbackReentered) {
        callbackReentered = true;
        window.dispatchEvent(new window.Event('pagehide'));
        Object.defineProperty(window.document, 'visibilityState', { configurable: true, writable: true, value: 'visible' });
        window.dispatchEvent(new window.Event('pageshow'));
      }
      return 'visible';
    },
  });
  harness.advanceTime(5_000);
  callbackRaceTimer.callback();
  const callbackRaceCurrent = harness.getActiveLongTimer(55_000);
  assert.ok(callbackRaceCurrent, 'reentrant pageshow owns the 55 seconds still remaining');
  callbackRaceTimer.callback();
  assert.equal(harness.getActiveLongTimer(55_000), callbackRaceCurrent,
    'old callback cannot replace the timer installed by nested pageshow');
  assert.equal(revoked.filter((url) => url === callbackRaceUrl).length, 0,
    'nested lifecycle transition does not prematurely release the download URL');
  harness.advanceTime(54_999);
  assert.equal(revoked.filter((url) => url === callbackRaceUrl).length, 0);
  harness.advanceTime(1);
  callbackRaceCurrent.callback();
  assert.equal(revoked.filter((url) => url === callbackRaceUrl).length, 1);
  if (callbackVisibilityDescriptor) Object.defineProperty(window.document, 'visibilityState', callbackVisibilityDescriptor);
  else delete window.document.visibilityState;
  assert.ok(!revoked.includes(soundtrackUrl));
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(renderCalls[13].result.videoUrl));
  assert.ok(!revoked.includes(soundtrackUrl));
  await act(async () => { callbackRaceRoot.unmount(); });


  // Real React share/download path: URL revocation synchronously dispatches
  // lifecycle events and stale callbacks, then throws after its side effect.
  const revokeRaceRootNode = window.document.createElement('div');
  window.document.body.appendChild(revokeRaceRootNode);
  const revokeRaceRoot = createRoot(revokeRaceRootNode);
  await act(async () => { revokeRaceRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 15);
  await settleRender(14);
  assert.equal(renderCalls[14].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const revokeRaceUrl = anchorHandoffs.at(-1).href;
  const revokeRacePreview = renderCalls[14].result.videoUrl;
  const revokeRaceTimer = harness.getActiveLongTimer(60_000);
  assert.ok(revokeRaceTimer);
  const revokeOriginal = URL.revokeObjectURL;
  let targetRevokeCalls = 0;
  URL.revokeObjectURL = (url) => {
    if (url === revokeRaceUrl) {
      targetRevokeCalls += 1;
      window.document.dispatchEvent(new window.Event('visibilitychange'));
      window.dispatchEvent(new window.Event('pagehide'));
      window.dispatchEvent(new window.Event('pageshow'));
      revokeRaceTimer.callback();
      revokeOriginal(url);
      throw new Error('synthetic revoke failure after host-side release');
    }
    return revokeOriginal(url);
  };
  harness.failNextRemoveEventListener('document', 'visibilitychange', 2);
  harness.failNextRemoveEventListener('window', 'pageshow', 2);
  harness.failNextRemoveEventListener('window', 'pagehide', 2);
  const revokeSchedulesBefore = harness.getLongTimerScheduleAttempts();
  harness.advanceTime(60_000);
  revokeRaceTimer.callback();
  assert.equal(targetRevokeCalls, 1, 'actual download lease invokes URL revocation once');
  assert.equal(harness.getLongTimerScheduleAttempts(), revokeSchedulesBefore,
    'synchronous terminal lifecycle dispatch cannot create a new timer');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.dispatchEvent(new window.Event('pageshow'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getLongTimerScheduleAttempts(), revokeSchedulesBefore,
    'post-revoke listener retries never schedule');
  assert.equal(targetRevokeCalls, 1);
  assert.equal(revoked.filter((url) => url === revokeRaceUrl).length, 1,
    'host-side release followed by a throw is still one exact URL revocation');
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 0,
    're-entrant terminal cleanup eventually removes the visibility listener');
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0);
  assert.ok(!revoked.includes(revokeRacePreview), 'download lease never revokes the separate React preview');
  assert.ok(!revoked.includes(soundtrackUrl), 'download lease never revokes borrowed soundtrack');
  URL.revokeObjectURL = revokeOriginal;
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(revokeRacePreview), 'A→B→A releases the React preview independently');
  assert.ok(!revoked.includes(soundtrackUrl));
  await act(async () => { revokeRaceRoot.unmount(); });



  // Actual React download: addEventListener re-enters before attachment,
  // starts the real lease timer, and that timer expires while registration is
  // still on the stack. The host then attaches and throws; deferred cleanup
  // must remove that late attachment without touching preview/audio ownership.
  const addReentryRootNode = window.document.createElement('div');
  window.document.body.appendChild(addReentryRootNode);
  const addReentryRoot = createRoot(addReentryRootNode);
  await act(async () => { addReentryRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 16);
  await settleRender(15);
  assert.equal(renderCalls[15].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const pageshowAddsBefore = harness.getListenerAddAttempts('window', 'pageshow');
  const pagehideAddsBefore = harness.getListenerAddAttempts('window', 'pagehide');
  const handoffsBeforeAddRace = anchorHandoffs.length;
  harness.reenterOnNextAddEventListener('window', 'pagehide',
    ['visibilitychange', 'pagehide', 'pageshow', 'fire:60000'], 'before');
  harness.failNextAddEventListener('window', 'pagehide', 'after');
  harness.failNextRemoveEventListener('window', 'pagehide', 1);
  const pagehideRemoveBeforeAddRetry = harness.getRemoveAttempts('window', 'pagehide');
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(anchorHandoffs.length, handoffsBeforeAddRace + 1);
  const actualAddReentryUrl = anchorHandoffs.at(-1).href;
  assert.equal(revoked.filter((url) => url === actualAddReentryUrl).length, 1,
    'nested timer expiry revokes the actual download URL exactly once');
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 0,
    'previously attached listener is removed after terminal re-entry');
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 1,
    'failed deferred removal keeps the attached listener available for retry');
  assert.equal(harness.getListenerAddAttempts('window', 'pageshow'), pageshowAddsBefore + 1);
  assert.equal(harness.getListenerAddAttempts('window', 'pagehide'), pagehideAddsBefore + 1);
  window.dispatchEvent(new window.Event('pagehide'));
  assert.equal(harness.getRemoveAttempts('window', 'pagehide') - pagehideRemoveBeforeAddRetry, 2);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0,
    'later terminal event retries and completes deferred cleanup');
  assert.ok(!revoked.includes(renderCalls[15].result.videoUrl), 'download lease leaves React preview independently owned');
  assert.ok(!revoked.includes(soundtrackUrl), 'download lease leaves borrowed soundtrack untouched');
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(renderCalls[15].result.videoUrl), 'A→B→A releases preview separately');
  assert.ok(!revoked.includes(soundtrackUrl));
  await act(async () => { addReentryRoot.unmount(); });

  // Actual React download: removeEventListener dispatches nested lifecycle
  // events synchronously; mixed success/failure retains only failed listeners.
  const removeReentryRootNode = window.document.createElement('div');
  window.document.body.appendChild(removeReentryRootNode);
  const removeReentryRoot = createRoot(removeReentryRootNode);
  await act(async () => { removeReentryRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 17);
  await settleRender(16);
  assert.equal(renderCalls[16].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const removeReentryDownloadUrl = anchorHandoffs.at(-1).href;
  const removeReentryPreviewUrl = renderCalls[16].result.videoUrl;
  harness.reenterOnNextRemoveEventListener('document', 'visibilitychange',
    ['visibilitychange', 'pagehide', 'pageshow', 'visibilitychange']);
  harness.failNextRemoveEventListener('document', 'visibilitychange', 2);
  harness.failNextRemoveEventListener('window', 'pagehide', 1);
  const scheduleCountBeforeRemoveRace = harness.getLongTimerScheduleAttempts();
  const visibilityRemoveBefore = harness.getRemoveAttempts('document', 'visibilitychange');
  const showRemoveBefore = harness.getRemoveAttempts('window', 'pageshow');
  const hideRemoveBefore = harness.getRemoveAttempts('window', 'pagehide');
  harness.fireLongTimer(60_000);
  assert.equal(revoked.filter((url) => url === removeReentryDownloadUrl).length, 1);
  assert.equal(harness.getRemoveAttempts('window', 'pageshow') - showRemoveBefore, 1,
    'successful pageshow listener removal is not repeated');
  assert.equal(harness.getRemoveAttempts('document', 'visibilitychange') - visibilityRemoveBefore, 2,
    'deferred retry runs once after the nested lifecycle events');
  assert.equal(harness.getRemoveAttempts('window', 'pagehide') - hideRemoveBefore, 2);
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 1);
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0);
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getRemoveAttempts('document', 'visibilitychange') - visibilityRemoveBefore, 3);
  assert.equal(harness.getRemoveAttempts('window', 'pageshow') - showRemoveBefore, 1);
  assert.equal(harness.getRemoveAttempts('window', 'pagehide') - hideRemoveBefore, 2);
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0);
  assert.equal(harness.getLongTimerScheduleAttempts(), scheduleCountBeforeRemoveRace,
    'nested cleanup and retries cannot schedule another timer');
  assert.equal(revoked.filter((url) => url === removeReentryDownloadUrl).length, 1);
  assert.ok(!revoked.includes(removeReentryPreviewUrl), 'download lease does not own React preview');
  assert.ok(!revoked.includes(soundtrackUrl), 'borrowed audio remains untouched');
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(removeReentryPreviewUrl), 'A→B→A releases preview separately');
  assert.equal(revoked.filter((url) => url === removeReentryDownloadUrl).length, 1, 'project lifecycle cannot revoke a completed handoff twice');
  assert.ok(!revoked.includes(soundtrackUrl));
  await act(async () => { removeReentryRoot.unmount(); });


  // Actual React share/download path: visibilityState throws, then re-enters
  // multiple lifecycle events while the final pagehide listener is registering.
  // Timer expiry occurs before host return/late attachment; repeated removals
  // retry without duplicate registration, timer resurrection or URL ownership leaks.
  const nestedVisibilityRootNode = window.document.createElement('div');
  window.document.body.appendChild(nestedVisibilityRootNode);
  const nestedVisibilityRoot = createRoot(nestedVisibilityRootNode);
  await act(async () => { nestedVisibilityRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 18);
  await settleRender(17);
  assert.equal(renderCalls[17].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  // Drain any earlier handoff leases so the nested fire:60000 event targets
  // only the lease created by the re-entrant registration below.
  while (harness.getActiveLongTimer(60_000)) harness.fireLongTimer(60_000);
  const nestedVisibilityPreview = renderCalls[17].result.videoUrl;
  const nestedVisibilityAudio = soundtrackUrl;
  const registrationVisibilityDescriptorForNestedLease = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  let visibilityReads = 0;
  let visibilityNested = false;
  Object.defineProperty(window.document, 'visibilityState', {
    configurable: true,
    get() {
      visibilityReads += 1;
      if (visibilityReads === 1) throw new Error('synthetic visibilityState getter failure');
      if (!visibilityNested) {
        visibilityNested = true;
        window.dispatchEvent(new window.Event('pagehide'));
        window.dispatchEvent(new window.Event('pageshow'));
        window.document.dispatchEvent(new window.Event('visibilitychange'));
      }
      return 'visible';
    },
  });
  const addCountsBeforeNested = {
    visibility: harness.getListenerAddAttempts('document', 'visibilitychange'),
    show: harness.getListenerAddAttempts('window', 'pageshow'),
    hide: harness.getListenerAddAttempts('window', 'pagehide'),
  };
  const schedulesBeforeNested = harness.getLongTimerScheduleAttempts();
  const handoffsBeforeNested = anchorHandoffs.length;
  harness.reenterOnNextAddEventListener('window', 'pagehide',
    ['visibilitychange', 'pagehide', 'pageshow', 'visibilitychange', 'fire:60000'], 'before');
  harness.failNextAddEventListener('window', 'pagehide', 'after');
  harness.failNextRemoveEventListener('window', 'pagehide', 2);
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const nestedVisibilityDownload = anchorHandoffs.at(-1).href;
  assert.equal(anchorHandoffs.length, handoffsBeforeNested + 1);
  assert.equal(visibilityNested, true, 'visibility getter re-entered nested lifecycle events');
  assert.equal(harness.getListenerAddAttempts('document', 'visibilitychange') - addCountsBeforeNested.visibility, 1);
  assert.equal(harness.getListenerAddAttempts('window', 'pageshow') - addCountsBeforeNested.show, 1);
  assert.equal(harness.getListenerAddAttempts('window', 'pagehide') - addCountsBeforeNested.hide, 1,
    'late final registration is attempted only once');
  assert.equal(revoked.filter((url) => url === nestedVisibilityDownload).length, 1,
    'real React download URL is revoked exactly once on nested terminal expiry');
  assert.equal(harness.getLongTimerScheduleAttempts(), schedulesBeforeNested + 1,
    'only one lease timer is scheduled despite nested getter observations');
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 1,
    'late pagehide attachment remains only while removals fail');
  const nestedPagehideRemoveBefore = harness.getRemoveAttempts('window', 'pagehide');
  window.dispatchEvent(new window.Event('pagehide'));
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 1,
    'first terminal retry may still fail');
  window.dispatchEvent(new window.Event('pagehide'));
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0,
    'second terminal retry removes late attachment');
  assert.equal(harness.getRemoveAttempts('window', 'pagehide') - nestedPagehideRemoveBefore, 2);
  assert.equal(harness.getLongTimerScheduleAttempts(), schedulesBeforeNested + 1,
    'post-revoke retries never schedule another timer');
  assert.equal(revoked.filter((url) => url === nestedVisibilityDownload).length, 1);
  assert.ok(!revoked.includes(nestedVisibilityPreview), 'download lease does not own React preview');
  assert.ok(!revoked.includes(nestedVisibilityAudio), 'borrowed soundtrack remains outside lease ownership');
  if (registrationVisibilityDescriptorForNestedLease) Object.defineProperty(window.document, 'visibilityState', registrationVisibilityDescriptorForNestedLease);
  else delete window.document.visibilityState;
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(nestedVisibilityPreview), 'A→B→A releases preview independently');
  assert.ok(!revoked.includes(nestedVisibilityAudio));
  await act(async () => { nestedVisibilityRoot.unmount(); });


  // Actual React download: injected Date.now synchronously re-enters pagehide
  // and pageshow while the lease reserves its initial timer. The reservation
  // is invalidated before the nested resume, leaving exactly one active timer.
  while (harness.getActiveLongTimer(60_000)) harness.fireLongTimer(60_000);
  const clockReentryRootNode = window.document.createElement('div');
  window.document.body.appendChild(clockReentryRootNode);
  const clockReentryRoot = createRoot(clockReentryRootNode);
  await act(async () => { clockReentryRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 19);
  await settleRender(18);
  assert.equal(renderCalls[18].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const dateNowOriginal = Date.now;
  const pagehideAddsBeforeClock = harness.getListenerAddAttempts('window', 'pagehide');
  let clockDidReenter = false;
  Date.now = () => {
    if (!clockDidReenter &&
        harness.getListenerAddAttempts('window', 'pagehide') > pagehideAddsBeforeClock) {
      clockDidReenter = true;
      window.dispatchEvent(new window.Event('pagehide'));
      window.dispatchEvent(new window.Event('pageshow'));
    }
    return dateNowOriginal();
  };
  try {
    await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  } finally {
    Date.now = dateNowOriginal;
  }
  assert.equal(clockDidReenter, true);
  const clockReentryDownload = anchorHandoffs.at(-1).href;
  const clockReentryPreview = renderCalls[18].result.videoUrl;
  const oldClockTimer = harness.getActiveLongTimer(60_000);
  assert.ok(oldClockTimer);
  const clearTimeoutOriginal = window.clearTimeout;
  let clearDidReenter = false;
  window.clearTimeout = (id) => {
    if (!clearDidReenter) {
      clearDidReenter = true;
      window.dispatchEvent(new window.Event('pagehide'));
      window.dispatchEvent(new window.Event('pageshow'));
      throw new Error('synthetic reentrant clearTimeout failure');
    }
    return clearTimeoutOriginal(id);
  };
  try {
    window.dispatchEvent(new window.Event('pagehide'));
  } finally {
    window.clearTimeout = clearTimeoutOriginal;
  }
  assert.equal(clearDidReenter, true);
  oldClockTimer.callback();
  const resumedClockTimer = harness.getActiveLongTimer(60_000);
  assert.ok(resumedClockTimer);
  assert.notEqual(resumedClockTimer, oldClockTimer,
    'nested pageshow resumes with a distinct timer after clearTimeout failure');
  oldClockTimer.callback();
  assert.equal(harness.getActiveLongTimer(60_000), resumedClockTimer,
    'stale callback cannot replace the timer resumed by nested pageshow');
  harness.advanceTime(60_000);
  resumedClockTimer.callback();
  assert.equal(revoked.filter((url) => url === clockReentryDownload).length, 1);
  assert.ok(!revoked.includes(clockReentryPreview), 'clock re-entry never releases the React preview');
  assert.ok(!revoked.includes(soundtrackUrl), 'clock re-entry never releases borrowed soundtrack');
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(clockReentryPreview), 'A→B→A still releases preview independently');
  assert.ok(!revoked.includes(soundtrackUrl));
  await act(async () => { clockReentryRoot.unmount(); });

  // Actual React download: a visibilityState getter throws after dispatching
  // nested pagehide/pageshow from the real lease timer callback. The deferred
  // resume must install one fresh owner rather than strand the download URL.
  while (harness.getActiveLongTimer(60_000)) harness.fireLongTimer(60_000);
  const visibilityCallbackRootNode = window.document.createElement('div');
  window.document.body.appendChild(visibilityCallbackRootNode);
  const visibilityCallbackRoot = createRoot(visibilityCallbackRootNode);
  await act(async () => { visibilityCallbackRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 20);
  await settleRender(19);
  assert.equal(renderCalls[19].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const visibilityCallbackDownload = anchorHandoffs.at(-1).href;
  const visibilityCallbackPreview = renderCalls[19].result.videoUrl;
  const leaseTimerVisibilityDescriptor = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  let visibilityCallbackReads = 0;
  let visibilityCallbackNested = false;
  Object.defineProperty(window.document, 'visibilityState', {
    configurable: true,
    get() {
      visibilityCallbackReads += 1;
      if (!visibilityCallbackNested) {
        visibilityCallbackNested = true;
        window.dispatchEvent(new window.Event('pagehide'));
        window.dispatchEvent(new window.Event('pageshow'));
        throw new Error('synthetic callback visibilityState getter failure');
      }
      return 'visible';
    },
  });
  const visibilityCallbackSchedules = harness.getLongTimerScheduleAttempts();
  harness.fireLongTimer(60_000, 0);
  assert.equal(visibilityCallbackNested, true);
  assert.equal(visibilityCallbackReads, 1,
    'pageshow resumes after the getter unwinds without a recursive host read');
  assert.equal(harness.getLongTimerScheduleAttempts(), visibilityCallbackSchedules + 1,
    're-entrant callback getter installs exactly one resumed timer');
  const visibilityCallbackResumed = harness.getActiveLongTimer(60_000);
  assert.ok(visibilityCallbackResumed);
  assert.equal(revoked.includes(visibilityCallbackDownload), false,
    'unknown callback visibility does not revoke the still-live download');
  if (leaseTimerVisibilityDescriptor) Object.defineProperty(window.document, 'visibilityState', leaseTimerVisibilityDescriptor);
  else delete window.document.visibilityState;
  harness.advanceTime(60_000);
  visibilityCallbackResumed.callback();
  assert.equal(revoked.filter((url) => url === visibilityCallbackDownload).length, 1,
    'resumed real React download lease revokes exactly once');
  assert.ok(!revoked.includes(visibilityCallbackPreview),
    'download lease never releases the independent React preview');
  assert.ok(!revoked.includes(soundtrackUrl), 'download lease never releases borrowed soundtrack');
  await selectProject('project-b');
  await selectProject('project-a');
  assert.ok(revoked.includes(visibilityCallbackPreview), 'A→B→A still releases preview independently');
  assert.ok(!revoked.includes(soundtrackUrl));
  await act(async () => { visibilityCallbackRoot.unmount(); });


  // Actual React download: Date.now throws from the timer callback after
  // pagehide/pageshow re-entry. A second callback then observes the hostile
  // visibility getter's pagehide → pageshow → pagehide sequence and repeated
  // visibilitychange. A later pageshow resumes one timer; React unmount must
  // not cancel the independently owned download URL.
  while (harness.getActiveLongTimer(60_000)) harness.fireLongTimer(60_000);
  const dateNowUnmountNode = window.document.createElement('div');
  window.document.body.appendChild(dateNowUnmountNode);
  const dateNowUnmountRoot = createRoot(dateNowUnmountNode);
  await act(async () => { dateNowUnmountRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 21);
  await settleRender(20);
  assert.equal(renderCalls[20].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const dateNowUnmountDownload = anchorHandoffs.at(-1).href;
  const dateNowUnmountPreview = renderCalls[20].result.videoUrl;
  const dateNowUnmountTimer = harness.getActiveLongTimer(60_000);
  assert.ok(dateNowUnmountTimer);
  const dateNowHarnessClock = Date.now;
  let dateNowReentered = false;
  Date.now = () => {
    if (!dateNowReentered) {
      dateNowReentered = true;
      window.dispatchEvent(new window.Event('pagehide'));
      window.dispatchEvent(new window.Event('pageshow'));
      throw new Error('synthetic Date.now timer callback failure');
    }
    return dateNowHarnessClock();
  };
  try {
    harness.fireLongTimer(60_000);
  } finally {
    Date.now = dateNowHarnessClock;
  }
  assert.equal(dateNowReentered, true);
  const afterDateNowResume = harness.getActiveLongTimer(60_000);
  assert.ok(afterDateNowResume, 'Date.now throw after pageshow leaves one resumed lease timer');
  assert.notEqual(afterDateNowResume, dateNowUnmountTimer);
  dateNowUnmountTimer.callback();
  assert.equal(harness.getActiveLongTimer(60_000), afterDateNowResume,
    'stale Date.now callback cannot replace the resumed owner');

  const visibilityDescriptorForStorm = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  let getterStormEntered = false;
  Object.defineProperty(window.document, 'visibilityState', {
    configurable: true,
    get() {
      if (!getterStormEntered) {
        getterStormEntered = true;
        window.dispatchEvent(new window.Event('pagehide'));
        window.dispatchEvent(new window.Event('pageshow'));
        window.dispatchEvent(new window.Event('pagehide'));
        window.document.dispatchEvent(new window.Event('visibilitychange'));
        window.document.dispatchEvent(new window.Event('visibilitychange'));
      }
      return 'visible';
    },
  });
  harness.fireLongTimer(60_000, 0);
  assert.equal(getterStormEntered, true);
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'final pagehide during visibility getter leaves no reserved or active timer');
  assert.equal(revoked.filter((url) => url === dateNowUnmountDownload).length, 0,
    'hidden final state does not prematurely revoke the download');
  if (visibilityDescriptorForStorm) Object.defineProperty(window.document, 'visibilityState', visibilityDescriptorForStorm);
  else Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'visible' });
  Object.defineProperty(window.document, 'visibilityState', {
    configurable: true, enumerable: true, writable: true, value: 'visible',
  });
  window.dispatchEvent(new window.Event('pageshow'));
  const afterGetterResume = harness.getActiveLongTimer(60_000);
  assert.ok(afterGetterResume, 'later pageshow resumes the actual React download');
  const schedulesAfterGetterResume = harness.getLongTimerScheduleAttempts();
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getActiveLongTimer(60_000), afterGetterResume,
    'repeated visible events do not replace the active timer');
  assert.equal(harness.getLongTimerScheduleAttempts(), schedulesAfterGetterResume,
    'repeated visibilitychange does not reserve duplicate timers');
  await act(async () => { dateNowUnmountRoot.unmount(); });
  assert.ok(revoked.includes(dateNowUnmountPreview),
    'React unmount releases its preview independently of the download lease');
  assert.equal(revoked.filter((url) => url === dateNowUnmountDownload).length, 0,
    'React unmount does not revoke the active download handoff');
  assert.ok(!revoked.includes(soundtrackUrl), 'React unmount never revokes borrowed soundtrack');
  harness.advanceTime(60_000);
  afterGetterResume.callback();
  assert.equal(revoked.filter((url) => url === dateNowUnmountDownload).length, 1,
    'resumed download URL is revoked exactly once after React unmount');
  afterGetterResume.callback();
  assert.equal(revoked.filter((url) => url === dateNowUnmountDownload).length, 1,
    'duplicate callback after unmount cannot revoke the URL twice');
  assert.ok(!revoked.includes(soundtrackUrl));

  // Two real Blob-download handoffs may coexist. The older lease expires
  // inside the newer lease's pagehide clearTimeout host call. Host cleanup
  // failures, stale callbacks and React unmount/remount must remain isolated.
  const concurrentRootNode = window.document.createElement('div');
  window.document.body.appendChild(concurrentRootNode);
  const concurrentRoot = createRoot(concurrentRootNode);
  await act(async () => { concurrentRoot.render(renderView()); await tick(); });
  const concurrentOptions = {
    blob: firstResult.blob,
    mimeType: firstResult.mimeType,
    containerVerified: true,
    videoDecodeVerified: true,
    skipNativeShare: true,
  };
  // Simulate A reporting its deadline inside the host call that pauses B.
  // Its nested clock read must not charge B with the same elapsed time.
  await shareOrDownloadVideo({ ...concurrentOptions, fileName: 'Concurrent-B' });
  harness.advanceTime(30_000);
  await shareOrDownloadVideo({ ...concurrentOptions, fileName: 'Concurrent-A' });
  const concurrentUrls = anchorHandoffs.slice(-2).map((handoff) => handoff.href);
  assert.equal(new Set(concurrentUrls).size, 2, 'two handoffs receive independent Blob URLs');
  assert.ok(concurrentUrls.every((url) => url.startsWith('blob:')));
  const concurrentTimers = harness.longTimers.filter((timer) =>
    timer.delay === 60_000 && !timer.cleared && !timer.fired);
  assert.equal(concurrentTimers.length, 2, 'two simultaneous downloads retain two independent timers');
  const [leaseTimerB, leaseTimerA] = concurrentTimers;
  const originalClearForConcurrent = window.clearTimeout;
  let clearReentered = false;
  window.clearTimeout = (id) => {
    if (!clearReentered && id === leaseTimerB.id) {
      clearReentered = true;
      const now = Date.now;
      Date.now = () => now() + 60_000;
      try { leaseTimerA.callback(); }
      finally { Date.now = now; }
      throw new Error('synthetic clearTimeout failure after other lease expiry');
    }
    return originalClearForConcurrent(id);
  };
  const originalRemoveForConcurrent = window.removeEventListener;
  let failedPageShowRemovals = 3;
  window.removeEventListener = function(type, listener, options) {
    if (type === 'pageshow' && failedPageShowRemovals > 0) {
      failedPageShowRemovals -= 1;
      throw new Error('synthetic removeEventListener failure');
    }
    return originalRemoveForConcurrent.call(this, type, listener, options);
  };
  try {
    window.dispatchEvent(new window.Event('pagehide'));
  } finally {
    window.clearTimeout = originalClearForConcurrent;
  }
  assert.equal(clearReentered, true,
    'first lease timer expires during second lease clearTimeout');
  assert.equal(revoked.filter((url) => url === concurrentUrls[1]).length, 1,
    'expired lease A revokes only its own URL during lease B pagehide');
  assert.equal(revoked.filter((url) => url === concurrentUrls[0]).length, 0,
    'lease A expiry does not revoke lease B');
  assert.equal(leaseTimerB.cleared, false,
    'failed clearTimeout leaves the old physical timer pending');
  assert.equal(leaseTimerB.fired, false,
    'the pending old timer has not fired during the failed clear');
  window.dispatchEvent(new window.Event('pageshow'));
  leaseTimerB.callback();
  const resumedLeaseB = harness.getActiveLongTimer(30_000);
  assert.ok(resumedLeaseB, 'lease B resumes with only its remaining active time');
  leaseTimerB.callback();
  leaseTimerB.callback();
  assert.equal(harness.getActiveLongTimer(30_000), resumedLeaseB,
    'stale and duplicate callbacks from lease B cannot replace its resumed timer');
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('pageshow'));
  assert.equal(failedPageShowRemovals, 0);
  window.dispatchEvent(new window.Event('pageshow'));
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 1,
    'retryable failed cleanup removes lease A listener while lease B remains subscribed');
  assert.ok(!revoked.includes(concurrentUrls[0]),
    'failed listener removals and lease A cleanup do not revoke lease B');
  window.removeEventListener = originalRemoveForConcurrent;

  await act(async () => { concurrentRoot.unmount(); });
  assert.ok(!revoked.includes(concurrentUrls[0]),
    'React unmount does not revoke the active lease B URL');
  const remountNode = window.document.createElement('div');
  window.document.body.appendChild(remountNode);
  const remountRoot = createRoot(remountNode);
  await act(async () => { remountRoot.render(renderView()); await tick(); });
  assert.ok(!revoked.includes(concurrentUrls[0]),
    'React remount does not take ownership of prior download leases');
  await act(async () => { remountRoot.unmount(); });
  harness.advanceTime(30_000);
  resumedLeaseB.callback();
  assert.equal(revoked.filter((url) => url === concurrentUrls[0]).length, 1,
    'lease B revokes only its own URL after its remaining active time');
  resumedLeaseB.callback();
  leaseTimerA.callback();
  leaseTimerB.callback();
  assert.equal(revoked.filter((url) => concurrentUrls.includes(url)).length, 2,
    'duplicate and stale callbacks cannot revoke either URL twice');
  assert.ok(!revoked.includes(soundtrackUrl), 'concurrent download leases never revoke borrowed audio');

  // Actual React download: removeEventListener dispatches a nested terminal
  // event and throws; URL.revokeObjectURL then dispatches lifecycle events and
  // throws as well. Cleanup must retry after host re-entry, attempt URL release
  // once, and remain independent of React unmount/remount.
  while (harness.getActiveLongTimer(60_000)) harness.fireLongTimer(60_000);
  const revokeReentryNode = window.document.createElement('div');
  window.document.body.appendChild(revokeReentryNode);
  const revokeReentryRoot = createRoot(revokeReentryNode);
  await act(async () => { revokeReentryRoot.render(renderView()); await tick(); });
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 22);
  await settleRender(21);
  assert.equal(renderCalls[21].result.audioPlaybackVerified, false);
  nativeShareMode = 'unavailable';
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  const reentrantRevokeUrl = anchorHandoffs.at(-1).href;
  const reentrantRevokePreview = renderCalls[21].result.videoUrl;
  const reentrantRevokeTimer = harness.getActiveLongTimer(60_000);
  assert.ok(reentrantRevokeTimer);
  const originalRemoveForRevoke = window.removeEventListener;
  let nestedRemovalDispatch = false;
  let pageShowRemovalFailures = 1;
  window.removeEventListener = function(type, listener, options) {
    if (type === 'pageshow' && !nestedRemovalDispatch) {
      nestedRemovalDispatch = true;
      window.dispatchEvent(new window.Event('pageshow'));
      throw new Error('synthetic reentrant removeEventListener failure');
    }
    if (type === 'pagehide' && pageShowRemovalFailures > 0) {
      pageShowRemovalFailures -= 1;
      throw new Error('synthetic pagehide listener removal failure');
    }
    return originalRemoveForRevoke.call(this, type, listener, options);
  };
  const originalRevokeForReentry = URL.revokeObjectURL;
  let reentrantRevokeAttempts = 0;
  URL.revokeObjectURL = (url) => {
    if (url === reentrantRevokeUrl) {
      reentrantRevokeAttempts += 1;
      window.dispatchEvent(new window.Event('pagehide'));
      window.dispatchEvent(new window.Event('pageshow'));
      window.document.dispatchEvent(new window.Event('visibilitychange'));
      throw new Error('synthetic URL.revokeObjectURL failure after lifecycle re-entry');
    }
    return originalRevokeForReentry(url);
  };
  try {
    harness.advanceTime(60_000);
    reentrantRevokeTimer.callback();
  } finally {
    window.removeEventListener = originalRemoveForRevoke;
    URL.revokeObjectURL = originalRevokeForReentry;
  }
  assert.equal(nestedRemovalDispatch, true,
    'listener removal host callback synchronously dispatched pageshow');
  assert.equal(reentrantRevokeAttempts, 1,
    'throwing URL.revokeObjectURL is attempted exactly once');
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'revocation and nested events leave no active timer');
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 0,
    're-entrant visibility listener cleanup completes');
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0,
    're-entrant pageshow listener cleanup completes');
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0,
    'failed pagehide removal is retried by nested terminal dispatch');
  const schedulesAfterRevoke = harness.getLongTimerScheduleAttempts();
  reentrantRevokeTimer.callback();
  window.dispatchEvent(new window.Event('pageshow'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getLongTimerScheduleAttempts(), schedulesAfterRevoke,
    'late callbacks and post-revoke events cannot schedule another timer');
  assert.equal(reentrantRevokeAttempts, 1,
    'late callback cannot retry URL revocation after the host throws');
  await act(async () => { revokeReentryRoot.unmount(); });
  assert.ok(revoked.includes(reentrantRevokePreview),
    'React unmount still releases the independent preview');
  assert.ok(!revoked.includes(soundtrackUrl),
    're-entrant download cleanup never releases borrowed soundtrack');
  const revokeRemountNode = window.document.createElement('div');
  window.document.body.appendChild(revokeRemountNode);
  const revokeRemountRoot = createRoot(revokeRemountNode);
  await act(async () => { revokeRemountRoot.render(renderView()); await tick(); });
  await act(async () => { revokeRemountRoot.unmount(); });
  assert.equal(reentrantRevokeAttempts, 1,
    'React remount does not acquire or retry the prior download URL');

  // Two real React-created Blob handoffs share the browser window but own
  // separate lease timers and URLs. Revoking A dispatches pagehide/pageshow/
  // visibilitychange synchronously; B expires inside that host callback.
  const nestedLeaseOptions = { ...concurrentOptions, skipNativeShare: true };
  await shareOrDownloadVideo({ ...nestedLeaseOptions, fileName: 'Nested-Lease-B' });
  harness.advanceTime(30_000);
  await shareOrDownloadVideo({ ...nestedLeaseOptions, fileName: 'Nested-Lease-A' });
  const nestedLeaseUrls = anchorHandoffs.slice(-2).map((handoff) => handoff.href);
  assert.equal(new Set(nestedLeaseUrls).size, 2);
  const nestedLeaseTimers = harness.longTimers.filter((timer) =>
    timer.delay === 60_000 && !timer.cleared && !timer.fired);
  assert.equal(nestedLeaseTimers.length, 2,
    'both concurrent React handoffs own an independent active timer');
  const [nestedTimerB, nestedTimerA] = nestedLeaseTimers;
  const originalNowForNested = Date.now;
  const originalRevokeForNested = URL.revokeObjectURL;
  const nestedRevokeAttempts = [];
  const nestedNow = originalNowForNested();
  Date.now = () => nestedNow + 60_000;
  URL.revokeObjectURL = (url) => {
    if (nestedLeaseUrls.includes(url)) {
      nestedRevokeAttempts.push(url);
      if (url === nestedLeaseUrls[1]) {
        window.dispatchEvent(new window.Event('pagehide'));
        window.dispatchEvent(new window.Event('pageshow'));
        window.document.dispatchEvent(new window.Event('visibilitychange'));
        throw new Error('synthetic owner A revoke failure after B re-entry');
      }
      return;
    }
    return originalRevokeForNested(url);
  };
  try {
    nestedTimerA.callback();
  } finally {
    Date.now = originalNowForNested;
    URL.revokeObjectURL = originalRevokeForNested;
  }
  assert.deepEqual(nestedRevokeAttempts, [nestedLeaseUrls[1], nestedLeaseUrls[0]],
    'A revoke failure does not block B exact-once release during nested lifecycle events');
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'both independent leases leave no active or replacement timer');
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0);
  const nestedSchedulesAfterRelease = harness.getLongTimerScheduleAttempts();
  nestedTimerA.callback();
  nestedTimerB.callback();
  nestedTimerB.callback();
  window.dispatchEvent(new window.Event('pageshow'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getLongTimerScheduleAttempts(), nestedSchedulesAfterRelease,
    'late and duplicate callbacks cannot recreate either released lease timer');
  assert.deepEqual(nestedRevokeAttempts, [nestedLeaseUrls[1], nestedLeaseUrls[0]],
    'late callbacks never retry either URL release');
  const nestedUnmountNode = window.document.createElement('div');
  window.document.body.appendChild(nestedUnmountNode);
  const nestedUnmountRoot = createRoot(nestedUnmountNode);
  await act(async () => { nestedUnmountRoot.render(renderView()); await tick(); });
  await act(async () => { nestedUnmountRoot.unmount(); });
  const nestedRemountNode = window.document.createElement('div');
  window.document.body.appendChild(nestedRemountNode);
  const nestedRemountRoot = createRoot(nestedRemountNode);
  await act(async () => { nestedRemountRoot.render(renderView()); await tick(); });
  await act(async () => { nestedRemountRoot.unmount(); });
  assert.deepEqual(nestedRevokeAttempts, [nestedLeaseUrls[1], nestedLeaseUrls[0]],
    'React unmount/remount does not acquire or retry either prior download lease');
  assert.ok(!revoked.includes(soundtrackUrl),
    'nested concurrent lease release never revokes borrowed soundtrack');

  // Persistent host failures on lease A must not cancel lease B. A's
  // clearTimeout failure leaves its original timer id as an ownership barrier;
  // the stale callback retires it before one replacement timer is scheduled.
  const persistentLeaseNode = window.document.createElement('div');
  window.document.body.appendChild(persistentLeaseNode);
  const persistentLeaseRoot = createRoot(persistentLeaseNode);
  await act(async () => { persistentLeaseRoot.render(renderView()); await tick(); });
  await shareOrDownloadVideo({ ...concurrentOptions, fileName: 'Persistent-Host-B' });
  harness.advanceTime(30_000);
  const capturedLeaseAListeners = new Set();
  const originalWindowAddForPersistent = window.addEventListener;
  const originalDocumentAddForPersistent = window.document.addEventListener;
  let captureLeaseAListeners = true;
  window.addEventListener = function(type, listener, options) {
    if (captureLeaseAListeners && (type === 'pagehide' || type === 'pageshow')) {
      capturedLeaseAListeners.add(listener);
    }
    return originalWindowAddForPersistent.call(this, type, listener, options);
  };
  window.document.addEventListener = function(type, listener, options) {
    if (captureLeaseAListeners && type === 'visibilitychange') capturedLeaseAListeners.add(listener);
    return originalDocumentAddForPersistent.call(this, type, listener, options);
  };
  await shareOrDownloadVideo({ ...concurrentOptions, fileName: 'Persistent-Host-A' });
  captureLeaseAListeners = false;
  window.addEventListener = originalWindowAddForPersistent;
  window.document.addEventListener = originalDocumentAddForPersistent;
  const persistentLeaseUrls = anchorHandoffs.slice(-2).map((handoff) => handoff.href);
  assert.equal(new Set(persistentLeaseUrls).size, 2);
  const persistentTimers = harness.longTimers.filter((timer) =>
    timer.delay === 60_000 && !timer.cleared && !timer.fired);
  assert.equal(persistentTimers.length, 2);
  const [persistentTimerB, persistentTimerA] = persistentTimers;
  const originalClearForPersistent = window.clearTimeout;
  window.clearTimeout = (id) => {
    if (id === persistentTimerA.id) throw new Error('persistent lease A clearTimeout failure');
    return originalClearForPersistent.call(window, id);
  };
  const originalWindowRemoveForPersistent = window.removeEventListener;
  const originalDocumentRemoveForPersistent = window.document.removeEventListener;
  let persistentAListenerRemovalAttempts = 0;
  window.removeEventListener = function(type, listener, options) {
    if (capturedLeaseAListeners.has(listener)) {
      persistentAListenerRemovalAttempts += 1;
      throw new Error('persistent lease A window listener removal failure');
    }
    return originalWindowRemoveForPersistent.call(this, type, listener, options);
  };
  window.document.removeEventListener = function(type, listener, options) {
    if (capturedLeaseAListeners.has(listener)) {
      persistentAListenerRemovalAttempts += 1;
      throw new Error('persistent lease A document listener removal failure');
    }
    return originalDocumentRemoveForPersistent.call(this, type, listener, options);
  };
  try {
    window.dispatchEvent(new window.Event('pagehide'));
  } finally {
    window.clearTimeout = originalClearForPersistent;
  }
  assert.equal(persistentTimerA.cleared, false,
    'A physical timer remains pending when its host clearTimeout persistently throws');
  assert.equal(persistentTimerB.cleared, true,
    'B successfully cancels its own timer despite A clearTimeout failure');
  window.dispatchEvent(new window.Event('pageshow'));
  const persistentBResumed = harness.getActiveLongTimer(30_000);
  assert.ok(persistentBResumed,
    'B resumes its remaining visible-time lease independently');
  assert.equal(harness.getActiveLongTimer(60_000), persistentTimerA,
    'A does not create a replacement while its uncancelled timer still owns the lease');
  await act(async () => { persistentLeaseRoot.unmount(); });
  assert.ok(!revoked.includes(persistentLeaseUrls[0]),
    'React unmount does not revoke B download URL');
  assert.ok(!revoked.includes(persistentLeaseUrls[1]),
    'React unmount does not revoke A download URL');
  const persistentRemountNode = window.document.createElement('div');
  window.document.body.appendChild(persistentRemountNode);
  const persistentRemountRoot = createRoot(persistentRemountNode);
  await act(async () => { persistentRemountRoot.render(renderView()); await tick(); });
  await act(async () => { persistentRemountRoot.unmount(); });
  harness.fireLongTimer(60_000);
  const persistentAReplacement = harness.getActiveLongTimer(60_000);
  assert.ok(persistentAReplacement);
  assert.notEqual(persistentAReplacement, persistentTimerA,
    'A schedules one replacement only after its old physical callback retires');
  assert.equal(harness.getActiveLongTimer(30_000), persistentBResumed,
    'B keeps its independent resumed timer while A replaces its stale timer');
  harness.fireLongTimer(30_000);
  assert.equal(revoked.filter((url) => url === persistentLeaseUrls[0]).length, 1,
    'B releases its own URL while A replacement timer is still active');
  assert.equal(revoked.filter((url) => url === persistentLeaseUrls[1]).length, 0,
    'B completion cannot release A URL');
  harness.fireLongTimer(60_000);
  assert.equal(revoked.filter((url) => url === persistentLeaseUrls[1]).length, 1,
    'A releases its URL after the replacement active-time interval');
  assert.ok(persistentAListenerRemovalAttempts > 0,
    'A cleanup attempts listener removal despite permanent host failures');
  const attemptsBeforeRetryEvents = persistentAListenerRemovalAttempts;
  window.dispatchEvent(new window.Event('pageshow'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.ok(persistentAListenerRemovalAttempts > attemptsBeforeRetryEvents,
    'post-revoke lifecycle events retry A listener removal without creating timers');
  window.removeEventListener = originalWindowRemoveForPersistent;
  window.document.removeEventListener = originalDocumentRemoveForPersistent;
  window.dispatchEvent(new window.Event('pageshow'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'listener retry after release does not leave a timer');
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0);
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 0);
  persistentTimerA.callback();
  persistentTimerB.callback();
  persistentAReplacement.callback();
  assert.equal(revoked.filter((url) => persistentLeaseUrls.includes(url)).length, 2,
    'stale and duplicate callbacks cannot revoke either persistent-host URL twice');
  assert.ok(!revoked.includes(soundtrackUrl));

  // A's real setTimeout host call synchronously emits lifecycle events
  // before returning its id. clearTimeout for that late id then fails
  // permanently. A must retain the id barrier while B resumes independently.
  const lateIdNode = window.document.createElement('div');
  window.document.body.appendChild(lateIdNode);
  const lateIdRoot = createRoot(lateIdNode);
  await act(async () => { lateIdRoot.render(renderView()); await tick(); });
  await shareOrDownloadVideo({ ...concurrentOptions, fileName: 'Late-Id-B' });
  harness.advanceTime(30_000);
  const lateLeaseAListeners = new Set();
  const originalWindowAddLate = window.addEventListener;
  const originalDocumentAddLate = window.document.addEventListener;
  const originalSetTimeoutLate = window.setTimeout;
  const originalClearTimeoutLate = window.clearTimeout;
  let captureLateLeaseA = true;
  let lateLeaseAId = null;
  let emitDuringLateSetTimeout = true;
  window.addEventListener = function(type, listener, options) {
    if (captureLateLeaseA && (type === 'pagehide' || type === 'pageshow')) lateLeaseAListeners.add(listener);
    return originalWindowAddLate.call(this, type, listener, options);
  };
  window.document.addEventListener = function(type, listener, options) {
    if (captureLateLeaseA && type === 'visibilitychange') lateLeaseAListeners.add(listener);
    return originalDocumentAddLate.call(this, type, listener, options);
  };
  window.setTimeout = function(callback, delay, ...args) {
    if (emitDuringLateSetTimeout && delay === 60_000) {
      emitDuringLateSetTimeout = false;
      window.dispatchEvent(new window.Event('pagehide'));
      window.dispatchEvent(new window.Event('pageshow'));
      window.document.dispatchEvent(new window.Event('visibilitychange'));
      const id = originalSetTimeoutLate.call(this, callback, delay, ...args);
      lateLeaseAId = id;
      window.clearTimeout = (clearId) => {
        if (clearId === lateLeaseAId) throw new Error('persistent late-id clearTimeout failure');
        return originalClearTimeoutLate.call(window, clearId);
      };
      return id;
    }
    return originalSetTimeoutLate.call(this, callback, delay, ...args);
  };
  await shareOrDownloadVideo({ ...concurrentOptions, fileName: 'Late-Id-A' });
  captureLateLeaseA = false;
  window.addEventListener = originalWindowAddLate;
  window.document.addEventListener = originalDocumentAddLate;
  window.setTimeout = originalSetTimeoutLate;
  assert.ok(lateLeaseAId !== null);
  const lateLeaseUrls = anchorHandoffs.slice(-2).map((handoff) => handoff.href);
  assert.equal(new Set(lateLeaseUrls).size, 2);
  const lateLeaseAOldTimer = harness.longTimers.find((timer) => timer.id === lateLeaseAId);
  assert.ok(lateLeaseAOldTimer);
  assert.equal(lateLeaseAOldTimer.cleared, false,
    'late A timer remains physically pending after its clearTimeout host throws');
  assert.equal(harness.getActiveLongTimer(60_000), lateLeaseAOldTimer,
    're-entrant pageshow cannot create a competing A timer before the id returns');
  const lateLeaseBTimer = harness.getActiveLongTimer(30_000);
  assert.ok(lateLeaseBTimer,
    'B resumes one independent 30-second timer during A scheduler reentrancy');
  await act(async () => { lateIdRoot.unmount(); });
  const lateIdRemountNode = window.document.createElement('div');
  window.document.body.appendChild(lateIdRemountNode);
  const lateIdRemountRoot = createRoot(lateIdRemountNode);
  await act(async () => { lateIdRemountRoot.render(renderView()); await tick(); });
  await act(async () => { lateIdRemountRoot.unmount(); });
  harness.fireLongTimer(60_000);
  const lateLeaseAReplacement = harness.getActiveLongTimer(60_000);
  assert.ok(lateLeaseAReplacement);
  assert.notEqual(lateLeaseAReplacement, lateLeaseAOldTimer,
    'A replacement is scheduled only after its late-id stale callback fires');
  assert.equal(harness.getActiveLongTimer(30_000), lateLeaseBTimer,
    'B timer remains independently owned while A replaces its stale timer');
  harness.fireLongTimer(30_000);
  assert.equal(revoked.filter((url) => url === lateLeaseUrls[0]).length, 1,
    'B releases its URL exactly once');
  assert.equal(revoked.filter((url) => url === lateLeaseUrls[1]).length, 0,
    'B release cannot revoke A URL');
  const lateRemoveAttempts = { count: 0 };
  const originalWindowRemoveLate = window.removeEventListener;
  const originalDocumentRemoveLate = window.document.removeEventListener;
  window.removeEventListener = function(type, listener, options) {
    if (lateLeaseAListeners.has(listener)) {
      lateRemoveAttempts.count += 1;
      throw new Error('late-id A listener removal failure');
    }
    return originalWindowRemoveLate.call(this, type, listener, options);
  };
  window.document.removeEventListener = function(type, listener, options) {
    if (lateLeaseAListeners.has(listener)) {
      lateRemoveAttempts.count += 1;
      throw new Error('late-id A document listener removal failure');
    }
    return originalDocumentRemoveLate.call(this, type, listener, options);
  };
  harness.fireLongTimer(60_000);
  assert.equal(revoked.filter((url) => url === lateLeaseUrls[1]).length, 1,
    'A releases its URL exactly once after the resumed active interval');
  const failedLateRemovalCount = lateRemoveAttempts.count;
  assert.ok(failedLateRemovalCount > 0,
    'A terminal release attempts listener cleanup even when the host refuses it');
  window.dispatchEvent(new window.Event('pageshow'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.ok(lateRemoveAttempts.count > failedLateRemovalCount,
    'later lifecycle events retry A listener removal without creating timers');
  window.removeEventListener = originalWindowRemoveLate;
  window.document.removeEventListener = originalDocumentRemoveLate;
  window.clearTimeout = originalClearTimeoutLate;
  window.dispatchEvent(new window.Event('pageshow'));
  window.dispatchEvent(new window.Event('pagehide'));
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(harness.getActiveLongTimer(60_000), null,
    'listener retries after release do not leak a timer');
  assert.equal(harness.getActiveListenerCount('window', 'pageshow'), 0);
  assert.equal(harness.getActiveListenerCount('window', 'pagehide'), 0);
  assert.equal(harness.getActiveListenerCount('document', 'visibilitychange'), 0);
  lateLeaseAOldTimer.callback();
  lateLeaseBTimer.callback();
  lateLeaseAReplacement.callback();
  assert.equal(revoked.filter((url) => lateLeaseUrls.includes(url)).length, 2,
    'duplicate and stale callbacks cannot retry either independent URL release');
  assert.ok(!revoked.includes(soundtrackUrl));

  console.log('VideoStudioView + renderTimelineVideo React DOM integration: StrictMode, actual MediaRecorder, A→B→A abort, audio resume abort, recording unmount, late-result revocation, preview ownership, native File share, AbortError, share-unavailable, download-requested versus opened, preview ownership and borrowed audio ownership covered.');
} finally {
  URL.revokeObjectURL = originalRevoke;
  window.HTMLAnchorElement.prototype.click = originalAnchorClick;
  harness.close();
  dom.window.close();
}
