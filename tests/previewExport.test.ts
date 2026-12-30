import test from 'node:test';
import assert from 'node:assert/strict';
import { canUsePreviewSlot,previewExportDirectory } from '../src/zero/memory/previewExport.ts';
import { createVideoExportCheckpointStore } from '../lib/videoExportCheckpoint.ts';

const id={ownerId:'owner',id:'film',version:8,updatedAt:'2026-12-30T12:00:00Z'};
const bytes=Uint8Array.from({length:1024*1024+53},(_,i)=>(i*31)%257);
const video={blob:new Blob([bytes],{type:'video/mp4'}),sizeBytes:bytes.length,mimeType:'video/mp4',
  durationSec:80,hasAudioTrack:true,audioTrackMetadataVerified:true,videoDecodeVerified:true,
  audioPlaybackVerified:false as const,mp4Recovery:{width:1080,height:1920,allowRecorderLeadIn:false,useVideoPresentationEnd:false}};
function fixture(){
  let data:ArrayBuffer|undefined,fail=false;
  const dir=previewExportDirectory('zero-completed-mp4-v1.bin',async(action,value)=>{
    if(action==='read')return data?.slice(0);
    if(fail)throw new DOMException('Full','QuotaExceededError');
    data=action==='replace'?value:undefined;
  });
  const start=()=>createVideoExportCheckpointStore(async()=>dir);
  return {start,dir,get value(){return data;},fail:()=>{fail=true;}};
}
test('only unavailable roots, never a denial, quota, abort, read failure or corrupt file, allow a preview cache',()=>{
  for(const name of ['UnknownError','NotSupportedError'])assert.ok(canUsePreviewSlot(new DOMException('test',name)));
  for(const name of ['SecurityError','NotAllowedError','QuotaExceededError','NotFoundError','AbortError','DataError']){
    assert.ok(!canUsePreviewSlot(new DOMException('test',name)));
  }
  assert.ok(!canUsePreviewSlot(new Error()));
});
test('the preview cache preserves the existing byte proof and exact version after a new session',async()=>{
  const f=fixture();
  assert.ok(await f.start().save(id,video));
  const result=await f.start().read(id);
  assert.ok(result);
  assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()),bytes);
  for(const other of [{id:'b'},{ownerId:'other'},{updatedAt:'later'},{version:9}]) {
    assert.equal(await f.start().read({...id,...other}),undefined);
    assert.equal(await f.start().readForResume({...id,...other}),undefined);
  }
  await assert.rejects(f.dir.getFileHandle('zero-video-studio-mp4-v1.bin'));
  const stored=new Uint8Array(f.value!);
  for(const i of [5,stored.length-2]){
    stored[i]^=7;
    assert.equal(await f.start().read(id),undefined);
    stored[i]^=7;
  }
  assert.ok(await f.start().read(id));
  await f.start().disableAndClear();
  assert.equal(f.value,undefined);
  assert.equal(await f.start().read(id),undefined);
});
test('failed or ineligible saves and interrupted writes retain the last valid film',async()=>{
  const f=fixture(),store=f.start();
  assert.ok(await store.save(id,video));
  const next={...id,version:9};
  const old=f.value;
  assert.equal(await store.save(next,{...video,fullSceneClipsUsed:true}),false);
  assert.equal(await store.save(next,{...video,videoDecodeVerified:false}),false);
  assert.equal(await store.save(next,{...video,audioTrackMetadataVerified:false}),false);
  const handle=await f.dir.getFileHandle('zero-completed-mp4-v1.bin');
  const writer=await handle.createWritable();
  await writer.write(video.blob);
  await writer.abort();
  await assert.rejects(writer.close());
  f.fail();
  assert.equal(await store.save(next,video),false);
  assert.equal(f.value,old);
  assert.ok(await store.read(id));
  assert.equal(await store.read(next),undefined);
});
test('a late read or failed readback cannot produce a positive checkpoint result',async()=>{
  let cleared=false;
  const dir=previewExportDirectory('zero-completed-mp4-v1.bin',async action=>{
    if(action==='clear')cleared=true;
    return undefined;
  });
  const store=createVideoExportCheckpointStore(async()=>dir);
  assert.equal(await store.save(id,video),false);
  const ac=new AbortController();ac.abort();
  await assert.rejects(store.read(id,ac.signal),{name:'AbortError'});
  await store.disableAndClear();assert.ok(cleared);
  assert.equal(await store.save(id,video),false);
});
