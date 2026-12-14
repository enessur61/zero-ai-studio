import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareFullSceneClips, createSceneArchiveLookup, ltxSceneCut } from '../lib/fullSceneProduction.ts';
import { withDirectorClipJobLock } from '../src/zero/kernel/productionLock.ts';
import { compileProductionGraph, resolveProductionVisuals } from '../lib/productionGraph.ts';
import { executeOrderedMediaWork } from '../src/zero/core/orderedMediaWork.ts';
const scene = (id, durationSec=10) => ({ id, title:id, durationSec });
const clip = new Blob(['fixture'], {type:'video/mp4'});
const url = id => `/api/projects/p/videos/${id}`;
const defer = () => { let resolve; const promise = new Promise(r=>resolve=r); return {promise,resolve}; };
const own = (scope,signal) => (s,run)=>withDirectorClipJobLock(scope+':'+s.id,run,signal);

test('real slot executor holds ownership across lookup, provider, review, archive and progress; competing production cannot enter',async()=>{
  const list=[scene('a'),scene('b')], saved=new Map(), events=[], entered=defer(), release=defer();
  let requests=0;
  const services={
    withSceneLock:own('entire-slot'),
    findArchived:async(s,_signal,previous)=>{events.push('lookup:'+s.id);assert.equal(previous.size,s.id==='a'?0:1);return saved.get(s.id)},
    generate:async(s,_duration,previous)=>{events.push('generate:'+s.id);requests++;if(s.id==='b')assert.equal(previous.get('a'),url('a'));return clip},
    measure:async()=>{events.push('review');return 10},
    archive:async s=>{events.push('archive:'+s.id);if(s.id==='a'){entered.resolve();await release.promise}saved.set(s.id,url(s.id));return url(s.id)},
  };
  const first=prepareFullSceneClips(list,services,n=>events.push('progress:'+n));
  await entered.promise;
  try{await assert.rejects(prepareFullSceneClips(list,services),/bereits.*verarbeitet/);assert.equal(requests,1);assert.deepEqual(events,['lookup:a','generate:a','review','archive:a']);}
  finally{release.resolve();}
  const result=await first;
  assert.deepEqual(events,['lookup:a','generate:a','review','archive:a','progress:1','lookup:b','generate:b','review','archive:b','progress:2']);
  assert.deepEqual([...resolveProductionVisuals(compileProductionGraph(list,'full-clips'),'p',result).clips], [...saved]);
  const resume=await prepareFullSceneClips(list,services);
  assert.deepEqual([...resume],[...saved]);assert.equal(requests,2);
});

test('lock stays held during archive review before a provider could be dispatched',async()=>{
  const entered=defer(),release=defer();const scenes=[scene('a')];let lookups=0;
  const services={withSceneLock:own('review'),findArchived:async()=>{lookups++;entered.resolve();await release.promise;return url('a')},generate:async()=>assert.fail('provider'),measure:async()=>assert.fail('review'),archive:async()=>assert.fail('write')};
  const first=prepareFullSceneClips(scenes,services);await entered.promise;
  try{await assert.rejects(prepareFullSceneClips(scenes,services),/bereits.*verarbeitet/);assert.equal(lookups,1);}finally{release.resolve()}
  assert.equal((await first).get('a'),url('a'));
});

test('failed review or archive stops following slots and releases lock for explicit recovery',async()=>{
  for(const mode of ['review','archive']){
    const seen=[];const list=[scene('a'),scene('b')];const services={withSceneLock:own(mode),generate:async s=>{seen.push(s.id);return clip},measure:async()=>mode==='review'?1:10,archive:async()=>{throw Error('archive write failed')}};
    await assert.rejects(prepareFullSceneClips(list,services),/nicht vollständig|archive write failed/);
    assert.deepEqual(seen,['a']);
    const recovered=await prepareFullSceneClips(list,{...services,findArchived:async s=>url(s.id),generate:async()=>assert.fail('no new request')});
    assert.equal(recovered.size,2);
  }
});

