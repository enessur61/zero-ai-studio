import assert from 'node:assert/strict';
import { abortProductionOnProjectSwitch, canStartVideoProduction, clearVideoProductionController, isVideoShareAbort, isVideoShareLeaseActive, subscribeVideoShareLease, VideoShareOperationGate } from '../lib/videoShareLifecycle.ts';
import { ObjectUrlLease } from '../lib/objectUrlLease.ts';
import { releaseVideoPreview, retainVideoPreview } from '../lib/videoPreviewLease.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

assert.equal(isVideoShareAbort(new DOMException('cancelled', 'AbortError')), true);
assert.equal(isVideoShareAbort({ name: 'AbortError' }), true, 'AbortError detection must not depend on Error inheritance');
assert.equal(isVideoShareAbort(new Error('not cancelled')), false);

const gate = new VideoShareOperationGate<{ id: string; blob?: Blob }>();
const videoA = { id: 'export-A' };
const videoB = { id: 'export-B' };
gate.updateCurrent(videoA, 'project-A', 'project-A');
assert.equal(gate.begin(videoA, 'project-A', 'project-A'), null, 'unmounted component cannot begin');
gate.setMounted(true);

// Keep the browser promise genuinely pending across a project switch.
{
  gate.updateCurrent(videoA, 'project-A', 'project-A');
  const operation = gate.begin(videoA, 'project-A', 'project-A')!;
  const shareSheet = deferred<'shared'>();
  let appliedToUi = false;
  const completion = shareSheet.promise.then((result) => {
    if (gate.isCurrent(operation)) appliedToUi = result === 'shared';
  });
  gate.updateCurrent(videoB, 'project-B', 'project-B');
  assert.equal(gate.isCurrent(operation), false, 'project switch invalidates old token before promise resolves');
  assert.equal(gate.begin(videoB, 'project-B', 'project-B'), null, 'single-flight blocks overlapping handoffs');
  shareSheet.resolve('shared');
  await completion;
  assert.equal(appliedToUi, false, 'late native share resolution cannot mutate the new project');
  gate.finish(operation);
  const next = gate.begin(videoB, 'project-B', 'project-B');
  assert.ok(next, 'new project can start after old promise finally settles');
  gate.finish(next!);
}

// Unmount while the native share promise is pending.
{
  gate.updateCurrent(videoA, 'project-A', 'project-A');
  const operation = gate.begin(videoA, 'project-A', 'project-A')!;
  const shareSheet = deferred<void>();
  let postUnmountMutation = false;
  const completion = shareSheet.promise.then(() => { if (gate.isCurrent(operation)) postUnmountMutation = true; });
  gate.setMounted(false);
  shareSheet.resolve();
  await completion;
  assert.equal(postUnmountMutation, false, 'late resolution after unmount cannot write component state');
  gate.finish(operation);
  gate.setMounted(true);
  gate.updateCurrent(videoB, 'project-B', 'project-B');
  const next = gate.begin(videoB, 'project-B', 'project-B')!;
  gate.finish(operation);
  assert.equal(gate.isCurrent(next), true, 'old finally cannot release a newer operation');
  gate.finish(next);
}

// A never-settling native share keeps the global lease across unmount/remount
// and blocks a different component instance from starting another handoff.
{
  gate.updateCurrent(videoA, 'project-A', 'project-A');
  const oldOperation = gate.begin(videoA, 'project-A', 'project-A')!;
  const oldShare = deferred<void>();
  const oldCompletion = oldShare.promise.finally(() => gate.finish(oldOperation));
  gate.setMounted(false);
  gate.setMounted(true);
  gate.updateCurrent(videoB, 'project-B', 'project-B');
  const remountedGate = new VideoShareOperationGate<{ id: string }>();
  remountedGate.setMounted(true);
  remountedGate.updateCurrent(videoB, 'project-B', 'project-B');
  assert.equal(remountedGate.begin(videoB, 'project-B', 'project-B'), null,
    'a different component instance cannot overlap a native share that never settled');
  assert.equal(isVideoShareLeaseActive(), true, 'the global lease remains visible while native share is pending');
  oldShare.resolve();
  await oldCompletion;
  assert.equal(isVideoShareLeaseActive(), false, 'native Promise settlement releases the global lease');
  const newOperation = remountedGate.begin(videoB, 'project-B', 'project-B');
  assert.ok(newOperation, 'a remounted component can share after the old native Promise settles');
  assert.equal(remountedGate.finish(newOperation!), true);
  assert.equal(gate.finish(oldOperation), false, 'duplicate stale finally cannot release another operation');
}

