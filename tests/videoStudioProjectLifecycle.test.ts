import assert from 'node:assert/strict';
import { isCurrentVideoStudioProjectOperation } from '../lib/videoStudioProjectLifecycle.ts';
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
