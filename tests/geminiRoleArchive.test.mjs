import {test} from 'node:test';
import assert from 'node:assert/strict';
import {archiveGeminiRoleTake,geminiRoleArchiveLabel} from '../src/zero/memory/geminiRoleArchive.ts';
const input={projectId:'p',speakerId:'mara',text:'Ich bin hier.',spoken:'Ich bin hier.',voice:'Kore',direction:'actor-quiet'};
const wav='data:audio/wav;base64,YQ==';
function fixture(){
  let current={id:'p',version:1,status:'In Produktion',directorVoice:'gemini',assets:[]}, remote=current;
  const data=new Map(), trace=[];
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  const io={current:()=>current,refresh:async()=>{trace.push('refresh');return remote;},ready:async()=>{trace.push('ready');},synthesize:async()=>{trace.push('synth');return wav;},validate:async()=>{trace.push('validate');return true;},save:async a=>{trace.push('save');const asset={...a,id:'a'+(remote.assets.length+1)};remote={...remote,assets:[...remote.assets,asset]};return {asset,project:remote};},accept:p=>{trace.push('accept');current=p;},storage};
  return {io,trace,data,remote:()=>remote,set:p=>{current=p;remote=p;}};
}
test('new recording saved and confirmed before returning; reload reuses archive without inference',async()=>{
  const f=fixture();assert.equal(await archiveGeminiRoleTake(input,f.io,true),wav);
  assert.deepEqual(f.trace,['ready','synth','validate','save','accept']);
  const g=fixture();g.set(f.remote());assert.equal(await archiveGeminiRoleTake(input,g.io,true),wav);assert.deepEqual(g.trace,['validate']);
});
test('identity separates speakers, exact text, expansion, voices, project and performance',async()=>{
  const labels=await Promise.all([input,...Object.entries({speakerId:'other',text:'Andere Zeile',spoken:'Anders',voice:'Puck',projectId:'other',direction:'actor-urgent'}).map(([k,v])=>({...input,[k]:v}))].map(geminiRoleArchiveLabel));
  assert.equal(new Set(labels).size,labels.length);assert.ok(labels.every(l=>l.length<100&&!l.includes('hier')));
});
test('lost save response recovers exact remote archive with no second synthesis',async()=>{
  const f=fixture(),save=f.io.save;f.io.save=async a=>{await save(a);throw Error('lost response');};
  await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/lost response/);
  assert.equal(await archiveGeminiRoleTake(input,f.io,true),wav);assert.equal(f.trace.filter(x=>x==='synth').length,1);assert.deepEqual(f.trace.slice(-3),['refresh','validate','accept']);
});
test('ambiguous inference cannot trigger another synthesis or alternative',async()=>{
  const f=fixture();f.io.synthesize=async()=>{f.trace.push('synth');throw Error('timeout');};
  await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/timeout/);
  await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/unbestätigt/);assert.equal(f.trace.filter(x=>x==='synth').length,1);
});
test('metadata failure is before reservation, and read-only or completed exports never synthesize',async()=>{
  const f=fixture();f.io.ready=async()=>{throw Error('not eligible');};await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/not eligible/);assert.equal(f.data.size,0);
  await assert.rejects(archiveGeminiRoleTake(input,f.io,false),/freigegeben/);f.set({...f.remote(),status:'Exportiert'});await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/freigegeben/);assert.equal(f.trace.length,0);
});
test('corrupt alias and inaudible archives stop without synthesis',async()=>{
  const f=fixture();await archiveGeminiRoleTake(input,f.io,true);const p=f.remote();f.set({...p,assets:[...p.assets,{...p.assets[0],sourceText:'other'}]});f.trace.length=0;await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/Widersprüchliche/);assert.deepEqual(f.trace,[]);
  f.set(p);f.io.validate=async()=>false;await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/nicht hörbar/);assert.deepEqual(f.trace,[]);
});
test('unconfirmed storage and asset capacity block before a provider call',async()=>{
  const f=fixture();f.io.storage={getItem:()=>null,setItem:()=>{}};await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/nicht bestätigt/);assert.deepEqual(f.trace,['ready']);
  const g=fixture();g.set({...g.remote(),assets:Array.from({length:200},(_,i)=>({id:String(i),type:'audio',url:wav}))});await assert.rejects(archiveGeminiRoleTake(input,g.io,true),/Assetlimit/);assert.deepEqual(g.trace,[]);
});
test('abort and project version change after a request do not authorize reuse of an unconfirmed save',async()=>{
  const f=fixture(),c=new AbortController();f.io.synthesize=async()=>{c.abort();return wav;};await assert.rejects(archiveGeminiRoleTake(input,f.io,true,c.signal),{name:'AbortError'});assert.deepEqual(f.trace,['ready']);assert.equal(f.data.size,1);
  const g=fixture(),save=g.io.save;g.io.save=async a=>{const r=await save(a);return {...r,project:{...r.project,version:2}};};await assert.rejects(archiveGeminiRoleTake(input,g.io,true),/geändert/);assert.ok(!g.trace.includes('accept'));
});
test('returned WAV survives a failed save on the same page without repeating synthesis',async()=>{
  const f=fixture(),save=f.io.save;f.io.pendingAudio=new Map();f.io.save=async()=>{throw Error('offline before save');};
  await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/offline before save/);
  assert.equal(f.io.pendingAudio.size,1);f.io.save=save;
  assert.equal(await archiveGeminiRoleTake(input,f.io,true),wav);
  assert.equal(f.trace.filter(x=>x==='synth').length,1);assert.equal(f.io.pendingAudio.size,0);
});
test('returned WAV after cancellation can be saved later but never bypasses read-only mode',async()=>{
  const f=fixture(),c=new AbortController();f.io.pendingAudio=new Map();f.io.synthesize=async()=>{f.trace.push('synth');c.abort();return wav;};
  await assert.rejects(archiveGeminiRoleTake(input,f.io,true,c.signal),{name:'AbortError'});
  assert.equal(f.io.pendingAudio.size,1);await assert.rejects(archiveGeminiRoleTake(input,f.io,false),/freigegeben/);
  assert.equal(await archiveGeminiRoleTake(input,f.io,true),wav);assert.equal(f.trace.filter(x=>x==='synth').length,1);
});

