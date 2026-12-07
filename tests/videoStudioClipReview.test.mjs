import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewStudioClip, captureStudioCutReference } from '../lib/videoStudioClipReview.mjs';
const blob = new Blob([new Uint8Array(1024)], {type:'video/mp4'});
const report = {duration: 7, width: 1080, height: 1920};
function fixture(){const events=[];return {events, urls:{createObjectURL(b){assert.equal(b,blob);events.push('create');return 'blob:fixture';},revokeObjectURL(u){assert.equal(u,'blob:fixture');events.push('revoke');}}};}
test('inspect exactly the used cut, release URL, preserve complete and short local takes',async()=>{
  for(const [cut,short] of [[4,false],[7,false],[8,true]]){
    const f=fixture();
    assert.deepEqual(await reviewStudioClip(blob,cut,undefined,async(u,s,v,t)=>{assert.equal(u,'blob:fixture');assert.equal(t,cut);assert.equal(v,undefined);f.events.push('review');return report;},f.urls),{...report,short});
    assert.deepEqual(f.events,['create','review','revoke']);
  }
});
test('decode errors, invalid report and abort never yield an accepted review and release URL',async()=>{
  const c=new AbortController();
  for(const inspect of [async()=>{throw Error('decode')},async()=>({...report,width:0}),async()=>{c.abort();return report;}]){
    const f=fixture();await assert.rejects(reviewStudioClip(blob,4,c.signal,inspect,f.urls));assert.deepEqual(f.events,['create','revoke']);
  }
});
test('invalid input and pre-abort allocate no URL',async()=>{
  for(const [b,t] of [[blob,0],[blob,NaN],[blob,1201],[new Blob(['x']),1]]){
    const f=fixture();await assert.rejects(reviewStudioClip(b,t,undefined,()=>assert.fail(),f.urls));assert.deepEqual(f.events,[]);
  }
  const c=new AbortController();c.abort();const f=fixture();await assert.rejects(reviewStudioClip(blob,1,c.signal,()=>assert.fail(),f.urls),{name:'AbortError'});assert.deepEqual(f.events,[]);
});
const scenes=[{id:'a',durationSec:3},{id:'b',durationSec:5}];
test('reference receives previous actual cut, mandatory source coverage, and original signal',async()=>{
  const c=new AbortController();const image=new Blob(['jpeg']);
  assert.equal(await captureStudioCutReference(scenes,'b','blob:prior',c.signal,async(...args)=>{assert.deepEqual(args,['blob:prior',c.signal,undefined,undefined,3,true]);return image;}),image);
});
test('no reference on ambiguous scene, invalid timeline, failed decode or cancellation',async()=>{
  for(const [s,id] of [[scenes,'a'],[[...scenes,scenes[0]],'b'],[[{id:'a',durationSec:Infinity},scenes[1]],'b']]) await assert.rejects(captureStudioCutReference(s,id,'blob:prior',undefined,()=>assert.fail()));
  await assert.rejects(captureStudioCutReference(scenes,'b','blob:prior',undefined,async()=>{throw Error('short source')}),/short source/);
  const c=new AbortController();await assert.rejects(captureStudioCutReference(scenes,'b','blob:prior',c.signal,async()=>{c.abort();return new Blob();}),{name:'AbortError'});
});
