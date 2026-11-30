import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

// Real React DOM mount of VideoStudioView. The renderer/share boundary is
// injected only to hold browser operations at deterministic lifecycle edges;
// all component state, effects, project selection and cleanup are real.
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
});
const { window } = dom;
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({
    matches: false, media: '', onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent() { return false; },
  }),
});
window.scrollTo = () => {};
window.HTMLCanvasElement.prototype.getContext = () => null;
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

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const scene = (id, title) => ({
  id, index: 0, title, location: 'Innen', timeOfDay: 'Nacht', durationSec: 8,
  cameraMovement: 'Statisch', characterIds: [], narrationText: '', dialogueText: '',
  subtitleText: '', soundCue: '', imagePrompt: '', videoPrompt: '', status: 'Szenenbereit',
});
const projects = [
  { id: 'project-a', title: 'Projekt A', logline: '', genre: 'Drama', targetDurationSec: 8, concept: '', story: '', screenplay: '', characterIds: [], scenes: [scene('scene-a', 'Szene A')], assets: [], snapshots: [], status: 'In Produktion', version: 1 },
  { id: 'project-b', title: 'Projekt B', logline: '', genre: 'Drama', targetDurationSec: 8, concept: '', story: '', screenplay: '', characterIds: [], scenes: [scene('scene-b', 'Szene B')], assets: [], snapshots: [], status: 'In Produktion', version: 1 },
];
const json = (payload) => new Response(JSON.stringify(payload), {
  status: 200, headers: { 'content-type': 'application/json' },
});
const requests = [];
const fetchMock = async (input, init = {}) => {
  const url = String(input);
  requests.push({ url, method: init.method ?? 'GET' });
  if (/^\/api\/projects\/[^/]+\/videos$/.test(url)) return json({ assets: [] });
  if (url.startsWith('/api/video/engine/jobs?')) return json({ jobs: [] });
  if (url.startsWith('/api/video/engine/status')) return json({ online: false, status: 'OFFLINE' });
  throw new Error(`Unexpected VideoStudioView integration fetch: ${init.method ?? 'GET'} ${url}`);
};
globalThis.fetch = fetchMock;
window.fetch = fetchMock;