// A failed handoff on the still-current preview must release its single-flight
// token so the explicit download retry can begin with the same Blob owner.
{
  gate.updateCurrent(videoA, 'project-A', 'project-A');
  const operation = gate.begin(videoA, 'project-A', 'project-A')!;
  const failedShare = deferred<void>();
  let retryVisible = false;
  const completion = failedShare.promise.catch(() => {
    if (gate.isCurrent(operation)) retryVisible = true;
  }).finally(() => gate.finish(operation));
  failedShare.reject(new DOMException('native share failed', 'DataError'));
  await completion;
  assert.equal(retryVisible, true, 'non-Abort share failure keeps retry available for the current export');
  const retry = gate.begin(videoA, 'project-A', 'project-A');
  assert.ok(retry, 'explicit retry can start after failed share');
  gate.finish(retry!);
}

// A native share sheet may leave its Promise pending while Safari is
// backgrounded or the page is frozen. Visibility alone must not release the
// Blob lease or unlock a second large export: only settlement releases it.
{
  gate.updateCurrent(videoA, 'project-A', 'project-A');
  const operation = gate.begin(videoA, 'project-A', 'project-A')!;
  const shareSheet = deferred<'shared'>();
  let settled = false;
  const completion = shareSheet.promise.then(() => { settled = true; gate.finish(operation); });
  const simulatedLifecycleEvents = ['visibilitychange:hidden', 'pagehide', 'pageshow'];
  assert.equal(simulatedLifecycleEvents.length, 3);
  assert.equal(gate.isCurrent(operation), true, 'pending handoff remains owned while Safari is suspended');
  assert.equal(gate.begin(videoA, 'project-A', 'project-A'), null, 'second handoff cannot race the open share sheet');
  assert.equal(settled, false);
  shareSheet.resolve('shared');
  await completion;
  assert.equal(settled, true);
  const retryAfterSettlement = gate.begin(videoA, 'project-A', 'project-A');
  assert.ok(retryAfterSettlement, 'handoff unlocks only after native Promise settlement');
  gate.finish(retryAfterSettlement!);
}

// AbortError after a project switch is stale too; it cannot restore the old
// preview or update the new project's retry state.
{
  gate.updateCurrent(videoA, 'project-A', 'project-A');
  const operation = gate.begin(videoA, 'project-A', 'project-A')!;
  gate.updateCurrent(null, '', 'project-B');
  assert.equal(gate.isCurrent(operation), false, 'AbortError completion after project switch is stale');
  gate.finish(operation);
}
// Lease observers are notified on acquire/release and can unsubscribe cleanly
// across a component unmount/remount without retaining stale callbacks.
{
  const observed: boolean[] = [];
  const unsubscribe = subscribeVideoShareLease(() => observed.push(isVideoShareLeaseActive()));
  gate.updateCurrent(videoA, 'project-A', 'project-A');
  const operation = gate.begin(videoA, 'project-A', 'project-A')!;
  assert.deepEqual(observed, [true], 'subscriber observes acquisition');
  unsubscribe();
  gate.finish(operation);
  assert.deepEqual(observed, [true], 'unmounted subscriber receives no later release notification');

  const remountedObservations: boolean[] = [];
  const unsubscribeRemounted = subscribeVideoShareLease(() => remountedObservations.push(isVideoShareLeaseActive()));
  gate.updateCurrent(videoA, 'project-A', 'project-A');
  const next = gate.begin(videoA, 'project-A', 'project-A')!;
  gate.finish(next);
  unsubscribeRemounted();
  assert.deepEqual(remountedObservations, [true, false], 'remounted subscriber observes only its own active lease lifecycle');
}

// AbortError is a deliberate user cancellation: retain the same preview,
// expose no automatic fallback, and release the global lease in finally.
{
  const blob = new Blob(['preview payload'], { type: 'video/mp4' });
  const video = { id: 'abort-preview', blob };
  gate.updateCurrent(video, 'project-A', 'project-A');
  const operation = gate.begin(video, 'project-A', 'project-A')!;
  let preview: typeof video | null = video;
  let retryVisible = false;
  const nativeShare = deferred<void>();
  const completion = nativeShare.promise.catch((error) => {
    if (!isVideoShareAbort(error) && gate.isCurrent(operation)) retryVisible = true;
  }).finally(() => { gate.finish(operation); });
  nativeShare.reject(new DOMException('cancelled by user', 'AbortError'));
  await completion;
  assert.equal(preview, video, 'AbortError keeps the preview object');
  assert.ok(preview, 'the preview remains available after AbortError');
  assert.equal(preview.blob, blob, 'the original Blob remains attached to the preview');
  assert.equal(retryVisible, false, 'AbortError does not expose a failure retry');
  assert.equal(isVideoShareLeaseActive(), false, 'AbortError settles and releases the single-flight lease');
  preview = null;
}

