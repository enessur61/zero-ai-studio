import assert from 'node:assert/strict';
import { isCurrentVideoStudioExportOperation } from '../lib/videoStudioProjectLifecycle.ts';
import { VideoShareOperationGate, shouldReleaseVideoAfterHandoff } from '../lib/videoShareLifecycle.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

{
  const controllerA = new AbortController();
  const controllerB = new AbortController();
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 1, controllerA, controllerA, true), true,
    'only the active controller can publish an export');
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 1, controllerA, controllerB, true), false,
    'a duplicate/late render cannot publish over the newer controller');
  assert.equal(isCurrentVideoStudioExportOperation('A', 'B', 1, 2, controllerA, controllerA, true), false,
    'A cannot publish after A→B');
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 3, controllerA, controllerA, true), false,
    'A→B→A requires a fresh project generation');
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 1, controllerA, controllerA, false), false,
    'late MediaRecorder output after unmount is stale');
  controllerA.abort(new DOMException('unmounted', 'AbortError'));
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 1, controllerA, controllerA, true), false,
    'aborting during audio decoding invalidates the render');
}

{
  const controller = new AbortController();
  let activeController: AbortController | null = controller;
  let activeProject = 'A';
  let generation = 1;
  let mounted = true;
  const render = deferred<{ videoUrl: string }>();
  const revoked: string[] = [];
  const completion = render.promise.then((output) => {
    if (!isCurrentVideoStudioExportOperation('A', activeProject, 1, generation, controller, activeController, mounted)) {
      revoked.push(output.videoUrl);
      return false;
    }
    return true;
  });
  activeProject = 'B';
  generation += 1;
  controller.abort();
  activeController = null;
  render.resolve({ videoUrl: 'blob:late-project-a-export' });
  assert.equal(await completion, false);
  assert.deepEqual(revoked, ['blob:late-project-a-export'],
    'late recorder output is revoked instead of being attached to project B');
}

{
  const resultA = { id: 'A-export', blob: new Blob(['native-share-payload']) };
  const gate = new VideoShareOperationGate<typeof resultA>();
  gate.setMounted(true);
  gate.updateCurrent(resultA, 'A', 'A');
  const operation = gate.begin(resultA, 'A', 'A');
  assert.ok(operation);
  const nativeShare = deferred<void>();
  const completion = nativeShare.promise.finally(() => gate.finish(operation!));
  gate.updateCurrent(null, '', 'B');
  assert.equal(gate.isCurrent(operation!), false, 'project switch invalidates UI completion');
  assert.equal(await resultA.blob.text(), 'native-share-payload',
    'the Blob payload remains alive while the native share promise is pending');
  gate.updateCurrent(null, '', 'A');
  assert.equal(gate.begin({ id: 'new-A', blob: new Blob(['new']) }, 'A', 'A'), null,
    'A→B→A cannot start a second native handoff before the old share settles');
  nativeShare.resolve();
  await completion;
  const nextA = { id: 'new-A', blob: new Blob(['new']) };
  gate.updateCurrent(nextA, 'A', 'A');
  const retry = gate.begin(nextA, 'A', 'A');
  assert.ok(retry, 'the next explicit share is allowed after native settlement');
  gate.finish(retry!);
}
console.log('Video Studio export lifecycle tests passed: parallel controller identity, A→B, A→B→A, audio abort, unmount, late recorder URL cleanup and retained native-share Blob.');

{
  const result = { blob: new Blob(['original verified media bytes']) };
  const gate = new VideoShareOperationGate<typeof result>();
  gate.setMounted(true);
  gate.updateCurrent(result, 'A', 'A');
  for (const action of ['download-requested', 'opened', 'share-unavailable'] as const) {
    const operation = gate.begin(result, 'A', 'A');
    assert.ok(operation);
    assert.equal(shouldReleaseVideoAfterHandoff(action), false);
    assert.equal(gate.isCurrent(operation), true);
    assert.equal(await operation.video.blob.text(), 'original verified media bytes');
    gate.finish(operation);
  }
  assert.equal(shouldReleaseVideoAfterHandoff('shared'), true);
  const retry = gate.begin(result, 'A', 'A');
  assert.ok(retry);
  gate.finish(retry);
}
