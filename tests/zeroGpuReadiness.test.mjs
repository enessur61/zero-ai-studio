import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPublicZeroGpuContract, readZeroGpuJson, verifyZeroGpuContract, zeroGpuRequest, parseZeroGpuQuotaHeaders, checkPublicZeroGpuRemainingQuota } from '../lib/zeroGpuReadiness.ts';
import { ZeroGpuContractUnavailableError, ZeroGpuProductionPausedError } from '../lib/zeroGpuDiagnostics.ts';
const contract={space:'Lightricks/LTX-2-3',origin:'https://lightricks-ltx-2-3.hf.space',endpoint:'/generate_video',parameters:['prompt','duration']};
const runtime={stage:'RUNNING',hardware:{current:'zero-a10g',requested:'zero-a10g'}};
const info={named_endpoints:{'/generate_video':{parameters:contract.parameters.map(parameter_name=>({parameter_name}))}}};
const json=value=>new Response(JSON.stringify(value));
const signal=()=>new AbortController().signal;
const provider='LTX 2.3 (Video)';
function fixture(runtimeValue=runtime,infoValue=info){
  const calls=[];
  const fetcher=async (url,init)=>{
    calls.push(String(url));assert.equal(init.method??'GET','GET');assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert.equal(init.body,undefined);
    return json(String(url).endsWith('/runtime')?runtimeValue:infoValue);
  };
  return {calls,fetcher};
}
test('readiness verifies exact anonymous public runtime and API contract with only two GETs',async()=>{
  const f=fixture();await checkPublicZeroGpuContract(contract,provider,false,undefined,f.fetcher);
  assert.deepEqual(f.calls,['https://huggingface.co/api/spaces/Lightricks/LTX-2-3/runtime',contract.origin+'/gradio_api/info']);
});
test('explicit incompatible hardware or endpoint drift is distinct from unknown metadata',async()=>{
  for(const state of [{stage:'PAUSED'},{...runtime,hardware:{current:'a10g-small',requested:'zero-a10g'}}]){
    const f=fixture(state);await assert.rejects(checkPublicZeroGpuContract(contract,provider,false,undefined,f.fetcher),ZeroGpuContractUnavailableError);assert.equal(f.calls.length,1);
  }
  for(const value of [null,{},[],{stage:'RUNNING'},{stage:'RUNNING',hardware:{current:'zero-a10g'}}]){
    const f=fixture(value);await assert.rejects(checkPublicZeroGpuContract(contract,provider,false,undefined,f.fetcher),e=>!(e instanceof ZeroGpuContractUnavailableError)&&/unbestätigt/.test(e.message));assert.equal(f.calls.length,1);
  }
  const f=fixture(runtime,{named_endpoints:{}});await assert.rejects(checkPublicZeroGpuContract(contract,provider,false,undefined,f.fetcher),ZeroGpuContractUnavailableError);assert.equal(f.calls.length,2);
});
test('malformed endpoint metadata cannot authorize optional model downgrade',async()=>{
  for(const value of [null,{}, {named_endpoints:[]},{named_endpoints:{'/generate_video':{parameters:null}}},{named_endpoints:{'/generate_video':{parameters:[{}]}}}]){
    const f=fixture(runtime,value);await assert.rejects(checkPublicZeroGpuContract(contract,provider,false,undefined,f.fetcher),e=>!(e instanceof ZeroGpuContractUnavailableError)&&/unbestätigt/.test(e.message));assert.equal(f.calls.length,2);
  }
});
test('audio route accepts only one matching named contract and preserves actual parameter order',async()=>{
  const audio={...contract,endpoint:'/generate',parameters:['image','audio','prompt']};
  const endpoint={parameters:['prompt','image','audio'].map(parameter_name=>({parameter_name}))};
  const f=fixture(runtime,{named_endpoints:{'/generate':endpoint}});const active=signal();
  assert.deepEqual(await verifyZeroGpuContract(audio,zeroGpuRequest(active,f.fetcher,provider),true,provider,active),{endpoint:'/generate',names:['prompt','image','audio']});
  const ambiguous=fixture(runtime,{named_endpoints:{'/generate':endpoint,'/ltx25_image_audio_to_video_generate':endpoint}});
  await assert.rejects(checkPublicZeroGpuContract(audio,provider,true,undefined,ambiguous.fetcher),ZeroGpuContractUnavailableError);
});
test('invalid JSON and oversized declared or actual metadata fail closed without provider retries',async()=>{
  for(const body of ['{','x'.repeat(128*1024+1)]){
    let calls=0;await assert.rejects(checkPublicZeroGpuContract(contract,provider,false,undefined,async()=>{calls++;return new Response(body);}),e=>!(e instanceof ZeroGpuContractUnavailableError)&&/nicht vollständig gelesen/.test(e.message));assert.equal(calls,1);
  }
  let cancelled=0;const r=new Response(new ReadableStream({cancel(){cancelled++;}}),{headers:{'content-length':'10'}});
  await assert.rejects(readZeroGpuJson(r,signal(),provider,9),/nicht vollständig gelesen/);assert.equal(cancelled,1);
  await assert.rejects(readZeroGpuJson(new Response(new Uint8Array([0xc3,0x28])),signal(),provider,16),/nicht vollständig gelesen/);
});
test('stalled JSON body is aborted and cancelled without reaching API contract or submission',async()=>{
  const controller=new AbortController();let entered,cancelled=0,calls=0;
  const started=new Promise(resolve=>entered=resolve);
  const pending=checkPublicZeroGpuContract(contract,provider,false,controller.signal,async()=>{calls++;return new Response(new ReadableStream({pull(){entered();return new Promise(()=>{});},cancel(){cancelled++;}},{highWaterMark:0}));});
  await started;controller.abort();let timer;
  try{await assert.rejects(Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('stalled')),300);})]),{name:'AbortError'});}finally{clearTimeout(timer);}
  assert.equal(calls,1);assert.equal(cancelled,1);
});
test('POST rejection classification unchanged, ambiguous acknowledgements never classify as rejection',async()=>{
  for(const status of [402,429]){
    const request=zeroGpuRequest(signal(),async()=>new Response(null,{status}),provider);
    await assert.rejects(request(contract.origin,{method:'POST'}),e=>e instanceof ZeroGpuProductionPausedError&&e.submissionRejected);
  }
  await assert.rejects(readZeroGpuJson(new Response('broken'),signal(),provider,128*1024),e=>!(e instanceof ZeroGpuProductionPausedError));
  assert.deepEqual(await readZeroGpuJson(json({event_id:'abc-123'}),signal(),provider,128*1024),{event_id:'abc-123'});
});