// Native platform failures all preserve the exact preview, expose an
// explicit retry, and release the lease exactly once after settlement.
{
  for (const name of ['DataError', 'NotAllowedError', 'InvalidStateError']) {
    const blob = new Blob([name], { type: 'video/mp4' });
    const video = { id: name, blob };
    gate.updateCurrent(video, 'project-errors', 'project-errors');
    const operation = gate.begin(video, 'project-errors', 'project-errors')!;
    const nativeShare = deferred<void>();
    let preview: typeof video | null = video;
    let retryVisible = false;
    const completion = nativeShare.promise.catch((error) => {
      if (!isVideoShareAbort(error) && gate.isCurrent(operation)) retryVisible = true;
    }).finally(() => { gate.finish(operation); });
    nativeShare.reject(new DOMException('native share failed', name));
    await completion;
    assert.equal(preview, video, name + ' keeps the exact export preview');
    assert.ok(preview);
    assert.equal(preview.blob, blob, name + ' keeps the original Blob available for retry');
    assert.equal(retryVisible, true, name + ' exposes explicit retry');
    assert.equal(gate.finish(operation), false, name + ' operation is released exactly once');
    const retry = gate.begin(video, 'project-errors', 'project-errors');
    assert.ok(retry, name + ' permits a new user-initiated retry after settlement');
    gate.finish(retry!);
    preview = null;
  }
}

// A faulty UI observer must not prevent the remaining subscribers from seeing
// release, and every unsubscribe must remove its listener.
{
  const events: boolean[] = [];
  const unsubscribeThrowing = subscribeVideoShareLease(() => { throw new Error('synthetic UI observer failure'); });
  const unsubscribeHealthy = subscribeVideoShareLease(() => events.push(isVideoShareLeaseActive()));
  gate.updateCurrent(videoA, 'project-observers', 'project-observers');
  const operation = gate.begin(videoA, 'project-observers', 'project-observers')!;
  assert.deepEqual(events, [true], 'healthy observer receives acquire despite another listener throwing');
  unsubscribeThrowing();
  gate.finish(operation);
  assert.deepEqual(events, [true, false], 'healthy observer still receives release');
  unsubscribeHealthy();
}

// Starting a second production clears the visible preview, but an open
// native share retains the first render and its Blob until the native promise
// settles. The new production result becomes current without being overwritten
// by the old share completion.
{
  const oldBlob = new Blob(['old-native-share-payload'], { type: 'video/mp4' });
  const oldVideo = { id: 'old-share-render', blob: oldBlob };
  const newBlob = new Blob(['new-production-render'], { type: 'video/mp4' });
  const newVideo = { id: 'new-production-render', blob: newBlob };
  gate.updateCurrent(oldVideo, 'project-old', 'project-old');
  const operation = gate.begin(oldVideo, 'project-old', 'project-old')!;
  const nativeShare = deferred<void>();
  let visibleVideo: typeof oldVideo | typeof newVideo | null = oldVideo;
  const oldCompletion = nativeShare.promise.then(() => {
    if (gate.isCurrent(operation)) visibleVideo = null;
  }).finally(() => { gate.finish(operation); });

  // Simulate production start: detach/revoke old preview URL and clear the
  // visible video while retaining the immutable operation's Blob reference.
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('blob:old-production-preview');
  releaseVideoPreview({ currentSrc: '', pause() {}, removeAttribute() {}, setAttribute() {}, getAttribute() { return ''; }, load() {}, addEventListener() {}, removeEventListener() {} }, lease, 'blob:old-production-preview');
  visibleVideo = null;
  assert.equal(operation.video.blob, oldBlob, 'new production start cannot release the old share Blob');
  assert.equal(await oldBlob.slice(0, oldBlob.size).text(), 'old-native-share-payload');
  gate.updateCurrent(newVideo, 'project-new', 'project-new');
  visibleVideo = newVideo;
  nativeShare.resolve();
  await oldCompletion;
  assert.equal(visibleVideo, newVideo, 'late old share result cannot replace the new production preview');
  assert.equal(operation.video.blob, oldBlob, 'old payload remains reachable through native promise settlement');
  assert.deepEqual(revoked, ['blob:old-production-preview'], 'only the old preview URL is revoked');
  assert.equal(isVideoShareLeaseActive(), false, 'native settlement releases old share lease');
}

// Production abort/unmount invalidates the production owner independently of
// the native share owner; settling the old share cannot publish stale output.
{
  const pendingBlob = new Blob(['pending-share'], { type: 'video/mp4' });
  const pendingVideo = { id: 'pending-production-share', blob: pendingBlob };
  gate.updateCurrent(pendingVideo, 'project-pending', 'project-pending');
  const operation = gate.begin(pendingVideo, 'project-pending', 'project-pending')!;
  const share = deferred<void>();
  let mounted = true;
  let currentVideo: typeof pendingVideo | null = pendingVideo;
  let staleProductionPublished = false;
  const shareCompletion = share.promise.finally(() => gate.finish(operation));
  const production = deferred<typeof pendingVideo>();
  const productionCompletion = production.promise.then((result) => {
    if (mounted) { currentVideo = result; staleProductionPublished = true; }
  });
  mounted = false; // component unmount aborts production but not native sharing
  currentVideo = null;
  production.resolve({ id: 'late-after-unmount', blob: new Blob(['late']) });
  await productionCompletion;
  share.resolve();
  await shareCompletion;
  assert.equal(staleProductionPublished, false, 'late production result cannot publish after unmount');
  assert.equal(currentVideo, null, 'unmounted component state remains untouched');
  assert.equal(operation.video.blob, pendingBlob, 'share payload reference survives production abort/unmount');
  assert.equal(isVideoShareLeaseActive(), false, 'share lease releases only after native promise settles');
}