test('cancellation during review prevents archival and subsequent work, then releases the exact scene lock',async()=>{
  const controller=new AbortController(), seen=[];
  await assert.rejects(prepareFullSceneClips([scene('a'),scene('b')],{withSceneLock:own('abort',controller.signal),generate:async s=>{seen.push(s.id);return clip},measure:async()=>{controller.abort();return 10},archive:async()=>assert.fail('no write')},undefined,controller.signal),{name:'AbortError'});
  assert.deepEqual(seen,['a']);assert.equal(await withDirectorClipJobLock('abort:a',async()=>42),42);
});

test('120-scene locked run uses exactly one slot at a time, skips all archived clips on resume and retains strict cut order',async()=>{
  const list=Array.from({length:120},(_,i)=>scene('s'+i)),saved=new Map(),requested=[];
  const services={withSceneLock:own('long'),findArchived:async(s,_signal,previous)=>{assert.equal(previous.size,Number(s.id.slice(1)));return saved.get(s.id)},generate:async s=>{requested.push(s.id);return clip},measure:async()=>10,archive:async s=>{saved.set(s.id,url(s.id));return url(s.id)}};
  const result=await prepareFullSceneClips(list,services);
  assert.equal(requested.length,120);assert.equal(result.size,120);
  assert.equal(compileProductionGraph(list,'full-clips').durationSec,1200);
  await prepareFullSceneClips(list,services);assert.equal(requested.length,120);
});

test('strict invalid timeline rejects before lock acquisition or any provider work',async()=>{
  const services={withSceneLock:async()=>assert.fail('no lock'),generate:async()=>assert.fail('no request'),measure:async()=>assert.fail('no review'),archive:async()=>assert.fail('no archive')};
  for(const invalid of [[scene('a',.01)], [scene('a',11)], [scene('a'),scene('a')]])await assert.rejects(prepareFullSceneClips(invalid,services));
});

test('stale archive miss refreshes once before another tool can be selected; existing historical signature order preserved',async()=>{
  let refreshes=0;const reviews=[];
  const lookup=createSceneArchiveLookup([],async()=>{refreshes++;return [{signature:'old',url:url('old')}]},async(signature,assets)=>{reviews.push(signature);return assets.find(a=>a.signature===signature)?.url});
  assert.equal(await lookup(['new','old']),url('old'));
  assert.deepEqual(reviews,['new','old','new','old']);
  assert.equal(await lookup(['alternate']),undefined);assert.equal(refreshes,1);
});

test('known archive is reused without refresh; review failure, refresh failure and abort never authorize a miss',async()=>{
  const known=createSceneArchiveLookup(['found'],async()=>assert.fail('no refresh'),async(s,a)=>a.includes(s)?url(s):undefined);
  assert.equal(await known(['found']),url('found'));
  const bad=createSceneArchiveLookup([],async()=>assert.fail('no refresh after review failure'),async()=>{throw Error('review uncertain')});await assert.rejects(bad(['x']),/review uncertain/);
  const missing=createSceneArchiveLookup([],async()=>{throw Error('archive unavailable')},async()=>undefined);await assert.rejects(missing(['x']),/archive unavailable/);
  const c=new AbortController();const cancelled=createSceneArchiveLookup([],async()=>{c.abort();return []},async()=>undefined,c.signal);await assert.rejects(cancelled(['x']),{name:'AbortError'});
});

test('unlocked existing text/image/voice executor still coalesces accepted results and stops on provider failure',async()=>{
  const events=[];
  const result=await executeOrderedMediaWork(['a','b','a','c'],{key:x=>x,execute:async x=>{events.push('request:'+x);if(x==='b')throw Error('quota');return x},accept:(x,_r,reused)=>events.push('accept:'+x+':'+reused),onFailure:()=>true,onStopped:x=>events.push('skip:'+x)});
  assert.deepEqual(result,{requested:2,accepted:2,reused:1,stopped:true});
  assert.deepEqual(events,['request:a','accept:a:false','request:b','accept:a:true','skip:c']);
});

