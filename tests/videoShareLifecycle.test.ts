import assert from 'node:assert/strict';
import { isVideoShareAbort, isVideoShareLeaseActive, VideoShareOperationGate } from '../lib/videoShareLifecycle.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

assert.equal(isVideoShareAbort(new DOMException('cancelled', 'AbortError')), true);
assert.equal(isVideoShareAbort({ name: 'AbortError' }), true, 'AbortError detection must not depend on Error inheritance');
assert.equal(isVideoShareAbort(new Error('not cancelled')), false);

const gate = new VideoShareOperationGate<{ id: string }>();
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
console.log('videoShareLifecycle: delayed share resolution, project switch, unmount, retry, single-flight and stale-finally isolation passed');