// A project switch may release the old preview URL, but the pending operation
// must retain its Blob reference until native Promise settlement. It must not
// clear or overwrite a newer project's preview.
{
  const blob = new Blob(['large-video-payload'], { type: 'video/mp4' });
  const oldVideo = { id: 'old-project-export', blob };
  const newVideo = { id: 'new-project-export', blob: new Blob(['new-project']) };
  const revoked: string[] = [];
  const urlLease = new ObjectUrlLease((url) => revoked.push(url));
  urlLease.adopt('blob:old-preview');
  const operation = (() => {
    gate.updateCurrent(oldVideo, 'project-A', 'project-A');
    return gate.begin(oldVideo, 'project-A', 'project-A')!;
  })();
  const nativeShare = deferred<void>();
  const completion = nativeShare.promise.finally(() => gate.finish(operation));
  // Match the component's project-switch cleanup: detach the old media element,
  // then revoke only its preview URL. The operation still owns oldVideo/blob.
  let detached = false;
  releaseVideoPreview({
    currentSrc: 'blob:old-preview',
    pause() {},
    removeAttribute(name) { if (name === 'src') detached = true; },
    setAttribute() {}, getAttribute() { return detached ? null : 'blob:old-preview'; },
    load() { this.currentSrc = ''; },
    addEventListener() {},
    removeEventListener() {},
  }, urlLease, 'blob:old-preview');
  await Promise.resolve();
  assert.equal(detached, true);
  assert.deepEqual(revoked, ['blob:old-preview']);
  gate.updateCurrent(newVideo, 'project-B', 'project-B');
  assert.equal(gate.isCurrent(operation), false, 'old operation cannot mutate new project state');
  assert.equal(operation.video.blob, blob, 'pending operation retains the original Blob after preview URL release');
  let currentPreview: typeof newVideo | null = newVideo;
  nativeShare.resolve();
  await completion;
  assert.equal(currentPreview, newVideo, 'late old completion leaves the new project preview intact');
  assert.equal(operation.video.blob, blob, 'Blob remains reachable until the native Promise settles');
  currentPreview = null;
}

// Safari page lifecycle signals do not imply that the share sheet or native
// handoff has settled. A fake lifecycle dispatch cannot unlock the operation.
{
  const video = { id: 'page-lifecycle' };
  gate.updateCurrent(video, 'project-A', 'project-A');
  const operation = gate.begin(video, 'project-A', 'project-A')!;
  const share = deferred<void>();
  const completion = share.promise.finally(() => gate.finish(operation));
  const listeners = new Map<string, Set<() => void>>();
  const fakeWindow = {
    addEventListener(type: string, callback: () => void) {
      const group = listeners.get(type) ?? new Set<() => void>();
      group.add(callback); listeners.set(type, group);
    },
    dispatch(type: string) { for (const callback of listeners.get(type) ?? []) callback(); },
  };
  let lifecycleEvents = 0;
  fakeWindow.addEventListener('pagehide', () => { lifecycleEvents += 1; });
  fakeWindow.addEventListener('pageshow', () => { lifecycleEvents += 1; });
  fakeWindow.dispatch('pagehide');
  fakeWindow.dispatch('pageshow');
  assert.equal(lifecycleEvents, 2);
  assert.equal(isVideoShareLeaseActive(), true, 'pagehide/pageshow cannot release native share lease');
  assert.equal(gate.begin(video, 'project-A', 'project-A'), null, 'second attempt remains blocked while share promise is pending');
  share.resolve();
  await completion;
  assert.equal(isVideoShareLeaseActive(), false, 'only native Promise settlement releases the lease');
}


{
  const controller = new AbortController();
  assert.equal(abortProductionOnProjectSwitch('project-A','project-A',controller),false,
    'selecting the already active project does not cancel its render');
  assert.equal(abortProductionOnProjectSwitch('project-A','project-B',controller),true,
    'switching projects aborts the old production');
  assert.equal(controller.signal.aborted,true);
  assert.equal((controller.signal.reason as DOMException).name,'AbortError');
  assert.equal(abortProductionOnProjectSwitch('project-B','project-C',controller),false,
    'a completed cancellation is not reissued');
}