const revoked = [];
const originalRevoke = URL.revokeObjectURL;
URL.revokeObjectURL = (url) => { revoked.push(url); };
const renderCalls = [];
const renderVideo = (options) => {
  const pending = deferred();
  renderCalls.push({ options, pending });
  return pending.promise;
};
const shareCalls = [];
const shareVideo = (options) => {
  const pending = deferred();
  shareCalls.push({ options, pending });
  return pending.promise;
};
const makeResult = (url, content = 'video-payload') => ({
  videoUrl: url,
  mimeType: 'video/mp4',
  blob: new Blob([content], { type: 'video/mp4' }),
  durationSec: 8,
  sizeBytes: content.length,
  hasAudioTrack: true,
  audioTrackMetadataVerified: true,
  videoDecodeVerified: true,
  audioPlaybackVerified: false,
  browserAudioTrackDetected: null,
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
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
  const clickButton = async (matcher) => {
    const button = [...window.document.querySelectorAll('button')].find((item) => matcher(item.textContent ?? ''));
    assert.ok(button, 'expected VideoStudioView action button to exist');
    await act(async () => { button.click(); await Promise.resolve(); });
  };
  const settleRender = async (index, result) => {
    await act(async () => { renderCalls[index].pending.resolve(result); await tick(); });
  };

  await act(async () => { reactRoot.render(renderView()); await tick(); });
  assert.equal(window.document.querySelector('select')?.value, 'project-a');
  assert.ok(window.document.body.textContent.includes('ZERO VIDEO STUDIO'));
  assert.ok(window.document.body.textContent.includes('Szene A'));

  // StrictMode setup/cleanup/setup followed by a real A→B→A transition.
  await selectProject('project-b');
  assert.ok(window.document.body.textContent.includes('Szene B'));
  await selectProject('project-a');
  assert.ok(window.document.body.textContent.includes('Szene A'));

  // Begin an export in A, switch A→B→A, then resolve the old recorder result.
  // The actual component must abort its signal, ignore late progress and revoke
  // only the stale renderer-owned output URL.
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 1, 'real component click starts exactly one renderer operation');
  const staleCall = renderCalls[0];
  assert.equal(staleCall.options.audioUrl, soundtrackUrl, 'selected soundtrack is passed through as a borrowed source');
  await act(async () => { staleCall.options.onProgress(73, 'STALE PROJECT PROGRESS'); await tick(); });
  await selectProject('project-b');
  assert.equal(staleCall.options.signal.aborted, true, 'project switch aborts the active renderer');
  await selectProject('project-a');
  await act(async () => { staleCall.options.onProgress(91, 'STALE AFTER A-B-A'); await tick(); });
  assert.ok(!window.document.body.textContent.includes('STALE AFTER A-B-A'),
    'old A progress cannot overwrite the new A generation');

  // A fresh A export starts while the old A recorder is unresolved. The old
  // finally must not clear the new controller or its visible rendering state.
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 2);
  const currentACall = renderCalls[1];
  assert.equal(currentACall.options.signal.aborted, false);
  await settleRender(0, makeResult('blob:stale-export-a'));
  assert.ok(revoked.includes('blob:stale-export-a'), 'late recorder output is revoked');
  assert.ok([...window.document.querySelectorAll('button')].some((button) => button.disabled && button.textContent.includes('Rendere')),
    'old finally cannot clear the new A export rendering state');
  await settleRender(1, makeResult('blob:accepted-a', 'share-payload-retained'));

  // A valid result is published, then native share remains pending across a
  // project switch. The captured Blob payload remains alive until the share
  // promise settles, while stale UI completion is suppressed.
  assert.ok(window.document.body.textContent.includes('Export fertig'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(shareCalls.length, 1);
  const pendingShare = shareCalls[0];
  assert.equal(await pendingShare.options.blob.text(), 'share-payload-retained');
  await selectProject('project-b');
  assert.equal(await pendingShare.options.blob.text(), 'share-payload-retained',
    'native-share payload remains strongly reachable after preview/project cleanup');
  pendingShare.pending.resolve('shared');
  await act(async () => { await tick(); });
  assert.ok(!window.document.body.textContent.includes('Safari konnte den Teilen-Dialog nicht öffnen'),
    'stale share completion cannot publish UI state into project B');

  // A rejected render from the old project is ignored after a project switch;
  // it cannot replace the new project's error state.
  await selectProject('project-a');
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 3);
  const staleErrorCall = renderCalls[2];
  await selectProject('project-b');
  assert.equal(staleErrorCall.options.signal.aborted, true);
  await act(async () => { staleErrorCall.pending.reject(new Error('STALE ERROR FROM PROJECT A')); await tick(); });
  assert.ok(!window.document.body.textContent.includes('STALE ERROR FROM PROJECT A'));
  await selectProject('project-a');

  // Explicit retry path: first share-unavailable response asks for another tap;
  // the second real component click must pass skipNativeShare=true.
  await clickButton((label) => label.includes('Video rendern'));
  await settleRender(3, makeResult('blob:retry-preview', 'retry-payload'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(shareCalls.length, 2);
  assert.equal(shareCalls[1].options.skipNativeShare, false);
  await act(async () => { shareCalls[1].pending.resolve('share-unavailable'); await tick(); });
  assert.ok(window.document.body.textContent.includes('Safari konnte den Teilen-Dialog nicht öffnen'));
  await clickButton((label) => label.includes('Auf dem iPhone teilen oder sichern'));
  assert.equal(shareCalls.length, 3);
  assert.equal(shareCalls[2].options.skipNativeShare, true,
    'the explicit second tap bypasses native share and requests the browser download path');
  await act(async () => { shareCalls[2].pending.resolve('download-requested'); await tick(); });
  assert.ok(!window.document.body.textContent.includes('Safari konnte den Teilen-Dialog nicht öffnen'),
    'download-requested clears the retry prompt without claiming the file was saved');

  // A second accepted export replaces the preview and revokes only the prior
  // component-owned URL; borrowed soundtrack URL is never revoked.
  await clickButton((label) => label.includes('Video rendern'));
  await settleRender(4, makeResult('blob:replacement-preview', 'replacement-payload'));
  assert.ok(revoked.includes('blob:retry-preview'));
  assert.ok(!revoked.includes(soundtrackUrl));

  // Unmount while a renderer is pending: abort it, then reject a late result
  // by URL revocation without publishing into an unmounted tree.
  await clickButton((label) => label.includes('Video rendern'));
  assert.equal(renderCalls.length, 6);
  const unmountCall = renderCalls[5];
  await act(async () => { reactRoot.unmount(); });
  assert.equal(unmountCall.options.signal.aborted, true, 'unmount aborts in-flight audio/render work');
  await act(async () => { unmountCall.pending.resolve(makeResult('blob:late-after-unmount')); await tick(); });
  assert.ok(revoked.includes('blob:late-after-unmount'));
  assert.ok(!revoked.includes(soundtrackUrl));
  console.log('VideoStudioView React DOM integration passed: StrictMode, A→B→A export abort/stale guards, borrowed audio, pending share payload, explicit download retry, preview replacement and unmount cleanup.');
} finally {
  URL.revokeObjectURL = originalRevoke;
  dom.window.close();
}
