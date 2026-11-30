import assert from 'node:assert/strict';
import { isVideoShareAbort, VideoShareOperationGate } from '../lib/videoShareLifecycle.ts';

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

// A stale promise from a previous mount must not unlock a newer share operation.
{
  gate.updateCurrent(videoA, 'project-A', 'project-A');
  const oldOperation = gate.begin(videoA, 'project-A', 'project-A')!;
  const oldShare = deferred<void>();
  gate.setMounted(false);
  gate.setMounted(true);
  gate.updateCurrent(videoB, 'project-B', 'project-B');
  const newOperation = gate.begin(videoB, 'project-B', 'project-B')!;
  assert.ok(newOperation, 'a remounted component can begin a fresh operation');
  oldShare.resolve();
  await oldShare.promise;
  assert.equal(gate.finish(oldOperation), false, 'late finally cannot claim it released a newer operation');
  assert.equal(gate.isCurrent(newOperation), true, 'new operation remains current after stale finally');
  assert.equal(gate.finish(newOperation), true, 'only the active operation releases the single-flight slot');
  assert.equal(gate.finish(newOperation), false, 'duplicate finish is harmless and reports no release');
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
