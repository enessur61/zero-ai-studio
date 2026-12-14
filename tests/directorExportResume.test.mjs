import assert from 'node:assert/strict';
import {test} from 'node:test';
import {directorResumeIntent,readDirectorResumeMetadata,readSourceClipProvenance,matchesDirectorResume,recoverDirectorExport} from '../lib/directorExportResume.mjs';
const project={id:'p',ownerId:'owner',version:7,updatedAt:'now',status:'Schnittbereit',directorMode:'ltx-full',directorVoice:'qwen',
 directorInput:{mixProjectMusic:true,sendClipReferences:true,sendAudioReferences:true,allowOwnServerCpuMp4:false}};
const settings={strictClipRun:true,localFinish:false,voice:'qwen',localRoleFallback:false,mixProjectMusic:true,sendClipReferences:true,sendAudioReferences:true,allowOwnServerCpuMp4:false};
const intent=directorResumeIntent(project,settings),warnings=['Lippensynchronisation unbestätigt.'];
const manifest={project,fullSceneClipsUsed:true,hasAudioTrack:true,durationSec:80,directorResume:{intent,warnings}};
const video={videoUrl:'blob:restored',durationSec:80,fullSceneClipsUsed:true,videoDecodeVerified:true,audioTrackMetadataVerified:true,hasAudioTrack:true,mimeType:'video/mp4'};
test('canonical strict exports retain the original automatic resume intent',()=>{
 assert.ok(intent);assert.deepEqual(readDirectorResumeMetadata({intent,warnings}),{intent,warnings});
 for(const change of [{localFinish:true},{switchVoice:'device'},{strictClipRun:false},{voice:'piper'},{localRoleFallback:true},{mixProjectMusic:false},{sendClipReferences:false},{sendAudioReferences:false},{allowOwnServerCpuMp4:true}])
  assert.equal(directorResumeIntent(project,{...settings,...change}),undefined);
 for(const change of [{directorMode:'storyboard'},{status:'In Produktion'},{ownerId:undefined},{directorInput:undefined}])
  assert.equal(directorResumeIntent({...project,...change},settings),undefined);
 assert.equal(readDirectorResumeMetadata({intent,warnings:['x'.repeat(1501)]}),undefined);
 assert.equal(readDirectorResumeMetadata({intent:'unknown',warnings:[]}),undefined);
});
test('normal storyboard exports have their own intent and recover without a clip or render job',async()=>{
 const localSettings={...settings,strictClipRun:false,voice:'local',mixProjectMusic:false,sendClipReferences:false,sendAudioReferences:false};
 const storyboard={...project,directorMode:'storyboard',directorVoice:'local',directorInput:localSettings};
 const localIntent=directorResumeIntent(storyboard,localSettings);
 assert.equal(localIntent,JSON.stringify(['director-storyboard-v1','local',false,false,false,false,false]));
 for(const change of [{localFinish:true},{switchVoice:'device'},{strictClipRun:true}])
  assert.equal(directorResumeIntent(storyboard,{...localSettings,...change}),undefined);
 const localManifest={...manifest,project:storyboard,fullSceneClipsUsed:false,directorResume:{intent:localIntent,warnings:[]}};
 assert.equal(matchesDirectorResume({...localManifest,fullSceneClipsUsed:true},storyboard,localIntent,80,true),false);
 assert.equal(matchesDirectorResume({...localManifest,directorResume:undefined},storyboard,localIntent,80,true),false);
 assert.equal(matchesDirectorResume(localManifest,storyboard,intent,80,true),false);
 const restored={...video,fullSceneClipsUsed:false};
 const f=fixture();
 Object.assign(f.io,{
  read:async()=>{f.calls.push('read');return {manifest:localManifest};},
  restore:async()=>{f.calls.push('decode');return restored;},
  confirm:async()=>{f.calls.push('confirm');return storyboard;},
 });
 assert.equal((await recoverDirectorExport(storyboard,localIntent,80,true,f.io)).video,restored);
 assert.deepEqual(f.calls,['read','decode','confirm']);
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
 assert.equal(await recoverDirectorExport(project,intent,80,true,f.io),undefined);assert.deepEqual(f.calls,['read','confirm','decode-failure']);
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
test('in-place project revision changes during decoding cannot publish stale MP4',async()=>{
 const mutable={...project};
 const f=fixture({read:async()=>({manifest:{...manifest,project:{...mutable}}}),restore:async()=>{mutable.version++;return video;},confirm:async()=>mutable});
 await assert.rejects(recoverDirectorExport(mutable,intent,80,true,f.io),/verändert/);
 assert.deepEqual(f.calls,['release:blob:restored']);
});
test('in-place project revision changes during checkpoint read must stop before decoding',async()=>{
 const mutable={...project};
 const f=fixture({read:async()=>{mutable.version++;return {manifest:{...manifest,project:{...mutable}}};},confirm:async()=>mutable});
 await assert.rejects(recoverDirectorExport(mutable,intent,80,true,f.io),/verändert/);
 assert.deepEqual(f.calls,[]);
});
test('verified checkpoint warnings survive changes to the adapter-owned metadata during decoding',async()=>{
 const stored={manifest:{...manifest,directorResume:{intent,warnings:[...warnings]}}};
 const f=fixture({read:async()=>stored,restore:async()=>{stored.manifest.directorResume.warnings.length=0;return video;}});
 const result=await recoverDirectorExport(project,intent,80,true,f.io);
 assert.deepEqual(result.warnings,warnings);
});
test('invalid non-string restored URL fails with the media contract error',async()=>{
 const f=fixture({restore:async()=>({...video,videoUrl:123})});
 await assert.rejects(recoverDirectorExport(project,intent,80,true,f.io),/vollständigen Filmschnitt/);
 assert.deepEqual(f.calls,['read']);
});
test('decode failure after a project revision change cannot trigger fallback',async()=>{
 const mutable={...project};
 const f=fixture({read:async()=>({manifest:{...manifest,project:{...mutable}}}),restore:async()=>{mutable.version++;throw Error('codec');}});
 await assert.rejects(recoverDirectorExport(mutable,intent,80,true,f.io),/verändert/);
 assert.deepEqual(f.calls,[]);
});

test('decode failure after remote project change or revoked access cannot authorize fallback',async()=>{
 for(const confirm of [async()=>({...project,version:8}),async()=>{throw Error('access revoked');}]){
  const f=fixture({restore:async()=>{throw Error('codec');},confirm});
  await assert.rejects(recoverDirectorExport(project,intent,80,true,f.io),/verändert|access revoked/);
  assert.deepEqual(f.calls,['read']);
 }
});
test('optional voice never permits an unexpected audio track in a restored export',async()=>{
 for(const hasAudioTrack of [false,undefined]){
  const f=fixture({restore:async()=>({...video,hasAudioTrack})});
  await assert.rejects(recoverDirectorExport(project,intent,80,false,f.io),/vollständigen Filmschnitt/);
  assert.deepEqual(f.calls,['read','release:blob:restored']);
 }
 assert.equal(matchesDirectorResume({...manifest,hasAudioTrack:undefined},project,intent,80,false),false);
 assert.equal(matchesDirectorResume({...manifest,project:{...project,version:-1}},{...project,version:-1},intent,80,false),false);
});

const sourceClipProvenance={format:1,projectId:project.id,clips:Array.from({length:8},(_,i)=>({sceneId:'scene-'+i,clipId:`aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12,'0')}`,sha256:'a'.repeat(64),sizeBytes:2048,contentType:'video/mp4',frameCount:240}))};
const provenManifest={...manifest,sourceClipProvenance};
test('v1 source provenance is bounded and bound to the exact ordered complete cut',()=>{
 const copy=readSourceClipProvenance(sourceClipProvenance,project.id,80);
 assert.deepEqual(copy,sourceClipProvenance);assert.notEqual(copy.clips,sourceClipProvenance.clips);assert.notEqual(copy.clips[0],sourceClipProvenance.clips[0]);
 for(const value of [null,{}, {...sourceClipProvenance,format:2},{...sourceClipProvenance,projectId:'other'},
  {...sourceClipProvenance,clips:[]},{...sourceClipProvenance,clips:new Array(8)},
  {...sourceClipProvenance,clips:[...sourceClipProvenance.clips.slice(0,7),sourceClipProvenance.clips[0]]}]){
  assert.equal(readSourceClipProvenance(value,project.id,80),undefined);
 }
 for(const change of [{sceneId:' '},{sceneId:'x'.repeat(257)},{clipId:'https://other.invalid'},{sha256:'x'.repeat(64)},{sizeBytes:1023},{sizeBytes:20*1024*1024+1},{contentType:'audio/wav'},{frameCount:239},{frameCount:241}]){
  const bad={...sourceClipProvenance,clips:[{...sourceClipProvenance.clips[0],...change},...sourceClipProvenance.clips.slice(1)]};
  assert.equal(readSourceClipProvenance(bad,project.id,80),undefined);
 }
 assert.equal(matchesDirectorResume(provenManifest,project,intent,80,true),true);
 assert.equal(matchesDirectorResume({...provenManifest,sourceClipProvenance:null},project,intent,80,true),false);
 assert.equal(matchesDirectorResume({...provenManifest,fullSceneClipsUsed:false},project,intent,80,true),false);
});
test('restored strict MP4 must confirm its recorded source cut before publishing',async()=>{
 const f=fixture();
 f.io.read=async()=>{f.calls.push('read');return {manifest:structuredClone(provenManifest)};};
 f.io.confirmSourceClips=async(latest,proof)=>{f.calls.push('sources');assert.equal(latest,project);assert.deepEqual(proof,sourceClipProvenance);proof.clips[0].sha256='b'.repeat(64);};
 const result=await recoverDirectorExport(project,intent,80,true,f.io);
 assert.deepEqual(f.calls,['read','decode','confirm','sources']);
 assert.deepEqual(result.sourceClipProvenance,sourceClipProvenance);
});
test('changed or unavailable sources neither publish nor fall back after a codec failure',async()=>{
 for(const codecFails of [false,true])for(const missingAdapter of [false,true]){
  const f=fixture();
  f.io.read=async()=>{f.calls.push('read');return {manifest:provenManifest};};
  if(codecFails)f.io.restore=async()=>{f.calls.push('decode');throw Error('codec');};
  if(!missingAdapter)f.io.confirmSourceClips=async()=>{f.calls.push('sources');throw Error('archive changed');};
  await assert.rejects(recoverDirectorExport(project,intent,80,true,f.io),/archive changed|Quellclip-Prüfung/);
  assert.deepEqual(f.calls,['read','decode','confirm',...(!missingAdapter?['sources']:[]),...(!codecFails?['release:blob:restored']:[])]);
 }
});
test('source confirmation preserves the original proof and observes cancellation before publication',async()=>{
 const stored={manifest:structuredClone(provenManifest)},controller=new AbortController();
 const f=fixture({read:async()=>stored,restore:async()=>{stored.manifest.sourceClipProvenance.clips[0].sha256='b'.repeat(64);return video;},confirmSourceClips:async(_project,proof)=>{assert.deepEqual(proof,sourceClipProvenance);controller.abort();}});
 await assert.rejects(recoverDirectorExport(project,intent,80,true,f.io,controller.signal),{name:'AbortError'});
 assert.deepEqual(f.calls,['confirm','release:blob:restored']);
});

test('a damaged MP4 body cannot bypass the saved source check or reach the decoder',async()=>{
 for(const sourceChanged of [true,false]){
  const f=fixture();
  f.io.read=async()=>{f.calls.push('read');return {manifest:provenManifest,mediaUnavailable:true};};
  f.io.confirmSourceClips=async(_project,proof)=>{f.calls.push('sources');assert.deepEqual(proof,sourceClipProvenance);if(sourceChanged)throw Error('archive changed');};
  if(sourceChanged)await assert.rejects(recoverDirectorExport(project,intent,80,true,f.io),/archive changed/);
  else assert.equal(await recoverDirectorExport(project,intent,80,true,f.io),undefined);
  assert.deepEqual(f.calls,['read','confirm','sources',...(!sourceChanged?['decode-failure']:[])]);
 }
});

const sourceAudioProvenance={format:1,projectId:project.id,includeVoices:true,voices:[{sceneId:'scene-0',sha256:'c'.repeat(64),sizeBytes:12,speechSha256:'d'.repeat(64)}],music:{sha256:'e'.repeat(64),sizeBytes:42}};
const audioManifest={...provenManifest,sourceAudioProvenance};
test('audio proof is bound to the same ordered cut and the decoded audio track',()=>{
 assert.equal(matchesDirectorResume(audioManifest,project,intent,80,true),true);
 for(const sourceAudioProvenance of [null,{...audioManifest.sourceAudioProvenance,projectId:'other'},
   {...audioManifest.sourceAudioProvenance,voices:[{...audioManifest.sourceAudioProvenance.voices[0],sceneId:'unknown'}]},
   {...audioManifest.sourceAudioProvenance,voices:[{...audioManifest.sourceAudioProvenance.voices[0],speechSha256:'bad'}]},
   {...audioManifest.sourceAudioProvenance,includeVoices:false}]){
  assert.equal(matchesDirectorResume({...audioManifest,sourceAudioProvenance},project,intent,80,true),false);
 }
 assert.equal(matchesDirectorResume({...audioManifest,hasAudioTrack:false},project,intent,80,false),false);
 assert.equal(matchesDirectorResume({...audioManifest,sourceClipProvenance:undefined},project,intent,80,true),false);
});
test('audio conflicts or missing confirmation prevent publishing and regeneration, even with an unreadable MP4',async()=>{
 for(const damaged of [false,true])for(const missingAdapter of [false,true]){
  const f=fixture({read:async()=>({manifest:structuredClone(audioManifest),...(damaged?{mediaUnavailable:true}:{})}),confirmSourceClips:async()=>{}});
  if(!missingAdapter)f.io.confirmSourceAudio=async()=>{throw Error('audio changed');};
  await assert.rejects(recoverDirectorExport(project,intent,80,true,f.io),/audio changed|Tonspur-Prüfung/);
  assert.equal(f.calls.includes('decode-failure'),false);
  assert.equal(f.calls.includes('release:blob:restored'),!damaged);
 }
});
test('recovery retains an independent copy of the exact source audio proof for the rebuild',async()=>{
 const stored={manifest:structuredClone(audioManifest),mediaUnavailable:true};let recovery;
 const f=fixture({read:async()=>stored,confirmSourceClips:async()=>{},confirmSourceAudio:async(_project,proof)=>{assert.deepEqual(proof,sourceAudioProvenance);proof.voices[0].sha256='f'.repeat(64);},onDecodeFailure:value=>{recovery=value;}});
 assert.equal(await recoverDirectorExport(project,intent,80,true,f.io),undefined);
 assert.deepEqual(recovery.sourceAudioProvenance,sourceAudioProvenance);
});

test('scored storyboard recovery binds the archived music and pins it on decoder failure',async()=>{
 const localSettings={...settings,strictClipRun:false,voice:'local',sendClipReferences:false,sendAudioReferences:false};
 const storyboard={...project,directorMode:'storyboard',directorVoice:'local',directorInput:{...localSettings,localScore:1,offlineOnly:true}};
 const localIntent=directorResumeIntent(storyboard,localSettings);
 assert.ok(localIntent);
 const proof={sha256:'a'.repeat(64),sizeBytes:1920044};
 const base={...manifest,project:storyboard,fullSceneClipsUsed:false,directorResume:{intent:localIntent,warnings:[]}};
 assert.equal(matchesDirectorResume(base,storyboard,localIntent,80,true),false);
 const scored={...base,verifiedMusicSource:proof};
 assert.equal(matchesDirectorResume(scored,storyboard,localIntent,80,true),true);
 assert.equal(matchesDirectorResume({...scored,hasAudioTrack:false},storyboard,localIntent,80,true),false);
 const restored={...video,fullSceneClipsUsed:false,verifiedMusicSource:{...proof}};
 let confirmations=0, pinned;
 const f=fixture({read:async()=>({manifest:scored}),restore:async()=>restored,confirm:async()=>storyboard,
  confirmMusicSource:async(p,source)=>{assert.equal(p,storyboard);assert.deepEqual(source,proof);confirmations++;source.sha256='b'.repeat(64);},
  onDecodeFailure:value=>{pinned=value;}});
 assert.equal((await recoverDirectorExport(storyboard,localIntent,80,true,f.io)).video,restored);
 assert.equal(confirmations,1);
 f.io.restore=async()=>({...restored,verifiedMusicSource:undefined});
 await assert.rejects(recoverDirectorExport(storyboard,localIntent,80,true,f.io),/Musikspur/);
 assert.ok(f.calls.includes('release:blob:restored'));
 f.io.restore=async()=>{throw Error('codec');};
 assert.equal(await recoverDirectorExport(storyboard,localIntent,80,true,f.io),undefined);
 assert.deepEqual(pinned.verifiedMusicSource,proof);
 assert.equal(pinned.project,storyboard);
 pinned=undefined;
 f.io.read=async()=>({manifest:scored,mediaUnavailable:true});
 assert.equal(await recoverDirectorExport(storyboard,localIntent,80,true,f.io),undefined);
 assert.deepEqual(pinned.verifiedMusicSource,proof);
 pinned=undefined;
 f.io.confirmMusicSource=async()=>{throw Error('Musikquelle geändert');};
 await assert.rejects(recoverDirectorExport(storyboard,localIntent,80,true,f.io),/Musikquelle/);
 assert.equal(pinned,undefined);
});
