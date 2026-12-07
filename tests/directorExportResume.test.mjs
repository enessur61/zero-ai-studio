import assert from 'node:assert/strict';
import {test} from 'node:test';
import {directorResumeIntent,readDirectorResumeMetadata,matchesDirectorResume,recoverDirectorExport} from '../lib/directorExportResume.mjs';
const project={id:'p',ownerId:'owner',version:7,updatedAt:'now',status:'Schnittbereit',directorMode:'ltx-full',directorVoice:'qwen',
 directorInput:{mixProjectMusic:true,sendClipReferences:true,sendAudioReferences:true,allowOwnServerCpuMp4:false}};
const settings={strictClipRun:true,localFinish:false,voice:'qwen',localRoleFallback:false,mixProjectMusic:true,sendClipReferences:true,sendAudioReferences:true,allowOwnServerCpuMp4:false};
const intent=directorResumeIntent(project,settings),warnings=['Lippensynchronisation unbestätigt.'];
const manifest={project,fullSceneClipsUsed:true,hasAudioTrack:true,durationSec:80,directorResume:{intent,warnings}};
const video={videoUrl:'blob:restored',durationSec:80,fullSceneClipsUsed:true,videoDecodeVerified:true,audioTrackMetadataVerified:true,hasAudioTrack:true,mimeType:'video/mp4'};
test('only canonical strict exports carry automatic resume intent',()=>{
 assert.ok(intent);assert.deepEqual(readDirectorResumeMetadata({intent,warnings}),{intent,warnings});
 for(const change of [{localFinish:true},{switchVoice:'device'},{strictClipRun:false},{voice:'piper'},{localRoleFallback:true},{mixProjectMusic:false},{sendClipReferences:false},{sendAudioReferences:false},{allowOwnServerCpuMp4:true}])
  assert.equal(directorResumeIntent(project,{...settings,...change}),undefined);
 for(const change of [{directorMode:'storyboard'},{status:'In Produktion'},{ownerId:undefined},{directorInput:undefined}])
  assert.equal(directorResumeIntent({...project,...change},settings),undefined);
 assert.equal(readDirectorResumeMetadata({intent,warnings:['x'.repeat(1501)]}),undefined);
 assert.equal(readDirectorResumeMetadata({intent:'unknown',warnings:[]}),undefined);
});
test('old, alternate, incomplete, silent, wrong-duration and stale checkpoints cannot auto resume',()=>{
 assert.equal(matchesDirectorResume(manifest,project,intent,80,true),true);
 for(const change of [{directorResume:undefined},{directorResume:{intent:'wrong',warnings:[]}},{fullSceneClipsUsed:false},{hasAudioTrack:false},{durationSec:79.99},{project:{...project,version:8}},{project:{...project,ownerId:'other'}}])
  assert.equal(matchesDirectorResume({...manifest,...change},project,intent,80,true),false);
 assert.equal(matchesDirectorResume(manifest,project,intent,80+1/24,true),false);
});
function fixture(change={}){
 const calls=[];
 const io={read:async()=>{calls.push('read');return {manifest};},restore:async()=>{calls.push('decode');return video;},confirm:async()=>{calls.push('confirm');return project;},release:url=>calls.push('release:'+url),onDecodeFailure:()=>calls.push('decode-failure'),...change};
 return {calls,io};
}
test('exact completed export uses only read, actual decoder and fresh identity confirmation',async()=>{
 const f=fixture(),result=await recoverDirectorExport(project,intent,80,true,f.io);
 assert.deepEqual(f.calls,['read','decode','confirm']);
 assert.equal(result.video,video);assert.deepEqual(result.warnings,warnings);assert.notEqual(result.warnings,warnings);
 const miss=fixture({read:async()=>({manifest:{...manifest,directorResume:undefined}})});
 assert.equal(await recoverDirectorExport(project,intent,80,true,miss.io),undefined);assert.deepEqual(miss.calls,[]);
});
test('failed decoding falls back; changed project or invalid result releases unpublished URL',async()=>{
 const f=fixture({restore:async()=>{throw Error('codec');}});
 assert.equal(await recoverDirectorExport(project,intent,80,true,f.io),undefined);assert.deepEqual(f.calls,['read','decode-failure']);
 const stale=fixture({confirm:async()=>({...project,version:8})});
 await assert.rejects(recoverDirectorExport(project,intent,80,true,stale.io),/verändert/);
 assert.deepEqual(stale.calls,['read','decode','release:blob:restored']);
 const bad=fixture({restore:async()=>({...video,fullSceneClipsUsed:false})});
 await assert.rejects(recoverDirectorExport(project,intent,80,true,bad.io),/vollständigen Filmschnitt/);
 assert.deepEqual(bad.calls,['read','release:blob:restored']);
});
test('cancellation after decode cannot publish an export or leak its URL',async()=>{
 const controller=new AbortController(),f=fixture({restore:async()=>{controller.abort();return video;}});
 await assert.rejects(recoverDirectorExport(project,intent,80,true,f.io,controller.signal),{name:'AbortError'});
 assert.deepEqual(f.calls,['read','release:blob:restored']);
});
