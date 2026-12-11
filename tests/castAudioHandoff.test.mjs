import {test} from 'node:test';
import assert from 'node:assert/strict';
import {audioFileDataUrl,renderFilmCast} from '../lib/filmCastAudio.ts';
const wavUrl='data:audio/wav;base64,YQ==';
function fixture(t) {
  const before=Object.getOwnPropertyDescriptor(globalThis,'FileReader');
  const readers=[];
  class Reader {
    constructor(){readers.push(this);}
    readAsDataURL(blob){this.blob=blob;}
    abort(){this.aborted=true;this.onabort?.();}
    finish(result=wavUrl){this.result=result;this.onload?.();}
  }
  Object.defineProperty(globalThis,'FileReader',{configurable:true,value:Reader});
  t.after(()=>before?Object.defineProperty(globalThis,'FileReader',before):Reflect.deleteProperty(globalThis,'FileReader'));
  return readers;
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const blob=new Blob(['fixture'],{type:'audio/wav'});
async function bounded(promise){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('read did not settle')),250);})]);}
  finally{clearTimeout(timer);}
}
test('audio handoff preserves valid data and ignores stale callbacks after cancellation',async t=>{
  const readers=fixture(t),controller=new AbortController();
  const pending=audioFileDataUrl(blob,controller.signal);
  const late=readers[0].onload;
  controller.abort(new DOMException('Abbruch','AbortError'));
  await assert.rejects(bounded(pending),{name:'AbortError'});
  assert.equal(readers[0].aborted,true);
  assert.equal(readers[0].onload,null);
  late?.();
  await assert.rejects(audioFileDataUrl(blob,controller.signal),{name:'AbortError'});
  assert.equal(readers.length,1);
  const next=audioFileDataUrl(blob);readers[1].finish();
  assert.equal(await bounded(next),wavUrl);
});
test('browser abort and non-audio data never become archive content',async t=>{
  const readers=fixture(t);
  const pending=audioFileDataUrl(blob);readers[0].abort();
  await assert.rejects(bounded(pending),{name:'AbortError'});
  for(const value of [null,'data:audio/wav;base64,','data:text/plain;base64,YQ==','data:audio/wav;base64,!!!']){
    const job=audioFileDataUrl(blob);readers.at(-1).finish(value);
    await assert.rejects(bounded(job),/Sprachaufnahme/);
  }
});
test('audio conversion deadline settles and aborts the reader',async t=>{
  const readers=fixture(t),deadline=new AbortController();
  const descriptor=Object.getOwnPropertyDescriptor(AbortSignal,'timeout');
  Object.defineProperty(AbortSignal,'timeout',{configurable:true,value:()=>deadline.signal});
  t.after(()=>Object.defineProperty(AbortSignal,'timeout',descriptor));
  const job=audioFileDataUrl(blob);
  deadline.abort(new DOMException('Zeitlimit','TimeoutError'));
  await assert.rejects(bounded(job),/Zeitlimit/);
  assert.equal(readers[0].aborted,true);
});
test('actual roles mixer aborts final WAV handoff and does not synthesize a replacement',async t=>{
  const readers=fixture(t),controller=new AbortController(),sampleRate=8000;
  const pcm=Float32Array.from({length:3200},(_,i)=>.3*Math.sin(i*.17));
  const audio=data=>({sampleRate,length:data.length,duration:data.length/sampleRate,numberOfChannels:1,getChannelData:()=>data});
  const turns=[{speakerId:'a',text:'Hallo.',audioAssetId:'a'}];
  const assets=[{id:'a',type:'audio',url:'clip:a'}];
  const result=renderFilmCast(turns,assets,{sampleRate,createBuffer:(_c,n)=>audio(new Float32Array(n))},async()=>audio(pcm),async()=>assert.fail('no replacement synthesis'),id=>id,controller.signal);
  await tick();assert.equal(readers.length,1);
  controller.abort(new DOMException('Abbruch','AbortError'));
  await assert.rejects(bounded(result),{name:'AbortError'});
  assert.equal(readers[0].aborted,true);
});
