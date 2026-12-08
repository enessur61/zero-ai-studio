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