import {ApiRequestError} from '../lib/api.ts';
const minuteRejection=()=>new ApiRequestError('rate',429,{code:'ZERO_RESOURCE_RATE_LIMITED',providerStarted:false,retryAfterSeconds:61});
test('definitive local minute rejection waits once, uses same key, and saves only the accepted take',async()=>{
  const f=fixture(),keys=[];let now=100000;
  f.io.now=()=>now;f.io.wait=async ms=>{assert.equal(ms,61000);now+=ms;};
  f.io.synthesize=async(_signal,key)=>{keys.push(key);if(keys.length===1)throw minuteRejection();return wav;};
  assert.equal(await archiveGeminiRoleTake(input,f.io,true),wav);
  assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);assert.match(keys[0],/^zero-gemini-role-[0-9a-f]{64}$/);
  assert.equal(f.remote().assets.length,1);
});
test('a second pre-admission rejection stops with durable deferral and resumes the same key later',async()=>{
  const f=fixture(),keys=[];let now=100000;f.io.now=()=>now;f.io.wait=async ms=>{now+=ms;};
  f.io.synthesize=async(_signal,key)=>{keys.push(key);throw minuteRejection();};
  await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/rate/);assert.equal(keys.length,2);assert.match([...f.data.values()][0],/^deferred:/);
  now+=61000;f.io.synthesize=async(_signal,key)=>{keys.push(key);return wav;};
  assert.equal(await archiveGeminiRoleTake(input,f.io,true),wav);assert.equal(new Set(keys).size,1);assert.equal(f.remote().assets.length,1);
});
test('cancellation during the minute wait preserves the safe deferral without a second call',async()=>{
  const f=fixture(),c=new AbortController();let calls=0;f.io.now=()=>100000;
  f.io.synthesize=async()=>{calls++;throw minuteRejection();};f.io.wait=async()=>{c.abort();};
  await assert.rejects(archiveGeminiRoleTake(input,f.io,true,c.signal),{name:'AbortError'});assert.equal(calls,1);assert.match([...f.data.values()][0],/^deferred:/);
});
test('provider 429, ambiguous response and replay metadata never grant pre-admission retry',async()=>{
  for(const payload of [{},{code:'ZERO_RESOURCE_RATE_LIMITED',providerStarted:true,retryAfterSeconds:1},{code:'ZERO_RESOURCE_RATE_LIMITED',providerStarted:false,retryAfterSeconds:61,operation:{status:'UNKNOWN'}}]){
    const f=fixture();let calls=0;f.io.synthesize=async()=>{calls++;throw new ApiRequestError('provider rate',429,payload);};f.io.wait=async()=>{assert.fail('unexpected wait');};
    await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/provider rate/);await assert.rejects(archiveGeminiRoleTake(input,f.io,true),/unbest/);assert.equal(calls,1);
  }
});
