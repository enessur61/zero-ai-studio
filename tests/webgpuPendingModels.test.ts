import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WEBGPU_PENDING_KEY, readPendingModels, updatePendingModels } from '../lib/webgpuPendingModels.ts';
const allowed = ['llama', 'smol'] as const;
function storage() {
  const map = new Map<string,string>();
  return { getItem:(key:string)=>map.get(key)??null, setItem:(key:string,value:string)=>{map.set(key,value);} };
}
test('an initiated load remains recoverable until explicit completion or discard',()=>{
  const store=storage();
  updatePendingModels(store,allowed,['llama']);
  assert.deepEqual(readPendingModels(store,allowed),['llama']);
  updatePendingModels(store,allowed,['smol']);
  assert.deepEqual(readPendingModels(store,allowed),['llama','smol']);
  updatePendingModels(store,allowed,[],['llama']);
  assert.deepEqual(readPendingModels(store,allowed),['smol']);
});
test('retries do not duplicate IDs or clear unrelated pending models',()=>{
  const store=storage();
  updatePendingModels(store,allowed,['smol','llama','smol']);
  updatePendingModels(store,allowed,['smol']);
  assert.deepEqual(readPendingModels(store,allowed),['smol','llama']);
  updatePendingModels(store,allowed,[],['llama']);
  assert.deepEqual(readPendingModels(store,allowed),['smol']);
});
test('invalid persisted models or malformed storage cannot authorize a download',()=>{
  const store=storage();
  store.setItem(WEBGPU_PENDING_KEY,JSON.stringify(['paid','smol','smol',null,7]));
  assert.deepEqual(readPendingModels(store,allowed),['smol']);
  store.setItem(WEBGPU_PENDING_KEY,'{broken');
  assert.deepEqual(readPendingModels(store,allowed),[]);
});
test('denied or unavailable storage never blocks local inference',()=>{
  const blocked={getItem:()=>{throw Error('denied');},setItem:()=>{throw Error('quota');}};
  assert.deepEqual(readPendingModels(blocked,allowed),[]);
  assert.deepEqual(updatePendingModels(blocked,allowed,['llama']),['llama']);
  assert.deepEqual(readPendingModels(undefined,allowed),[]);
});
