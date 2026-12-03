import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertClipCoversScene, ltx23ClipDuration, measureGeneratedClip, prepareFullSceneClips } from '../lib/fullSceneClips.ts';
const scenes = [{id:'a',title:'A',durationSec:5.03},{id:'b',title:'B',durationSec:10}];
const blob = new Blob(['transport fixture'],{type:'video/mp4'});
test('request covers fractional scene without changing its authored duration',()=>{
  assert.equal(ltx23ClipDuration(5.03),5.1); assert.equal(ltx23ClipDuration(10),10); assert.equal(ltx23ClipDuration(.5),1);
  for(const n of [NaN,Infinity,0,10.01]) assert.throws(()=>ltx23ClipDuration(n));
  assert.doesNotThrow(()=>assertClipCoversScene(5.03,scenes[0])); assert.throws(()=>assertClipCoversScene(3,scenes[0]),/Keine Wiederholung/);
});
test('all scenes generated and archived sequentially, with previous archived references',async()=>{
  const order:string[]=[]; const progress:number[]=[];
  const result=await prepareFullSceneClips(scenes,{
    generate:async(s,d,previous)=>{order.push('generate '+s.id);assert.equal(d,s.id==='a'?5.1:10);assert.equal(previous.get('a'),s.id==='b'?'/archive/a':undefined);return blob;},
    measure:async()=>10,
    archive:async(s,b)=>{assert.equal(b,blob);order.push('archive '+s.id);return '/archive/'+s.id;}
  },n=>progress.push(n));
  assert.deepEqual(order,['generate a','archive a','generate b','archive b']);assert.deepEqual(progress,[1,2]);assert.equal(result.size,2);
});
test('preflight rejects any unsupported scene before first quota request',async()=>{
  let calls=0;
  await assert.rejects(prepareFullSceneClips([...scenes,{id:'c',title:'C',durationSec:11}],{generate:async()=>{calls++;return blob;},measure:async()=>10,archive:async()=>'/a'}),/höchstens 10/);assert.equal(calls,0);
});
test('short second clip stops without archiving it or generating third',async()=>{
  const order:string[]=[];let calls=0;
  await assert.rejects(prepareFullSceneClips([...scenes,{id:'c',title:'C',durationSec:5}],{
    generate:async s=>{order.push('generate '+s.id);return blob;},measure:async()=>++calls===1?10:3,archive:async s=>{order.push('archive '+s.id);return '/'+s.id;}
  }),/nicht vollständig/);assert.deepEqual(order,['generate a','archive a','generate b']);
});
test('quota failure, duplicate archive and cancellation cannot produce complete map',async()=>{
  let calls=0; const c=new AbortController();
  await assert.rejects(prepareFullSceneClips(scenes,{generate:async()=>{if(++calls===2)throw Error('quota');return blob;},measure:async()=>10,archive:async()=>'/a'}),/quota/);assert.equal(calls,2);
  await assert.rejects(prepareFullSceneClips(scenes,{generate:async()=>blob,measure:async()=>10,archive:async()=>'/same'}),/eindeutige/);
  await assert.rejects(prepareFullSceneClips(scenes,{generate:async()=>blob,measure:async()=>10,archive:async()=>{c.abort();return '/a';}},undefined,c.signal),{name:'AbortError'});
});
function fixture(error=false){
  class Video extends EventTarget { readyState=2;videoWidth=512;videoHeight=768;duration=5.1;src='';muted=false;playsInline=false;preload='';released=false;load(){if(this.src)this.dispatchEvent(new Event(error?'error':'loadeddata'));}pause(){}removeAttribute(){this.src='';this.released=true;} }
  const video=new Video();return {video,create:()=>video as unknown as HTMLVideoElement};
}
test('media element duration probe uses decoded-frame event and releases source',async()=>{
  const f=fixture();assert.equal(await measureGeneratedClip(blob,undefined,f.create),5.1);assert.equal(f.video.released,true);
  const bad=fixture(true);await assert.rejects(measureGeneratedClip(blob,undefined,bad.create),/dekodiert/);assert.equal(bad.video.released,true);
});

test('director timeline preserves 80 seconds within 10-second shot ceiling',async()=>{
  const {prepareDirectorTimeline}=await import('../server/filmDirectorProduction.ts');
  const source=Array.from({length:8},(_,i)=>({id:String(i),durationSec:i===0?17:9}));
  const planned=prepareDirectorTimeline(source,80,10);
  assert.deepEqual(planned.map(s=>s.id),source.map(s=>s.id));assert.deepEqual(planned.map(s=>s.durationSec),Array(8).fill(10));
  assert.throws(()=>prepareDirectorTimeline(source.slice(0,4),80,10),/Ungültiger/);
  assert.deepEqual(prepareDirectorTimeline(source.slice(0,4),80).map(s=>s.durationSec),Array(4).fill(20));
});