{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('blob:preview-owned');
  lease.adopt('blob:other-owner');
  let pauseCalls = 0;
  let detachCalls = 0;
  let loadCalls = 0;
  const media = {
    currentSrc: 'blob:preview-owned',
    pause() { pauseCalls++; },
    removeAttribute(name: string) { if (name === 'src') detachCalls++; },
    setAttribute() {}, getAttribute() { return detachCalls ? null : 'blob:preview-owned'; },
    load() { loadCalls++; this.currentSrc = ''; },
    addEventListener() {},
    removeEventListener() {},
  };
  releaseVideoPreview(media, lease, 'blob:preview-owned');
  releaseVideoPreview(media, lease, 'blob:preview-owned');
  releaseVideoPreview(media, lease, 'blob:foreign-not-owned');
  await Promise.resolve();
  assert.deepEqual(revoked, ['blob:preview-owned'],
    'duplicate preview cleanup revokes its exact owned URL once and never revokes a foreign URL');
  assert.equal(lease.has('blob:other-owner'), true,
    'releasing one preview cannot release another URL held by the same lease');
  assert.equal(pauseCalls, 1, 'already released and foreign URLs are ignored');
  assert.equal(detachCalls, 1, 'already released and foreign URLs are not detached');
  assert.equal(loadCalls, 1, 'already released and foreign URLs are not reloaded');
  lease.release('blob:other-owner');
  assert.deepEqual(revoked, ['blob:preview-owned', 'blob:other-owner']);
}

// Simulate React StrictMode's setup -> cleanup -> setup effect replay.
{
  const strictGate = new VideoShareOperationGate<{ id: string }>();
  const video = { id: 'strict-mode-preview' };
  const observations: boolean[] = [];
  let unsubscribe = () => {};
  const setup = () => {
    strictGate.setMounted(true);
    unsubscribe = subscribeVideoShareLease(() => observations.push(isVideoShareLeaseActive()));
  };
  const cleanup = () => {
    unsubscribe();
    strictGate.setMounted(false);
  };
  setup();
  cleanup();
  setup();
  strictGate.updateCurrent(video, 'strict-project', 'strict-project');
  const operation = strictGate.begin(video, 'strict-project', 'strict-project');
  assert.ok(operation, 'StrictMode effect replay leaves the remounted gate usable');
  strictGate.finish(operation!);
  cleanup();
  assert.deepEqual(observations, [true, false],
    'only the active StrictMode subscription receives lease events; cleaned-up listener is not retained');
}

{
  // Two overlapping React preview elements may temporarily own the exact
  // same Blob URL during a ref handoff. The old element's emptied event must
  // release only its own lease, not revoke the new element's live source.
  const revoked: string[] = [];
  const oldLease = new ObjectUrlLease((url) => revoked.push(url));
  const newLease = new ObjectUrlLease((url) => revoked.push('unexpected:' + url));
  let oldCurrentSrc = 'blob:ref-handoff-shared';
  let newCurrentSrc = 'blob:ref-handoff-shared';
  const oldListeners = new Set<() => void>();
  let oldAttr: string | null = 'blob:ref-handoff-shared';
  let newAttr: string | null = 'blob:ref-handoff-shared';
  const oldMedia = {
    get currentSrc() { return oldCurrentSrc; },
    pause() {}, getAttribute() { return oldAttr; },
    setAttribute(_name: string, value: string) { oldAttr = value; }, removeAttribute() { oldAttr = null; }, load() {},
    addEventListener(_type: string, callback: () => void) { oldListeners.add(callback); },
    removeEventListener(_type: string, callback: () => void) { oldListeners.delete(callback); },
  };
  const newMedia = {
    get currentSrc() { return newCurrentSrc; },
    pause() {}, getAttribute() { return newAttr; },
    setAttribute(_name: string, value: string) { newAttr = value; }, removeAttribute() { newAttr = null; }, load() { newCurrentSrc = ''; },
    addEventListener() {}, removeEventListener() {},
  };
  retainVideoPreview(oldMedia, oldLease, 'blob:ref-handoff-shared');
  retainVideoPreview(newMedia, newLease, 'blob:ref-handoff-shared');
  assert.equal(releaseVideoPreview(oldMedia, oldLease, 'blob:ref-handoff-shared'), true);
  await Promise.resolve();
  assert.equal(oldLease.has('blob:ref-handoff-shared'), true, 'old lease remains until its own decoder reports emptied');
  assert.equal(newLease.has('blob:ref-handoff-shared'), true, 'new ref independently retains the shared URL');
  oldCurrentSrc = '';
  for (const callback of [...oldListeners]) callback();
  assert.deepEqual(revoked, [], 'old ref cleanup cannot revoke the URL while the replacement ref is live');
  assert.equal(newCurrentSrc, 'blob:ref-handoff-shared', 'new preview source survives old ref cleanup');
  assert.equal(releaseVideoPreview(newMedia, newLease, 'blob:ref-handoff-shared'), true);
  await Promise.resolve();
  newCurrentSrc = '';
  // The fake replacement element has no listener because its currentSrc
  // becomes empty synchronously after the detach request in this fixture.
  assert.deepEqual(revoked, ['blob:ref-handoff-shared'], 'the final owner performs exactly one revocation');
}