import { createDirectorClipToolSelector } from '../src/zero/intelligence/directorClipTool.ts';
import { assertDirectorMotionPlan, buildDirectorModelPrompt } from '../lib/directorMotionPrompt.ts';
import { FILM_STYLES } from '../lib/filmStyleIntent.ts';

test('current archive lookup and real automatic model selector recover an archived result without readiness or model calls',async()=>{
  for(const [archived,allowSeparate,expected] of [['ltx25audio',true,'ltx25audio'],['ltx23',true,'ltx23'],['ltx25audio',false,'ltx25audio']]){
    let refreshes=0;
    const lookup=createSceneArchiveLookup([],async()=>{refreshes++;return [archived]},async(s,assets)=>assets.includes(s)?url(s):undefined);
    const select=createDirectorClipToolSelector(async()=>assert.fail('no readiness call for archived result'));
    const result=await select({model:'ltx25audio',audio:clip},allowSeparate,async input=>({input,archive:await lookup([input.model])}));
    assert.equal(result.selected.archive,url(expected));assert.equal(result.selected.input.model,expected);assert.equal(result.downgraded,expected==='ltx23');assert.equal(refreshes,1);
  }
});

test('uncertain archive never reaches optional tool selection, required lip sync cannot reuse an alternate',async()=>{
  const select=createDirectorClipToolSelector(async()=>assert.fail('no readiness'));
  const lookup=createSceneArchiveLookup([],async()=>{throw Error('archive unavailable')},async()=>undefined);
  await assert.rejects(select({model:'ltx25audio',audio:clip},true,async input=>({input,archive:await lookup([input.model])})),/archive unavailable/);
  const seen=[];
  const required=createSceneArchiveLookup(['ltx23'],async()=>['ltx23'],async(s,assets)=>{seen.push(s);return assets.includes(s)?url(s):undefined});
  const result=await select({model:'ltx25audio',audio:clip},false,async input=>({input,archive:await required([input.model])}));
  assert.equal(result.selected.input.model,'ltx25audio');assert.equal(result.selected.archive,undefined);assert.deepEqual(seen,['ltx25audio','ltx25audio']);
});

test('complete strict draft motion preflight accepts authored movement and rejects style-only, blank and oversized late scenes before role work',()=>{
  const valid={videoPrompt:'A character walks slowly.',imagePrompt:'a'.repeat(3000),location:'Hallway'};
  assert.doesNotThrow(()=>assertDirectorMotionPlan(Array(120).fill(valid)));
  assert.equal(buildDirectorModelPrompt(valid,false,false).prompt.length,2000);
  assert.ok(buildDirectorModelPrompt(valid,false,false).warning);
  for(const videoPrompt of ['', ' ... ', 'Renderstil: Figur 2D.', FILM_STYLES[0].direction, 'A'.repeat(2001)]){
    assert.throws(()=>assertDirectorMotionPlan([valid,{...valid,videoPrompt}]),/Bewegungsanweisung/);
  }
  const c=new AbortController();c.abort();assert.throws(()=>assertDirectorMotionPlan([valid],c.signal),{name:'AbortError'});
});

test('fractional cut requests cover the actual cumulative CFR duration without changing authored scenes', async () => {
  const list = [scene('a', 1.04), scene('b', 1.1)];
  const original = JSON.stringify(list), requested = [], reviewed = [];
  const clips = await prepareFullSceneClips(list, {
    generate: async (s, seconds) => { requested.push([s.id, seconds]); return clip; },
    measure: async (value, signal, s, duration) => { assert.equal(value, clip); assert.equal(signal, undefined); reviewed.push([s.id,duration]); return 1.2; },
    archive: async s => url(s.id),
  });
  assert.deepEqual(requested, [['a', 1.1], ['b', 1.2]]);
  assert.deepEqual(reviewed, [['a', 1.04], ['b', 1.125]]);
  assert.equal(clips.size, 2);
  assert.equal(JSON.stringify(list), original);
});

