import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canMakeCompactCopy, compactSettings, COMPACT_LIMIT, createCompactMp4 } from '../src/zero/studio/compactMp4.ts';

const blob=new Blob([new Uint8Array(COMPACT_LIMIT)],{type:'video/mp4'});
const source={blob,mimeType:'video/mp4',audioPlaybackVerified:false as const,videoDecodeVerified:true,
  hasAudioTrack:true,audioTrackMetadataVerified:true,sizeBytes:blob.size,durationSec:80};

test('a small copy is an option only for an existing checked MP4 above the decimal sharing limit',()=>{
  assert.equal(COMPACT_LIMIT,20_000_000);
  assert.equal(canMakeCompactCopy(source),true);
  assert.equal(canMakeCompactCopy({...source,durationSec:120,hasAudioTrack:false}),true);
  assert.equal(canMakeCompactCopy({...source,durationSec:20}),true);
  for(const field of [{videoDecodeVerified:false},{audioTrackMetadataVerified:false},{blob:undefined},
    {durationSec:NaN},{durationSec:119.9},{durationSec:121},{durationSec:19},{sizeBytes:blob.size-1},
    {blob:blob.slice(0,blob.size-1,blob.type),sizeBytes:blob.size-1},
    {blob:blob.slice(0,blob.size,'video/webm')},{mimeType:'video/webm'}]){
    assert.equal(canMakeCompactCopy({...source,...field}),false);
  }
});

test('24 fps portrait and landscape copies reserve all audio bytes, container overhead and margin',()=>{
  assert.deepEqual(compactSettings(1080,1920,80,900000),{width:720,height:1280,frameRate:24,bitrate:1340000});
  assert.deepEqual(compactSettings(1280,720,80,0),{width:1280,height:720,frameRate:24,bitrate:1340000});
  for(const seconds of [20,80,119,120]){
    const audio=seconds*16000;
    const plan=compactSettings(1920,1080,seconds,audio);
    assert.ok(plan.bitrate*seconds/8+audio+300000<=COMPACT_LIMIT*0.8);
    assert.equal(plan.frameRate,24);
  }
  for(const [w,h,s,a] of [[1000,1000,80,0],[1920,1080,120,7_000_000],[1920,1080,1201,0],
    [720,1280,80,-1],[720,1280,80,NaN],[720,1280,Infinity,0],[0,0,80,0]])assert.throws(()=>compactSettings(w,h,s,a));
});

test('abort before work and a malformed original fail before the video codec or network is needed',async()=>{
  const abort=new AbortController();
  abort.abort();
  let called=false;
  await assert.rejects(createCompactMp4(source,abort.signal,()=>{called=true;}),{name:'AbortError'});
  await assert.rejects(createCompactMp4(source,new AbortController().signal,()=>{called=true;}),/MP4|Box|Spur/);
  assert.equal(called,false);
  assert.equal(source.blob,blob);
});