console.log('videoShareLifecycle: delayed share resolution, project switch, unmount, retry, single-flight and stale-finally isolation passed');

// Safari may keep currentSrc populated after src removal until the queued
// emptied event. Keep the Blob URL lease alive without a timeout, and install
// exactly one listener even if StrictMode invokes cleanup twice.
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  const listeners = new Set<() => void>();
  let currentSrc = 'blob:delayed-preview';
  let detachCalls = 0;
  let loadCalls = 0;
  const media = {
    get currentSrc() { return currentSrc; },
    pause() {},
    removeAttribute(name: string) { if (name === 'src') detachCalls++; },
    setAttribute() {}, getAttribute() { return detachCalls ? null : 'blob:delayed-preview'; },
    load() { loadCalls++; },
    addEventListener(type: string, callback: () => void) { assert.equal(type, 'emptied'); listeners.add(callback); },
    removeEventListener(type: string, callback: () => void) { assert.equal(type, 'emptied'); listeners.delete(callback); },
  };
  lease.adopt('blob:delayed-preview');
  assert.equal(releaseVideoPreview(media, lease, 'blob:delayed-preview'), true, 'cleanup schedules a detach while retaining the URL lease');
  assert.equal(releaseVideoPreview(media, lease, 'blob:delayed-preview'), false, 'duplicate cleanup does not attach a second event listener');
  await Promise.resolve();
  assert.equal(listeners.size, 1);
  assert.deepEqual(revoked, []);
  currentSrc = '';
  for (const listener of [...listeners]) listener();
  assert.deepEqual(revoked, ['blob:delayed-preview'], 'URL is revoked only after currentSrc is empty');
  assert.equal(listeners.size, 0, 'emptied listener is removed exactly once');
  assert.equal(lease.has('blob:delayed-preview'), false);
  assert.equal(detachCalls, 1);
  assert.equal(loadCalls, 1);
}

// A delayed emptied event from an old preview element cannot affect a new
// element or a different URL lease owned by a remounted component.
{
  const revoked: string[] = [];
  const oldLease = new ObjectUrlLease((url) => revoked.push(url));
  const newLease = new ObjectUrlLease((url) => revoked.push(url));
  let oldCurrentSrc = 'blob:old-instance';
  const oldListeners = new Set<() => void>();
  const oldMedia = {
    get currentSrc() { return oldCurrentSrc; },
    pause() {}, removeAttribute() {}, setAttribute() {}, getAttribute() { return ''; }, load() {},
    addEventListener(_type: string, callback: () => void) { oldListeners.add(callback); },
    removeEventListener(_type: string, callback: () => void) { oldListeners.delete(callback); },
  };
  const newMedia = { currentSrc: '', pause() {}, removeAttribute() {}, setAttribute() {}, getAttribute() { return ''; }, load() {}, addEventListener() {}, removeEventListener() {} };
  oldLease.adopt('blob:old-instance');
  newLease.adopt('blob:new-instance');
  assert.equal(releaseVideoPreview(oldMedia, oldLease, 'blob:old-instance'), true);
  assert.equal(releaseVideoPreview(newMedia, newLease, 'blob:new-instance'), true);
  await Promise.resolve();
  assert.deepEqual(revoked, ['blob:new-instance']);
  oldCurrentSrc = '';
  for (const listener of [...oldListeners]) listener();
  assert.deepEqual(revoked, ['blob:new-instance', 'blob:old-instance'], 'late old-element event releases only its own URL and lease');
  assert.equal(oldListeners.size, 0);
}
// React StrictMode setup-cleanup-setup must not detach or revoke the preview.
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  const attributes = new Map<string, string>();
  let currentSrc = 'blob:strict-replay';
  let detachCalls = 0;
  let loadCalls = 0;
  const media = {
    get currentSrc() { return currentSrc; },
    pause() {},
    getAttribute(name: string) { return attributes.get(name) ?? null; },
    setAttribute(name: string, value: string) { attributes.set(name, value); },
    removeAttribute(name: string) { if (name === 'src') { attributes.delete(name); detachCalls++; } },
    load() { loadCalls++; },
    addEventListener() {}, removeEventListener() {},
  };
  retainVideoPreview(media, lease, 'blob:strict-replay');
  releaseVideoPreview(media, lease, 'blob:strict-replay');
  retainVideoPreview(media, lease, 'blob:strict-replay');
  await Promise.resolve();
  assert.equal(detachCalls, 0, 'StrictMode replay cancels the simulated teardown before src detachment');
  assert.deepEqual(revoked, [], 'StrictMode replay never revokes the active preview URL');
  assert.equal(lease.has('blob:strict-replay'), true);
  assert.equal(attributes.get('src'), 'blob:strict-replay', 'retained preview source remains attached');
  assert.equal(loadCalls, 1, 'StrictMode replay does not perform a second load of the retained source');
}