async function within(promise) {
  let timer;
  try { return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('request stalled')),300);})]); }
  finally {clearTimeout(timer);}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('aborted provider fetch settles before response headers and cancels late response without retry',async()=>{
  const controller=new AbortController();let deliver,calls=0,cancelled=0;
  const request=zeroGpuRequest(controller.signal,()=>{calls++;return new Promise(resolve=>{deliver=resolve;});},provider);
  const pending=request(contract.origin,{method:'POST'});
  controller.abort(new DOMException('expired','TimeoutError'));
  await assert.rejects(within(pending),e=>e.name==='TimeoutError'&&!(e instanceof ZeroGpuProductionPausedError));
  assert.equal(calls,1);
  deliver(new Response(new ReadableStream({cancel(){cancelled++;}}),{status:429}));
  await tick();assert.equal(cancelled,1);assert.equal(calls,1);
});
test('late rejection after cancellation is observed; an already aborted request never starts',async()=>{
  let fail,calls=0;const controller=new AbortController();
  const request=zeroGpuRequest(controller.signal,()=>{calls++;return new Promise((_,reject)=>{fail=reject;});},provider);
  const pending=request(contract.origin);controller.abort();
  await assert.rejects(within(pending),{name:'AbortError'});fail(Error('late network failure'));await tick();
  await assert.rejects(request(contract.origin,{method:'POST'}),{name:'AbortError'});assert.equal(calls,1);
});

test('quota headers distinguish available, exhausted and unknown ZeroGPU state',()=>{
  assert.deepEqual(parseZeroGpuQuotaHeaders(new Headers({'x-ratelimit-remaining':'7','x-ratelimit-reset':'2000000000'})),{
    status:'available',remaining:7,resetAt:'2033-05-18T03:33:20.000Z',
  });
  assert.deepEqual(parseZeroGpuQuotaHeaders(new Headers({'x-zerogpu-quota-remaining':'0'})),{
    status:'exhausted',remaining:0,resetAt:null,
  });
  assert.deepEqual(parseZeroGpuQuotaHeaders(new Headers()),{status:'unknown',remaining:null,resetAt:null});
  assert.deepEqual(parseZeroGpuQuotaHeaders(new Headers({'x-ratelimit-remaining':'-1'})),{status:'unknown',remaining:null,resetAt:null});
});

test('public ZeroGPU quota check fails closed before submission',async()=>{
  const active=new AbortController().signal;
  const available=await checkPublicZeroGpuRemainingQuota(contract,provider,active,async()=>new Response(null,{
    status:200,headers:{'x-ratelimit-remaining':'5'},
  }));
  assert.deepEqual(available,{status:'available',remaining:5,resetAt:null});
  await assert.rejects(checkPublicZeroGpuRemainingQuota(contract,provider,active,async()=>new Response(null,{status:429})),e=>e instanceof ZeroGpuProductionPausedError&&e.reason==='quota');
  await assert.rejects(checkPublicZeroGpuRemainingQuota(contract,provider,active,async()=>new Response(null,{status:200})),/Restkontingent ist nicht verifizierbar/);
});
test('shared bounded media reader cancels a declared oversized or already-aborted body before reading',async()=>{
  const {readProviderMedia}=await import('../src/zero/core/providerStream.ts');
  const options={maxBytes:8,mimeType:'video/mp4',missingMessage:'missing',oversizeMessage:'oversized'};
  for(const aborted of [false,true]){
    let cancelled=0,reads=0;const stream=new ReadableStream({pull(){reads++;},cancel(){cancelled++;}},{highWaterMark:0});
    const response=new Response(stream,{headers:{'content-length':'9'}});
    await assert.rejects(readProviderMedia(response,aborted?AbortSignal.abort():signal(),options),aborted?{name:'AbortError'}:/oversized/);
    assert.equal(cancelled,1);assert.equal(reads,0);
  }
});
