import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareSceneImages, sceneImageBudget } from '../lib/sceneImageImport.ts';
import { createVideoFramePlan, assertReportedVideoFrameDuration, VIDEO_EXPORT_FPS } from '../lib/videoFramePlan.ts';
import { normalizeSceneDurationsForRender } from '../server/filmLimits.ts';
import { isCurrentVideoStudioExportOperation, prepareVideoStudioExportCut, videoStudioExportProjectKey } from '../lib/videoStudioProjectLifecycle.ts';
import { VideoShareOperationGate, shouldReleaseVideoAfterHandoff } from '../lib/videoShareLifecycle.ts';

test('scene photos share one input budget, decode in order and discard work after a project switch', async () => {
  const big=new File([new Uint8Array(21*1024*1024)],'Foto.png',{type:'image/png'});
  const next=new File(['fixture'],'Zweites.png',{type:big.type});
  const capture=deferred<string>();
  const calls:string[]=[];
  const job=prepareSceneImages([big,next],()=>true,async file=>{
    calls.push(file.name);
    if(file===big)return capture.promise;
    return 'zweites';
  });
  assert.deepEqual(calls,['Foto.png']);
  capture.resolve('erstes');
  assert.deepEqual(await job,['erstes','zweites']);
  assert.deepEqual(calls,['Foto.png','Zweites.png']);
  let active=true;
  const stopped=await prepareSceneImages([big,next],()=>active,async file=>{
    assert.equal(file,big);active=false;return 'discard';
  });
  assert.equal(stopped,undefined);
  await assert.rejects(prepareSceneImages(Array(10).fill(big),()=>true,assert.fail),/200 MiB/);
  const max={size:sceneImageBudget,type:big.type} as File;
  assert.deepEqual(await prepareSceneImages([max],()=>true,async ()=>'image'),['image']);
  await assert.rejects(prepareSceneImages([max,next],()=>true,assert.fail),/200 MiB/);
  await assert.rejects(prepareSceneImages([new File(['x'],'not-an-image')],()=>true,assert.fail),/Bilddateien/);
});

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


test('Video Studio retains the acknowledged fractional cut and its exact audio/frame boundaries', () => {
  const saved = [{ id: 'a', durationSec: 3.6 }, { id: 'b', durationSec: 2.6 }];
  const scenes = [{ ...saved[0], videoUrl: 'blob:local-a' }, { ...saved[1] }];
  const cut = prepareVideoStudioExportCut(saved, scenes);
  assert.equal(cut.preserveSceneTiming, true);
  assert.equal(cut.expectedDurationSec, 148 / 24);
  assert.deepEqual(createVideoFramePlan(normalizeSceneDurationsForRender(cut.scenes, cut.preserveSceneTiming).map(s => s.durationSec), VIDEO_EXPORT_FPS).map(f => f.frameCount), [86, 62]);
  // The actual previous default path rounds both scenes to whole seconds.
  const oldDuration = normalizeSceneDurationsForRender(scenes).reduce((sum, s) => sum + s.durationSec, 0);
  assert.equal(oldDuration, 7);
  assert.throws(() => assertReportedVideoFrameDuration(cut.expectedDurationSec, oldDuration), /Filmlänge/);
  assert.equal(cut.scenes[0].videoUrl, 'blob:local-a');
  scenes[0].durationSec = 20;
  assert.equal(cut.scenes[0].durationSec, 3.6);
});
test('unconfirmed timing and media metadata or invalid cuts cannot reach the renderer', () => {
  const saved = [{ id: 'a', durationSec: 5, narrationText: 'original' }];
  assert.throws(() => prepareVideoStudioExportCut(saved, [{ ...saved[0], durationSec: 4.9995 }]), /Bestätigter Videoschnitt/);
  assert.throws(() => prepareVideoStudioExportCut(saved, [{ ...saved[0], narrationText: 'changed' }]), /Bestätigter Videoschnitt/);
  for (const invalid of [[], [{ id: 'a', durationSec: 1200.001 }], [{ id: 'a', durationSec: NaN }], [{ id: 'a', durationSec: 0.001 }], Array.from({length: 121}, (_, i) => ({id: String(i), durationSec: 1}))]) {
    assert.throws(() => prepareVideoStudioExportCut(invalid, invalid));
  }
  const long = Array.from({length: 120}, (_, i) => ({id: String(i), durationSec: 10}));
  assert.equal(prepareVideoStudioExportCut(long, long).expectedDurationSec, 1200);
});
test('same project ID with changed owner, revision or update timestamp invalidates old export inputs', () => {
  const project = { id: 'A', ownerId: 'owner-a', version: 3, updatedAt: '2026-12-13T10:00:00Z' };
  const key = videoStudioExportProjectKey(project);
  assert.equal(videoStudioExportProjectKey({...project}), key);
  for (const other of [{...project, id: 'B'}, {...project, ownerId: 'owner-b'}, {...project, version: 4}, {...project, updatedAt: '2026-12-13T10:00:01Z'}, {...project, ownerId: undefined}, undefined]) {
    assert.notEqual(videoStudioExportProjectKey(other), key);
  }
});