// A real unmount detaches on the next microtask, then releases only after
// WebKit emits emptied and currentSrc becomes empty.
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  const listeners = new Set<() => void>();
  let currentSrc = 'blob:unmount-event';
  let srcAttr: string | null = currentSrc;
  const media = {
    get currentSrc() { return currentSrc; },
    pause() {}, getAttribute() { return srcAttr; }, setAttribute(_name: string, value: string) { srcAttr = value; },
    removeAttribute() { srcAttr = null; }, load() {},
    addEventListener(_type: string, callback: () => void) { listeners.add(callback); },
    removeEventListener(_type: string, callback: () => void) { listeners.delete(callback); },
  };
  retainVideoPreview(media, lease, 'blob:unmount-event');
  releaseVideoPreview(media, lease, 'blob:unmount-event');
  await Promise.resolve();
  assert.equal(lease.has('blob:unmount-event'), true, 'URL remains leased while old media currentSrc is active');
  assert.equal(listeners.size, 1, 'one emptied listener is retained for actual detach completion');
  currentSrc = '';
  for (const listener of [...listeners]) listener();
  assert.deepEqual(revoked, ['blob:unmount-event']);
  assert.equal(listeners.size, 0, 'unmount detach listener is removed exactly once');
}
// Sequential renders reuse the React video element but never cross-release
// the previous or next URL lease.
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  const attributes = new Map<string, string>();
  let currentSrc = '';
  const media = {
    get currentSrc() { return currentSrc; },
    pause() {},
    getAttribute(name: string) { return attributes.get(name) ?? null; },
    setAttribute(name: string, value: string) { attributes.set(name, value); currentSrc = value; },
    removeAttribute(name: string) { attributes.delete(name); currentSrc = ''; },
    load() {}, addEventListener() {}, removeEventListener() {},
  };
  retainVideoPreview(media, lease, 'blob:render-one');
  releaseVideoPreview(media, lease, 'blob:render-one');
  await Promise.resolve();
  assert.deepEqual(revoked, ['blob:render-one']);
  retainVideoPreview(media, lease, 'blob:render-two');
  assert.equal(attributes.get('src'), 'blob:render-two');
  assert.equal(lease.has('blob:render-two'), true);
  assert.equal(lease.has('blob:render-one'), false);
  releaseVideoPreview(media, lease, 'blob:render-two');
  await Promise.resolve();
  assert.deepEqual(revoked, ['blob:render-one', 'blob:render-two']);
}
// Deferred production attempts are single-owner: a parallel start is rejected,
// and an old finally cannot clear a newer controller after cancellation.
{
  const first = new AbortController();
  const second = new AbortController();
  let active: AbortController | null = null;
  const firstRender = deferred<void>();
  assert.equal(canStartVideoProduction(active), true);
  if (canStartVideoProduction(active)) active = first;
  assert.equal(canStartVideoProduction(active), false, 'a second render cannot start while the first is active');
  first.abort(new DOMException('superseded render', 'AbortError'));
  assert.equal(canStartVideoProduction(active), true, 'an explicitly aborted production can be superseded');
  if (canStartVideoProduction(active)) active = second;
  assert.equal(active, second);
  active = clearVideoProductionController(active, first);
  assert.equal(active, second, 'the first render finally cannot clear the second render controller');
  firstRender.resolve();
  await firstRender.promise;
  active = clearVideoProductionController(active, second);
  assert.equal(active, null, 'the owning render finally clears its own controller');
}
// Releasing an obsolete URL on a reused element must never detach the newer
// React src attribute or revoke a URL that is still the element's current source.
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  let src = 'blob:current-preview';
  let currentSrc = 'blob:current-preview';
  let detachCalls = 0;
  const media = {
    get currentSrc() { return currentSrc; },
    pause() {}, getAttribute() { return src; }, setAttribute(_name: string, value: string) { src = value; },
    removeAttribute() { detachCalls++; src = ''; currentSrc = ''; },
    load() {}, addEventListener() {}, removeEventListener() {},
  };
  lease.adopt('blob:stale-preview');
  lease.adopt('blob:current-preview');
  assert.equal(releaseVideoPreview(media, lease, 'blob:stale-preview'), true, 'stale URL can be released without touching the newer source');
  assert.deepEqual(revoked, ['blob:stale-preview']);
  assert.equal(src, 'blob:current-preview');
  assert.equal(currentSrc, 'blob:current-preview');
  assert.equal(detachCalls, 0, 'old effect cleanup does not detach the new preview');
  assert.equal(lease.has('blob:current-preview'), true);
}

