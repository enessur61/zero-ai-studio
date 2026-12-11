import assert from 'node:assert/strict';
import { isCurrentVideoStudioProjectOperation, isCurrentVideoStudioExportOperation } from '../lib/videoStudioProjectLifecycle.ts';
{
  let id = 'A', generation = 1;
  const operationId = id, operationGeneration = generation;
  assert.equal(isCurrentVideoStudioProjectOperation(operationId, id, operationGeneration, generation), true);
  id = 'B'; generation += 1;
  assert.equal(isCurrentVideoStudioProjectOperation(operationId, id, operationGeneration, generation), false);
  id = 'A'; generation += 1;
  assert.equal(isCurrentVideoStudioProjectOperation(operationId, id, operationGeneration, generation), false,
    'A→B→A does not reactivate an older A request');
}
assert.equal(isCurrentVideoStudioProjectOperation('A', 'A', 3, 3, false), false, 'inactive async work cannot publish');
console.log('Video Studio project lifecycle tests passed: A→B, A→B→A and inactive completion.');

{
  const controllerA = new AbortController();
  const controllerB = new AbortController();
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 1, controllerA, controllerA, true), true,
    'the exact active controller can publish');
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 1, controllerA, controllerB, true), false,
    'a late recorder result cannot publish after a newer export owns the controller slot');
  assert.equal(isCurrentVideoStudioExportOperation('A', 'B', 1, 2, controllerA, controllerA, true), false,
    'project A export cannot publish into B');
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 3, controllerA, controllerA, true), false,
    'A→B→A generation change cannot reactivate an old export');
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 1, controllerA, controllerA, false), false,
    'an export resolving after unmount cannot publish');
  controllerA.abort();
  assert.equal(isCurrentVideoStudioExportOperation('A', 'A', 1, 1, controllerA, controllerA, true), false,
    'an aborted audio-decode/render operation cannot publish');
}
console.log('Video Studio export lifecycle tests passed: controller identity, duplicate starts, project changes, A→B→A, unmount and late results.');
