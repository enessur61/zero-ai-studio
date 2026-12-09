import {test} from 'node:test';
import assert from 'node:assert/strict';
import {describeDirectorSpeechShot, assertRequiredLipSyncPlan, requiredNewDirectorVideoContracts, reviewNewDirectorVideoContracts} from '../src/zero/compiler/lipSyncPlan.ts';
const turn=(speakerId,text='Hallo.')=>({speakerId,text});
const shot=(characterIds,speechTurns)=>({title:'Neue Einstellung',characterIds,speechTurns,dialogueText:speechTurns.filter(t=>t.speakerId!=='narrator').map(t=>t.text).join(' ')});
const off=shot(['listener'],[turn('caller')]);
const mixed=shot(['actor'],[turn('narrator'),turn('actor'),turn('caller')]);
const pure=shot(['actor'],[turn('actor')]);
const group=shot(['actor','caller'],[turn('actor'),turn('caller')]);
const plan=(scenes,patch={})=>assertRequiredLipSyncPlan({required:true,phase:'structure',sendClipReferences:true,sendAudioReferences:true,useVoice:true,scenes:scenes.map(scene=>({title:scene.title,...describeDirectorSpeechShot(scene,true),hasVoiceAudio:false})),...patch});
test('off-screen telephone dialogue and silent listener shots are ordinary video in a required lip-sync film',()=>{
 for(const scene of [off,shot([],[turn('caller')]),shot(['a','b'],[turn('caller'),turn('narrator')])]){
  assert.deepEqual(describeDirectorSpeechShot(scene,true),{hasCharacterDialogue:false,singleActorDialogue:false,offscreenOnly:true});
  assert.deepEqual(requiredNewDirectorVideoContracts([scene],true,true),['ltx23']);
  assert.doesNotThrow(()=>plan([scene],{sendAudioReferences:false,sendClipReferences:false}));
 }
});
test('single visible actor with multiple off-screen dialogue roles requires audio animation',()=>{
 for(const scene of [pure,mixed]){assert.equal(describeDirectorSpeechShot(scene,true).singleActorDialogue,true);assert.deepEqual(requiredNewDirectorVideoContracts([scene],true,true),['ltx25audio']);assert.doesNotThrow(()=>plan([scene]));}
 assert.throws(()=>plan([mixed],{sendAudioReferences:false}),/Lippenanimation/);
 assert.throws(()=>plan([mixed],{phase:'media'}),/Lippenanimation/);
});
test('multi-face dialogue cannot silently fall back in a required lip-sync film',()=>{
 assert.throws(()=>plan([group]),/Lippenanimation/);assert.throws(()=>requiredNewDirectorVideoContracts([group],true,true),/Lippenanimation/);
 assert.throws(()=>plan([shot(['actor','listener'],[turn('actor')])]),/Lippenanimation/);
});
test('missing or invalid cast is not an explicit off-screen assignment; legacy single actor stays compatible',()=>{
 for(const ids of [undefined,['bad id'],['narrator'],['listener','listener']]){const scene={...off,characterIds:ids};assert.equal(describeDirectorSpeechShot(scene,true).offscreenOnly,false);assert.throws(()=>plan([scene]),/Lippenanimation/);}
 assert.throws(()=>plan([{title:'Legacy',characterIds:[],dialogueText:'Hallo.'}]),/Lippenanimation/);
 assert.doesNotThrow(()=>plan([{title:'Legacy',characterIds:['actor'],dialogueText:'Hallo.'}]));
});
test('optional and excluded historical mixed routes unchanged; optional pure actor stays deferred',()=>{
 assert.equal(describeDirectorSpeechShot(off,false).hasCharacterDialogue,true);
 assert.equal(describeDirectorSpeechShot(mixed,false).singleActorDialogue,false);
 assert.deepEqual(requiredNewDirectorVideoContracts([pure],false,true),[]);
 assert.deepEqual(requiredNewDirectorVideoContracts([pure,mixed],false,true),['ltx23']);
 assert.deepEqual(requiredNewDirectorVideoContracts([pure],false,false),['ltx23']);
});
test('complete new 80s/1200s plans select each necessary adapter only once, without changing scene order or text',async()=>{
 for(const count of [8,120]){const scenes=Array.from({length:count},(_,i)=>({...i%2?mixed:off,durationSec:10}));const before=JSON.stringify(scenes);const models=requiredNewDirectorVideoContracts(scenes,true,true);assert.deepEqual(models,['ltx23','ltx25audio']);assert.equal(scenes.reduce((n,s)=>n+s.durationSec,0),count*10);assert.equal(JSON.stringify(scenes),before);const verified=new Set(['ltx23']),calls=[];await reviewNewDirectorVideoContracts(models,async model=>{calls.push(model)},verified);assert.deepEqual(calls,['ltx25audio']);assert.deepEqual([...verified],models);}
});
test('failed or cancelled metadata check cannot authorize subsequent synthesis or mark unavailable provider verified',async()=>{
 const calls=[],verified=new Set();await assert.rejects(reviewNewDirectorVideoContracts(['ltx23','ltx25audio'],async model=>{calls.push(model);throw Error('not available')},verified),/not available/);assert.deepEqual(calls,['ltx23']);assert.equal(verified.size,0);
 const c=new AbortController();await assert.rejects(reviewNewDirectorVideoContracts(['ltx23','ltx25audio'],async model=>{calls.push(model);c.abort()},verified,c.signal),{name:'AbortError'});assert.equal(verified.size,0);
});
test('malformed explicit roles never grant an off-screen exception or silently discard unknown dialogue',()=>{
 for(const speechTurns of [[{speakerId:'caller',text:4}],[null],[{speakerId:'bad id',text:'Hi'}],Array.from({length:13},()=>turn('caller')),{}]){
  const scene={title:'Invalid role assignment',characterIds:[],speechTurns};
  assert.equal(describeDirectorSpeechShot(scene,true).offscreenOnly,false);
  assert.throws(()=>plan([scene]),/Lippenanimation/);
 }
});

test('non-array character assignments never authorize a single visible speaker', () => {
  for (const characterIds of ['a', {0:'a',length:1}]) {
    const scene = {title:'Malformed cast',characterIds,dialogueText:'Hallo.',speechTurns:[turn('a')]};
    assert.equal(describeDirectorSpeechShot(scene,true).singleActorDialogue,false);
    assert.throws(()=>plan([scene]),/Lippenanimation/);
  }
});

test('sparse cast and speech arrays cannot be interpreted as valid assignments', () => {
  const sparseTurns = {title:'Missing turn',characterIds:['actor'],dialogueText:'Hallo.',speechTurns:Array(1)};
  const sparseCast = {...off,characterIds:Array(1)};
  for (const scene of [sparseTurns,sparseCast]) {
    assert.equal(describeDirectorSpeechShot(scene,true).singleActorDialogue,false);
    assert.equal(describeDirectorSpeechShot(scene,true).offscreenOnly,false);
    assert.throws(()=>plan([scene]),/Lippenanimation/);
  }
});
