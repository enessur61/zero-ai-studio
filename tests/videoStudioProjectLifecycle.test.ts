import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmVideoStudioArchiveDeletion, isCurrentVideoStudioProjectOperation, isCurrentVideoStudioExportOperation } from '../lib/videoStudioProjectLifecycle.ts';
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

const archived = {id:'old', projectId:'A', sceneId:'scene'};
const alternative = {...archived, id:'new'};
test('archive deletion never starts from another project or stale selection', async () => {
  let requests = 0;
  const remove = async () => {requests++; return true;};
  const read = async () => {requests++; return [];};
  assert.equal(await confirmVideoStudioArchiveDeletion('B',archived,()=>true,remove,read),undefined);
  assert.equal(await confirmVideoStudioArchiveDeletion('A',archived,()=>false,remove,read),undefined);
  assert.equal(requests,0);
});
test('archive deletion does not reconcile a new selection after its DELETE resolves', async () => {
  let generation = 1, reads = 0;
  let finish!: (value:boolean)=>void;
  const deleting = confirmVideoStudioArchiveDeletion('A',archived,()=>generation===1,
    ()=>new Promise<boolean>(resolve=>{finish=resolve;}),async()=>{reads++;return [];});
  generation = 3; // A -> B -> A
  finish(true);
  assert.equal(await deleting,undefined);
  assert.equal(reads,0);
});
test('archive deletion requires an explicit receipt and a fresh scoped list', async () => {
  let reads = 0;
  await assert.rejects(confirmVideoStudioArchiveDeletion('A',archived,()=>true,async()=>false,async()=>{reads++;return [];}),/bestätigt/);
  assert.equal(reads,0);
  for (const remaining of [undefined,[archived],[{...alternative,projectId:'B'}]]) {
    await assert.rejects(confirmVideoStudioArchiveDeletion('A',archived,()=>true,async()=>true,async()=>remaining),/bestätigt/);
  }
  assert.deepEqual(await confirmVideoStudioArchiveDeletion('A',archived,()=>true,async()=>true,async()=>[alternative,{...alternative,id:'other',sceneId:'other'}]),{remainingForScene:[alternative]});
  assert.deepEqual(await confirmVideoStudioArchiveDeletion('A',archived,()=>true,async()=>true,async()=>[]),{remainingForScene:[]});
});
test('archive deletion does not publish a history read that outlives the selection', async () => {
  let current = true;
  const result = await confirmVideoStudioArchiveDeletion('A',archived,()=>current,async()=>true,async()=>{current=false;return [alternative];});
  assert.equal(result,undefined);
});
