import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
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
  return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
};
const harness = await createVideoCompositorHarness({ suppliedWindow: window, fetchImpl });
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
const shareCalls = [];
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const shareVideo = (options) => {
  const pending = deferred();
  shareCalls.push({ options, pending });
  return pending.promise;
};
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
  const reactRoot = createRoot(window.document.getElementById('root'));
  const soundtrackUrl = 'https://audio.example.test/borrowed-track.mp3';
  const renderView = () => createElement(StrictMode, null, createElement(VideoStudioView, {
    projects,
    activeProjectId: 'project-a',
    soundtrack: { url: soundtrackUrl, title: 'Borrowed track' },
    exportDependencies: { render: renderVideo, share: shareVideo },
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
      await Promise.resolve();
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
  assert.equal(firstResult.videoDecodeVerified, true, 'actual compositor completed its browser-decoder gate');
  assert.equal(firstResult.audioPlaybackVerified, false, 'MP4/WebM metadata never claims audible playback');
  assert.ok(firstResult.sizeBytes > 0);
  assert.equal(harness.createdCanvases.at(-1)?.width, 0, 'successful React export releases compositor canvas memory');
  assert.ok(window.document.body.textContent.includes('Export fertig'));

  // Keep the actual compositor Blob alive during a pending native-share handoff
  // even after React changes projects and releases its preview ObjectURL.
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(shareCalls.length, 1);
  const pendingShare = shareCalls[0];
  assert.equal(await pendingShare.options.blob.size, firstResult.blob.size);
  await selectProject('project-b');
  assert.equal(await pendingShare.options.blob.size, firstResult.blob.size);
  assert.ok(revoked.includes(firstResult.videoUrl), 'project switch releases the old compositor preview URL');
  pendingShare.pending.resolve('shared');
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
  assert.equal(harness.createdCanvases.at(-1)?.width, 0);
  assert.ok(!revoked.includes(soundtrackUrl), 'borrowed soundtrack URL is never revoked');
  harness.holdFrameWait = false;

  // A new export in A succeeds after the stale A operation has settled.
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 3);
  await settleRender(2);
  assert.ok(window.document.body.textContent.includes('Export fertig'));
  const retryPreview = renderCalls[2].result.videoUrl;

  // Native share unavailable requires a deliberate second tap. That retry
  // takes the explicit browser-download path and keeps "download-requested"
  // distinct from a confirmed save.
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(shareCalls.length, 2);
  assert.equal(shareCalls[1].options.skipNativeShare, false);
  await act(async () => { shareCalls[1].pending.resolve('share-unavailable'); await tick(); });
  assert.ok(window.document.body.textContent.includes('Safari konnte den Teilen-Dialog nicht öffnen'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(shareCalls.length, 3);
  assert.equal(shareCalls[2].options.skipNativeShare, true);
  await act(async () => { shareCalls[2].pending.resolve('download-requested'); await tick(); });
  assert.ok(!window.document.body.textContent.includes('Safari konnte den Teilen-Dialog nicht öffnen'));
  assert.ok(!revoked.includes(soundtrackUrl));

  // Unmount while AudioContext.resume() is unresolved. The real compositor has
  // already started MediaRecorder; React unmount aborts it and releases all
  // acquired resources without waiting for the browser promise.
  harness.recorderMode = 'audio-resume-pending';
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 4);
  const resumeExport = renderCalls[3];
  await waitUntil(() => typeof harness.resolveAudioResume === 'function' && harness.latestRecorder?.state === 'recording',
    'AudioContext.resume and MediaRecorder must both be pending/active');
  await act(async () => { reactRoot.unmount(); });
  assert.equal(resumeExport.options.signal.aborted, true);
  await rejectRender(3);
  assert.ok(harness.latestRecorder.state === 'inactive');
  assert.ok(harness.tracks.every((track) => track.stopped));
  harness.resolveAudioResume?.();
  assert.ok(harness.createdCanvases.at(-1)?.width === 0);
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
      exportDependencies: { render: renderVideo, share: shareVideo },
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
  assert.ok(harness.latestRecorder.state === 'inactive');
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0);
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
      exportDependencies: { render: renderVideo, share: shareVideo },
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

  console.log('VideoStudioView + renderTimelineVideo React DOM integration: StrictMode, actual MediaRecorder, A→B→A abort, audio resume abort, recording unmount, late-result revocation, preview ownership, native-share payload and explicit download retry passed.');
} finally {
  URL.revokeObjectURL = originalRevoke;
  harness.close();
  dom.window.close();
}
