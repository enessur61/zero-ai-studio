import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readProviderChunk,readProviderMedia} from '../src/zero/core/providerStream.ts';
import {readZeroGpuResult} from '../lib/zeroGpuVideo.ts';
import {ZeroGpuProductionPausedError} from '../lib/zeroGpuDiagnostics.ts';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const bytes=s=>new TextEncoder().encode(s);
const options={maxBytes:8,mimeType:'audio/wav',missingMessage:'missing media',oversizeMessage:'oversized media'};
async function bounded(promise){
  let timer;
  try {return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('provider read stalled')),300);})]);}
  finally {clearTimeout(timer);}
}
function stalledResponse(prefix){
  let entered, cancelled=0, controller;
  const started=new Promise(resolve=>{entered=resolve;});
  const stream=new ReadableStream({
    start(value){controller=value;if(prefix)controller.enqueue(prefix);},
    pull(){entered();return new Promise(()=>{});},
    cancel(){cancelled++;},
  },{highWaterMark:0});
  return {response:new Response(stream),started,get cancelled(){return cancelled;},controller};
}

test('already-aborted read never touches the provider reader',async()=>{
  const signal=AbortSignal.abort(new DOMException('cancelled','AbortError'));
  await assert.rejects(readProviderChunk({read(){assert.fail('read called');}},signal),{name:'AbortError'});
});
test('pending read settles on abort and observes late resolution or rejection',async()=>{
  for(const late of ['resolve','reject']){
    const controller=new AbortController();let finish,fail;
    const pending=readProviderChunk({read:()=>new Promise((resolve,reject)=>{finish=resolve;fail=reject;})},controller.signal);
    controller.abort(new DOMException('cancelled','AbortError'));
    await assert.rejects(bounded(pending),{name:'AbortError'});
    if(late==='resolve')finish({done:false,value:bytes('stale')});else fail(Error('late network failure'));
    await tick();
  }
});
test('actual stalled SSE read aborts and cancels without a terminal quota or busy classification',async()=>{
  const controller=new AbortController(),f=stalledResponse(bytes('event: heartbeat\n\n'));
  const pending=readZeroGpuResult(f.response,controller.signal,'LTX 2.3 (Video)');
  await bounded(f.started);controller.abort(new DOMException('cancelled','AbortError'));
  await assert.rejects(bounded(pending),error=>error.name==='AbortError'&&!(error instanceof ZeroGpuProductionPausedError));
  assert.equal(f.cancelled,1);
});
test('actual SSE parser preserves split CRLF completion and explicit terminal quota classification',async()=>{
  const stream=chunks=>new Response(new ReadableStream({start(c){for(const x of chunks)c.enqueue(bytes(x));c.close();}}));
  const signal=new AbortController().signal;
  assert.deepEqual(await readZeroGpuResult(stream(['event: complete\r','\ndata: [42]\r','\n\r','\n']),signal),[42]);
  await assert.rejects(readZeroGpuResult(stream(['event: error\ndata: "ZeroGPU quota exhausted"\n\n']),signal),error=>error instanceof ZeroGpuProductionPausedError&&error.reason==='quota');
  await assert.rejects(readZeroGpuResult(stream(['event: heartbeat\n\n']),signal),error=>error instanceof ZeroGpuProductionPausedError&&error.reason==='unknown');
});
test('voice and video byte handoff preserves exact chunks, MIME and existing limits',async()=>{
  for(const mimeType of ['audio/wav','video/mp4']){
    const response=new Response(new ReadableStream({start(c){c.enqueue(bytes('abc'));c.enqueue(bytes('def'));c.close();}}));
    const blob=await readProviderMedia(response,new AbortController().signal,{...options,mimeType});
    assert.equal(blob.type,mimeType);assert.equal(blob.size,6);assert.equal(await blob.text(),'abcdef');
  }
});
test('partial stalled voice or video download cancels without publishing a Blob',async()=>{
  for(const mimeType of ['audio/wav','video/mp4']){
    const f=stalledResponse(bytes('abc')),controller=new AbortController();
    const pending=readProviderMedia(f.response,controller.signal,{...options,mimeType});
    await bounded(f.started);controller.abort(new DOMException('expired','TimeoutError'));
    await assert.rejects(bounded(pending),{name:'TimeoutError'});assert.equal(f.cancelled,1);
  }
});
test('declared oversize, actual oversize, missing body and network failure remain terminal',async()=>{
  const signal=new AbortController().signal;
  await assert.rejects(readProviderMedia(new Response('tiny',{headers:{'content-length':'9'}}),signal,options),/oversized media/);
  let cancelled=0;
  const overflow=new Response(new ReadableStream({start(c){c.enqueue(bytes('12345'));c.enqueue(bytes('6789'));},cancel(){cancelled++;}}));
  await assert.rejects(readProviderMedia(overflow,signal,options),/oversized media/);assert.equal(cancelled,1);
  await assert.rejects(readProviderMedia(new Response(null),signal,options),/missing media/);
  const broken=new Response(new ReadableStream({start(c){c.error(Error('network'));}}));
  await assert.rejects(readProviderMedia(broken,signal,options),/network/);
});