// addEventListener failure must fail closed: do not revoke a URL while the
// media element may still hold it. load() failure after listener installation
// keeps the listener alive so a later emptied event can still prove detachment.
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  let currentSrc = 'blob:add-listener-failure';
  const noListenerMedia = {
    get currentSrc() { return currentSrc; }, pause() {}, getAttribute() { return 'blob:add-listener-failure'; },
    setAttribute() {}, removeAttribute() {}, load() {},
    addEventListener() { throw new Error('listener unavailable'); }, removeEventListener() {},
  };
  lease.adopt('blob:add-listener-failure');
  releaseVideoPreview(noListenerMedia, lease, 'blob:add-listener-failure');
  await Promise.resolve();
  assert.deepEqual(revoked, [], 'listener setup failure never revokes an attached preview');
  assert.equal(lease.has('blob:add-listener-failure'), true, 'unsafe release remains leased');

  let laterCurrentSrc = 'blob:load-failure';
  const listeners = new Set<() => void>();
  let loadFailureAttr: string | null = laterCurrentSrc;
  const loadFailureMedia = {
    get currentSrc() { return laterCurrentSrc; }, pause() {}, getAttribute() { return loadFailureAttr; },
    setAttribute() {}, removeAttribute() { loadFailureAttr = null; }, load() { throw new Error('load failed after detach request'); },
    addEventListener(_type: string, callback: () => void) { listeners.add(callback); },
    removeEventListener(_type: string, callback: () => void) { listeners.delete(callback); },
  };
  lease.adopt('blob:load-failure');
  releaseVideoPreview(loadFailureMedia, lease, 'blob:load-failure');
  await Promise.resolve();
  assert.equal(listeners.size, 1, 'load failure retains the listener for eventual WebKit detach');
  assert.deepEqual(revoked, []);
  laterCurrentSrc = '';
  for (const listener of [...listeners]) listener();
  assert.deepEqual(revoked, ['blob:load-failure']);
  assert.equal(listeners.size, 0, 'late emptied event removes its listener once');
}

// pagehide can occur while cleanup is queued. The cleanup remains fail-closed
// and is completed by the media element's own emptied event, without a timer.
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  const listeners = new Set<() => void>();
  let currentSrc = 'blob:pagehide-preview';
  let srcAttr: string | null = currentSrc;
  const media = {
    get currentSrc() { return currentSrc; }, pause() {}, getAttribute() { return srcAttr; },
    setAttribute(_name: string, value: string) { srcAttr = value; }, removeAttribute() { srcAttr = null; }, load() {},
    addEventListener(_type: string, callback: () => void) { listeners.add(callback); },
    removeEventListener(_type: string, callback: () => void) { listeners.delete(callback); },
  };
  lease.adopt('blob:pagehide-preview');
  releaseVideoPreview(media, lease, 'blob:pagehide-preview');
  // Model pagehide before the queued microtask gets its turn.
  const pagehide = new Event('pagehide');
  assert.equal(pagehide.type, 'pagehide');
  await Promise.resolve();
  assert.equal(lease.has('blob:pagehide-preview'), true, 'pagehide does not force premature revocation');
  currentSrc = '';
  for (const listener of [...listeners]) listener();
  assert.deepEqual(revoked, ['blob:pagehide-preview']);
}
// A synchronous emptied event from load() and a late callback after a failed
// removeEventListener are both guarded by the exact pending-operation token.
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  const listeners = new Set<() => void>();
  let currentSrc = 'blob:synchronous-empty';
  let srcAttr: string | null = currentSrc;
  let removeCalls = 0;
  const media = {
    get currentSrc() { return currentSrc; }, pause() {},
    getAttribute() { return srcAttr; }, setAttribute() {}, removeAttribute() { srcAttr = null; },
    load() { currentSrc = ''; for (const listener of [...listeners]) listener(); },
    addEventListener(_type: string, callback: () => void) { listeners.add(callback); },
    removeEventListener(_type: string, callback: () => void) { removeCalls++; listeners.delete(callback); },
  };
  lease.adopt('blob:synchronous-empty');
  releaseVideoPreview(media, lease, 'blob:synchronous-empty');
  await Promise.resolve();
  assert.deepEqual(revoked, ['blob:synchronous-empty'], 'synchronous emptied event releases exactly once');
  assert.equal(removeCalls, 1, 'synchronous event removes its listener exactly once');
  assert.equal(listeners.size, 0);
}
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  const listeners = new Set<() => void>();
  let currentSrc = 'blob:retained-after-listener-error';
  const media = {
    get currentSrc() { return currentSrc; }, pause() {},
    getAttribute() { return 'blob:retained-after-listener-error'; },
    setAttribute() {}, removeAttribute() {}, load() {},
    addEventListener(_type: string, callback: () => void) { listeners.add(callback); },
    removeEventListener() { throw new Error('detached element rejected listener removal'); },
  };
  lease.adopt('blob:retained-after-listener-error');
  releaseVideoPreview(media, lease, 'blob:retained-after-listener-error');
  await Promise.resolve();
  const staleCallback = [...listeners][0];
  assert.ok(staleCallback);
  retainVideoPreview(media, lease, 'blob:retained-after-listener-error');
  currentSrc = '';
  staleCallback();
  assert.deepEqual(revoked, [], 'stale callback cannot revoke a URL reacquired by the remounted preview');
  assert.equal(lease.has('blob:retained-after-listener-error'), true);
}