import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectLocalCharacterMotion, applyLocalCharacterMotion, assertMotionArchiveClear, canSelectLocalCharacterMotion } from '../lib/localCharacterMotion.mjs';
import { encodeDenseBodyCue, denseBodyTrack, sampleDenseBody } from '../lib/denseMotionTrack.mjs';
import { appendImportedMotionTiming } from '../lib/motionPlayback.mjs';
const row = (n, stride = 26) => Array.from({ length: stride }, (_, i) => i === 1 ? Math.abs(n) : n);
const cue = appendImportedMotionTiming(encodeDenseBodyCue([row(0), row(40), row(-20)], 26), 2, 'speak');
const scene = (id, fields = {}) => ({id, characterIds:['elias'], durationSec: 8, videoPrompt:'Elias spricht. Renderstil: Figur 2D.', audioDataUrl:'data:voice', subtitleText:'Originaltext', ...fields});
// Actual action resolver contract: fixture callback isolates the new selector.
const resolve = prompt => prompt.includes('öffnet die Tür') ? 'door' : prompt.includes('spricht') ? 'speak' : prompt.includes('reagiert') ? 'reaction' : prompt.includes('geht') ? 'walk' : null;
const choose = (scenes, id = 'target') => selectLocalCharacterMotion(scenes, id, resolve);
const source = (id, fields = {}) => scene(id, {videoPrompt: `Elias spricht. Renderstil: Figur 2D. ${cue}`, ...fields});
test('nearest eligible earlier same-character action/style is reused without copying other metadata', () => {
  const old = source('old'), near = source('near'), target = scene('target'), later = source('later');
  const scenes = [old, near, target, later]; const plan = choose(scenes);
  assert.equal(plan.tool, 'reuse'); assert.equal(plan.sourceSceneId, 'near');
  assert.equal(plan.videoPrompt, `${target.videoPrompt} ${cue}`);
  const applied = applyLocalCharacterMotion(scenes, scenes, target.id, plan);
  assert.notEqual(applied, scenes); assert.equal(applied[0], old); assert.equal(applied[1], near); assert.equal(applied[3], later);
  assert.deepEqual(applied[2], {...target, videoPrompt: plan.videoPrompt}); assert.equal(target.videoPrompt.includes('Körperspur'),false);
});
test('existing source sample times and all 26 channels survive actual compiler and changed cut duration', () => {
  const plan = choose([source('source'),scene('target')]); const a = denseBodyTrack(cue), b = denseBodyTrack(plan.videoPrompt);
  assert.deepEqual(b.data,a.data);assert.equal(b.sourceDurationMs,2000);assert.equal(b.stride,26);
  assert.deepEqual(sampleDenseBody(a,.5,2,'speak'),sampleDenseBody(b,.125,8,'speak'));
  assert.deepEqual(sampleDenseBody(a,1,2,'speak'),sampleDenseBody(b,.9,8,'speak'));
});
test('no match selects executable procedural cue rather than pretending to capture motion', () => {
  for (const [text, expected] of [['Elias spricht','dialog'],['Elias reagiert','ruhig'],['Elias geht','ruhig']]) {
    const target=scene('target',{videoPrompt:`${text}. Renderstil: Raum 3D.`});
    assert.deepEqual(choose([target]),{tool:'procedural',videoPrompt:`${target.videoPrompt} Choreografie: ${expected}.`});
  }
});
test('never reuse other character, style, action, media-backed or conflicting source, or future scene', () => {
  const target=scene('target'); const variants=[source('wrong',{characterIds:['other']}),source('wrong',{videoPrompt:`Elias spricht. Renderstil: Raum 3D. ${cue}`}),source('wrong',{videoPrompt:`Elias reagiert. Renderstil: Figur 2D. ${cue}`}),source('wrong',{videoUrl:'blob:clip'}),source('wrong',{imageUrl:'img'}),source('wrong',{videoPrompt:`Elias spricht. Renderstil: Figur 2D. ${cue} Bodenkontakt: fixiert.`})];
  for(const candidate of variants)assert.equal(choose([candidate,target]).tool,'procedural');
  assert.equal(choose([target,source('later')]).tool,'procedural');
});
test('invalid, duplicate, contradictory and protected target never edits anything', () => {
  const target=scene('target');const prompts=['Elias öffnet die Tür. Renderstil: Figur 2D.','Elias spricht.','Elias spricht. Renderstil: Figur 2D. Renderstil: Raum 3D.','Elias spricht. Renderstil: Figur 2D. Choreografie: ruhig.','Elias spricht. Renderstil: Figur 2D. Sprechgestik: dezent.','Elias spricht. Renderstil: Figur 2D. Bewegungszeit: 1000 ms.','Elias spricht. Renderstil: Figur 2D. Ensemble: dialog.',`Elias spricht. Renderstil: Figur 2D. ${cue}`];
  for(const videoPrompt of prompts)assert.equal(choose([scene('target',{videoPrompt})]),undefined);
  for(const fields of [{characterIds:['a','b']},{characterIds:['narrator']},{imageUrl:'image'},{videoUrl:'clip'},{durationSec:NaN}])assert.equal(choose([scene('target',fields)]),undefined);
  assert.equal(choose([target,target]),undefined);assert.equal(choose([target,...Array.from({length:120},(_,i)=>scene('s'+i))]),undefined);
});
test('malformed timing and invalid hex never copied; no rewrite above the 7800 character budget', () => {
  const target=scene('target');for(const bad of [cue.replace('2000 ms','999999 ms'),cue.replace('6464','ff64'),cue+' Bewegungszeit: 1000 ms.'])assert.equal(choose([source('bad',{videoPrompt:`Elias spricht. Renderstil: Figur 2D. ${bad}`}),target]).tool,'procedural');
  assert.equal(choose([scene('target',{videoPrompt:target.videoPrompt+' '+ 'x'.repeat(7790)})]),undefined);
});
test('stale timeline snapshot remains untouched, even when values look the same', () => {
  const snapshot=[source('source'),scene('target')], current=snapshot.slice();const plan=choose(snapshot);
  assert.equal(applyLocalCharacterMotion(current,snapshot,'target',plan),current);
  assert.equal(applyLocalCharacterMotion(snapshot,snapshot,'target',undefined),snapshot);
});
test('motion edit requires confirmed remote and local absence and does not download the body', async () => {
  let localChecks=0, cancelled=false;
  const fetcher=async (url,options)=>{assert.equal(url,'/api/projects/project%2F1/scenes/scene%3F1/video');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');assert.equal(options.credentials,'same-origin');return new Response(null,{status:404});};
  await assertMotionArchiveClear('project/1','scene?1',undefined,fetcher,async()=>{localChecks++;return false;});assert.equal(localChecks,1);
  const stream=new ReadableStream({cancel(){cancelled=true;}});
  await assert.rejects(assertMotionArchiveClear('p','s',undefined,async()=>new Response(stream,{status:200}),async()=>assert.fail('local read')),/Archivclip/);assert.equal(cancelled,true);
  for(const status of [401,403,429,500,503])await assert.rejects(assertMotionArchiveClear('p','s',undefined,async()=>new Response(null,{status}),async()=>assert.fail('local read')),/Archivstatus/);
  for(const present of [true,undefined])await assert.rejects(assertMotionArchiveClear('p','s',undefined,async()=>new Response(null,{status:404}),async()=>present),/Speicherstatus/);
});
test('network, local storage failure and cancellation never authorize a motion edit',async()=>{
  const absent=async()=>new Response(null,{status:404});
  await assert.rejects(assertMotionArchiveClear('p','s',undefined,async()=>{throw Error('offline');},async()=>assert.fail('local read')),/offline/);
  await assert.rejects(assertMotionArchiveClear('p','s',undefined,absent,async()=>{throw Error('blocked');}),/blocked/);
  const c=new AbortController();await assert.rejects(assertMotionArchiveClear('p','s',c.signal,absent,async()=>{c.abort();return false;}),{name:'AbortError'});
  await assert.rejects(assertMotionArchiveClear('p','s',c.signal,()=>assert.fail('fetch'),()=>assert.fail('local read')),{name:'AbortError'});
});
test('cheap UI eligibility and sparse timeline checks reject conflicts without decoding source cues',()=>{
  const target=scene('target');assert.equal(canSelectLocalCharacterMotion(target,resolve),true);
  assert.equal(canSelectLocalCharacterMotion({...target,videoPrompt:target.videoPrompt+' Gangart: vorsichtig.'},resolve),false);
  assert.equal(canSelectLocalCharacterMotion({...target,videoPrompt:'Elias öffnet die Tür. Renderstil: Figur 2D.'},resolve),false);
  const sparse=[target];sparse.length=2;assert.equal(choose(sparse),undefined);
});
