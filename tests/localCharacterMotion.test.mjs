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

const batchOptions = (fields = {}) => ({projectId:'p',resolveAction:resolve,eligible:()=>true,isCurrent:()=>true,
  fetcher:async()=>new Response(null,{status:404}),hasLocal:async()=>false,...fields});
const {prepareLocalMotionBatch, applyLocalMotionBatch} = await import('../lib/localCharacterMotion.mjs');
test('film batch uses original source for every target, checks shared source once, and preserves all other media',async()=>{
  const snapshot=[source('source'),scene('a'),scene('b'),scene('other',{characterIds:['other']}),scene('clip',{videoUrl:'blob:clip'})];
  const calls=[];
  const batch=await prepareLocalMotionBatch(snapshot,batchOptions({fetcher:async url=>{calls.push(url.split('/').at(-2));return new Response(null,{status:404});}}));
  assert.deepEqual(calls,['a','source','b','other']);
  assert.deepEqual([batch.reused,batch.procedural,batch.skipped],[2,1,0]);
  const result=applyLocalMotionBatch(snapshot,batch);
  assert.equal(result[0],snapshot[0]);assert.equal(result[4],snapshot[4]);
  for(const i of [1,2])assert.deepEqual(result[i],{...snapshot[i],videoPrompt:snapshot[i].videoPrompt+' '+cue});
  assert.match(result[3].videoPrompt,/Choreografie: dialog/);
  assert.equal(applyLocalMotionBatch(snapshot.slice(),batch)[1],snapshot[1]);
});
test('confirmed archives skip targets and sources, never replace archived clips or silently change their selected tool',async()=>{
  const snapshot=[source('source'),scene('a'),scene('b'),scene('local',{characterIds:['other']}),scene('free',{characterIds:['free']})];
  const calls=[];
  const batch=await prepareLocalMotionBatch(snapshot,batchOptions({fetcher:async url=>{const id=url.split('/').at(-2);calls.push(id);return new Response(null,{status:id==='source'?200:404});},hasLocal:async(_,id)=>id==='local'}));
  assert.deepEqual(calls,['a','source','b','local','free']);
  assert.deepEqual([batch.skipped,batch.reused,batch.procedural],[3,0,1]);
  const result=applyLocalMotionBatch(snapshot,batch);
  assert.deepEqual(result.slice(0,4),snapshot.slice(0,4));assert.notEqual(result[4],snapshot[4]);
});
test('uncertain archive after successful earlier candidate aborts whole batch without mutating snapshot',async()=>{
  const snapshot=[scene('a'),scene('b')];const original=structuredClone(snapshot);
  for(const status of [401,403,429,500])await assert.rejects(prepareLocalMotionBatch(snapshot,batchOptions({fetcher:async url=>new Response(null,{status:url.includes('/b/')?status:404})})),/Archivstatus/);
  await assert.rejects(prepareLocalMotionBatch(snapshot,batchOptions({hasLocal:async(_,id)=>id==='b'?undefined:false})),/Speicherstatus/);
  assert.deepEqual(snapshot,original);
});
test('cancelled or stale project rejects before further archive reads and no batch is published',async()=>{
  const snapshot=[scene('a'),scene('b')];let current=true,calls=0;
  await assert.rejects(prepareLocalMotionBatch(snapshot,batchOptions({isCurrent:()=>current,hasLocal:async()=>{calls++;current=false;return false;}})),/Timeline/);assert.equal(calls,1);
  const c=new AbortController();await assert.rejects(prepareLocalMotionBatch(snapshot,batchOptions({signal:c.signal,hasLocal:async()=>{c.abort();return false;}})),{name:'AbortError'});
});
test('entire 120-scene film uses sequential bounded checks, skips ineligible scene, and refuses duplicate IDs',async()=>{
  const snapshot=Array.from({length:120},(_,i)=>scene('s'+i));let inFlight=0,peak=0,calls=0;
  const batch=await prepareLocalMotionBatch(snapshot,batchOptions({eligible:s=>s.id!=='s5',fetcher:async()=>{calls++;peak=Math.max(peak,++inFlight);await Promise.resolve();inFlight--;return new Response(null,{status:404});}}));
  assert.equal(batch.procedural,119);assert.equal(calls,119);assert.equal(peak,1);assert.equal(applyLocalMotionBatch(snapshot,batch)[5],snapshot[5]);
  await assert.rejects(prepareLocalMotionBatch([snapshot[0],snapshot[0]],batchOptions({fetcher:()=>assert.fail('read')})),/ungültige Timeline/);
  await assert.rejects(prepareLocalMotionBatch([...snapshot,scene('extra')],batchOptions()),/ungültige Timeline/);
});
