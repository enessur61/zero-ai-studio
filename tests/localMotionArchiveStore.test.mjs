import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasLocalSceneVideoRecord } from '../lib/sceneVideoStore.ts';
function installDb(t, mode, result) {
  let closed=0, reads=0;
  const db = {close(){closed++;},transaction(name,access){
    assert.equal(name,'scene-videos');assert.equal(access,'readonly');
    const tx={objectStore(name){assert.equal(name,'scene-videos');return {getKey(key){
      assert.equal(key,'p:s');reads++;const request={result,error:new Error('read failure')};
      queueMicrotask(()=>mode==='read-error'?request.onerror():mode==='abort'?tx.onabort():request.onsuccess());return request;
    }};}};return tx;
  }};
  const old=Object.getOwnPropertyDescriptor(globalThis,'indexedDB');
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:{open(name,version){
    assert.equal(name,'zero-ai-studio-media');assert.equal(version,1);const request={result:db,error:new Error('open failure')};
    queueMicrotask(()=>mode==='open-error'?request.onerror():mode==='blocked'?request.onblocked():request.onsuccess());return request;
  }}});
  t.after(()=>{if(old)Object.defineProperty(globalThis,'indexedDB',old);else delete globalThis.indexedDB;});
  return {closed:()=>closed,reads:()=>reads};
}
for(const [mode,result,expected] of [['present','p:s',true],['absent',undefined,false]])test(`real store key-only lookup: ${mode}`,async t=>{
  const f=installDb(t,mode,result);assert.equal(await hasLocalSceneVideoRecord('p','s'),expected);assert.equal(f.reads(),1);assert.equal(f.closed(),1);
});
for(const mode of ['read-error','abort','open-error','blocked'])test(`real store never treats ${mode} as absence`,async t=>{
  const f=installDb(t,mode);await assert.rejects(hasLocalSceneVideoRecord('p','s'));assert.equal(f.closed(),['open-error','blocked'].includes(mode)?0:1);
});
