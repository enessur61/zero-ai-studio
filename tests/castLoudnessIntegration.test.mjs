import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderFilmCast} from '../lib/filmCastAudio.ts';
import {castAudioDigest} from '../lib/castTimeline.mjs';
const sampleRate=8000;
const pcm=amplitude=>Float32Array.from({length:3200},(_,i)=>amplitude*Math.sin(i*.17));
const buffer=data=>({sampleRate,length:data.length,duration:data.length/sampleRate,numberOfChannels:1,getChannelData:()=>data});
const a=pcm(.15),b=pcm(.6);
const turns=[{speakerId:'a',text:'Hallo.',audioAssetId:'a'},{speakerId:'b',text:'Antwort.',audioAssetId:'b'},{speakerId:'b',text:'Alarm!',audioAssetId:'b'}];
const assets=[{id:'a',type:'audio',url:'clip:a'},{id:'b',type:'audio',url:'clip:b'}];
test('real cast preparation emits a balanced WAV and unchanged sample clock without new role requests',async t=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'FileReader');
 t.after(()=>previous?Object.defineProperty(globalThis,'FileReader',previous):Reflect.deleteProperty(globalThis,'FileReader'));
 class Reader{readAsDataURL(blob){blob.arrayBuffer().then(bytes=>{this.result='data:audio/wav;base64,'+Buffer.from(bytes).toString('base64');this.onload();},()=>this.onerror());}}
 Object.defineProperty(globalThis,'FileReader',{configurable:true,value:Reader});
 const inputs=[a.slice(),b.slice()];
 async function render(balance,compact=false){
  const calls=[];
  const mix=await renderFilmCast(turns,assets,{sampleRate,createBuffer:(_c,n)=>buffer(new Float32Array(n))},async url=>{calls.push(url);return buffer(url==='clip:a'?a:b);},async()=>assert.fail('no new role synthesis'),id=>id,undefined,undefined,false,turn=>turn.text==='Alarm!'?'actor-escalating':undefined,balance,compact);
  assert.deepEqual(calls,['clip:a','clip:b']);assert.ok(mix.castTimeline);
  const raw=Buffer.from(mix.audioDataUrl.split(',')[1],'base64');
  assert.equal(raw.readUInt32LE(40),mix.castTimeline.totalSamples*2);
  assert.equal(mix.castTimeline.audioDigest,await castAudioDigest(mix.audioDataUrl));
  return {mix,raw};
 }
 const legacy=await render(false),balanced=await render(true);
 assert.equal(legacy.mix.castTimeline.totalSamples,balanced.mix.castTimeline.totalSamples);
 assert.deepEqual(legacy.mix.castTimeline.spans,balanced.mix.castTimeline.spans);
 assert.notEqual(legacy.mix.castTimeline.audioDigest,balanced.mix.castTimeline.audioDigest);
 const spans=legacy.mix.castTimeline.spans;
 assert.deepEqual(legacy.raw.subarray(44,44+2*spans[0].endSample),balanced.raw.subarray(44,44+2*spans[0].endSample));
 for(const span of spans.slice(1)){
  const index=44+2*(span.startSample+100);
  assert.ok(Math.abs(balanced.raw.readInt16LE(index))<Math.abs(legacy.raw.readInt16LE(index)));
 }
 const compact=await render(true,true);
 const original=balanced.mix.castTimeline.spans,shorter=compact.mix.castTimeline.spans;
 assert.equal(shorter[1].startSample-shorter[0].endSample,800);
 assert.equal(shorter[2].startSample-shorter[1].endSample,480);
 assert.equal(balanced.mix.castTimeline.totalSamples-compact.mix.castTimeline.totalSamples,800);
 for(let i=0;i<original.length;i++){
   assert.equal(original[i].speakerId,shorter[i].speakerId);
   assert.deepEqual(balanced.raw.subarray(44+2*original[i].startSample,44+2*original[i].endSample),compact.raw.subarray(44+2*shorter[i].startSample,44+2*shorter[i].endSample));
 }
 assert.deepEqual(a,inputs[0]);assert.deepEqual(b,inputs[1]);
});
