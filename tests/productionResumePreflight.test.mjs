import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assertNoUnresolvedClipReservations,assertStartedClipTimeline,createDirectorClipJournal} from '../lib/directorClipJobs.ts';
import {productionArchiveId} from '../lib/productionSignature.ts';
import {prepareQwenCast,QWEN_ROLE_MODEL} from '../lib/zeroGpuVoice.ts';
const scenes=[{id:'a',title:'A',durationSec:8.25},{id:'b',title:'B',durationSec:7.75}];
const sig='a'.repeat(64);
function store(){
 const data=new Map();
 return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
}
test('resume locks timing for exact project archive or accepted reservation and rejects unknown jobs',async()=>{
 const s=store();
 assert.equal(await assertNoUnresolvedClipReservations('p',scenes,[],undefined,s),false);
 assert.equal(await assertNoUnresolvedClipReservations('p',scenes,[{id:'foreign',projectId:'other',sceneId:'a'}],undefined,s),false);
 assert.equal(await assertNoUnresolvedClipReservations('p',scenes,[{id:'old',projectId:'p',sceneId:'removed'}],undefined,s),false);
 assert.equal(await assertNoUnresolvedClipReservations('p',scenes,[{id:'existing',projectId:'p',sceneId:'a'}],undefined,s),true);
 const j=createDirectorClipJournal('p','b',s);j.begin(sig,'ltx23','/generate_video');
 await assert.rejects(assertNoUnresolvedClipReservations('p',scenes,[],undefined,s),/Status des vorherigen Videoauftrags unbekannt/);
 const id=await productionArchiveId('p','b',sig);
 assert.equal(await assertNoUnresolvedClipReservations('p',scenes,[{id,projectId:'p',sceneId:'b',productionSignature:sig}],undefined,s),true);
 assert.equal(j.read().eventId,undefined);
 j.accepted(sig,'accepted');assert.equal(await assertNoUnresolvedClipReservations('p',scenes,[],undefined,s),true);
 assert.equal(j.read().eventId,'accepted');
});
test('started cut protects exact order and duration including fractional seconds',()=>{
 assert.doesNotThrow(()=>assertStartedClipTimeline(scenes,scenes.map(s=>({...s,other:true}))));
 for(const changed of [[...scenes].reverse(),[scenes[0]],scenes.map(s=>s.id==='a'?{...s,durationSec:8.25001}:s)])
  assert.throws(()=>assertStartedClipTimeline(scenes,changed),/Schnittgrenzen/);
});
const wav='data:audio/wav;base64,YQ==',fresh='data:audio/wav;base64,Yg==';
const line=(id,text,audioAssetId)=>({id,speechTurns:[{speakerId:'mara',text,...(audioAssetId?{audioAssetId}:{})}]});
const archived={id:'take',type:'audio',url:wav,modelId:QWEN_ROLE_MODEL,sourceText:'Vorhanden.',voiceLabel:'Qwen:Vivian:mara'};
function fixture(){
 let p={id:'p',version:1,scenes:[line('missing','Fehlt.'),line('linked','Vorhanden.','take'),line('auto','Vorhanden.')],assets:[archived]};
 const trace=[];
 const io={validateArchivedTake:async url=>{trace.push('review:'+url);return true;},synthesize:async t=>{trace.push('synth:'+t.text);return fresh;},
  save:async input=>{trace.push('save:'+input.sourceText);const asset={...input,id:'new'};p={...p,version:2,assets:[...p.assets,asset]};return {asset,project:p};}};
 return {p,io,trace};
}
test('later linked and auto-matched archived speech is reviewed once before missing synthesis',async()=>{
 const f=fixture(),p=await prepareQwenCast(f.p,()=> 'Vivian',f.io);
 assert.deepEqual(f.trace,['review:'+wav,'synth:Fehlt.','save:Fehlt.']);
 assert.deepEqual(p.scenes.map(s=>s.speechTurns[0].audioAssetId),['new','take','take']);
 assert.equal(p.assets[0],archived);
});
test('silent or inaccessible archived role blocks new inference without replacing it',async()=>{
 for(const mode of ['silent','network']){
  const f=fixture();f.io.validateArchivedTake=async()=>{if(mode==='network')throw Error('archive read failed');return false;};
  await assert.rejects(prepareQwenCast(f.p,()=> 'Vivian',f.io),mode==='network'?/archive read failed/:/Keine automatische Neuerzeugung/);
  assert.deepEqual(f.trace,[]);
 }
});