test('a generated clip that fits the authored seconds but not the rendered frames cannot be archived', async () => {
  const list = [scene('a', 1.04), scene('b', 1.1), scene('c', 1)];
  const requests = [], writes = [];
  await assert.rejects(prepareFullSceneClips(list, {
    generate: async s => { requests.push(s.id); return clip; },
    measure: async () => 1.1,
    archive: async s => { writes.push(s.id); return url(s.id); },
  }), /nicht vollständig/);
  assert.deepEqual(requests, ['a', 'b']);
  assert.deepEqual(writes, ['a']);
});


test('80-second fractional production combines exact legacy archives and only missing frame-covering requests', async () => {
  const {createVideoFramePlan,VIDEO_EXPORT_FPS}=await import('../lib/videoFramePlan.ts');
  const {prepareDirectorClipIdentity,locateDirectorCutIdentity}=await import('../src/zero/memory/clipPromptIdentity.ts');
  const {productionArchiveId}=await import('../lib/productionSignature.ts');
  const {findCompleteArchivedClip}=await import('../lib/fullSceneClips.ts');
  const list=[8.6,8.6,8.6,8.6,8.6,9.3,9.3,9.3,9.1].map((d,i)=>scene('shot-'+i,d));
  const frames=createVideoFramePlan(list.map(s=>s.durationSec),VIDEO_EXPORT_FPS);
  assert.equal(frames.reduce((sum,f)=>sum+f.frameCount,0),1920);
  const cuts=new Map(list.map((s,i)=>[s.id,ltxSceneCut(s.durationSec,frames[i].durationSec)]));
  assert.ok([...cuts.values()].some(c=>c.requestSec!==c.legacyRequestSec));
  const records=[],durations=new Map(),prepared=new Map(),requests=[];
  const input=(s,seconds)=>({model:'ltx23',prompt:s.title,durationSec:seconds,seed:42});
  const identify=x=>prepareDirectorClipIdentity(x,x.prompt,new Set());
  async function save(s,signature,seconds){
    const id=await productionArchiveId('p',s.id,signature);
    records.push({id,projectId:'p',sceneId:s.id,productionSignature:signature});
    durations.set(url(id),seconds);
    return url(id);
  }
  for(const [i,s] of list.entries())if(i%2===0){
    const cut=cuts.get(s.id),legacy=await identify(input(s,cut.legacyRequestSec));
    await save(s,legacy.signature,cut.requiredDurationSec);
  }
  const services={
    findArchived:async s=>{
      const cut=cuts.get(s.id);
      const lookup=signatures=>createSceneArchiveLookup(records,async()=>records,async(signature,assets)=>
        findCompleteArchivedClip('p',{...s,durationSec:cut.requiredDurationSec,productionSignature:signature},assets,undefined,async u=>durations.get(u)))(signatures);
      const selected=await locateDirectorCutIdentity(input(s,cut.requestSec),identify,lookup,async()=>cut.requestSec!==cut.legacyRequestSec?input(s,cut.legacyRequestSec):undefined);
      prepared.set(s.id,selected);
      return selected.archive;
    },
    generate:async(s,seconds)=>{
      assert.equal(seconds,prepared.get(s.id).input.durationSec);
      requests.push(s.id);
      return new Blob([String(seconds)],{type:'video/mp4'});
    },
    measure:async b=>Number(await b.text()),
    archive:async(s,b)=>save(s,prepared.get(s.id).signature,Number(await b.text())),
  };
  const before=JSON.stringify(list);
  const result=await prepareFullSceneClips(list,services);
  assert.deepEqual([...result.keys()],list.map(s=>s.id));
  assert.deepEqual(requests,['shot-1','shot-3','shot-5','shot-7']);
  assert.equal(records.length,9);
  assert.equal(JSON.stringify(list),before);
  const resumed=await prepareFullSceneClips(list,{...services,generate:async()=>assert.fail('complete archive must be reused')});
  assert.deepEqual([...resumed],[...result]);
});
