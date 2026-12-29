import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEarlyZeroGpuQuota, checkPublicZeroGpuContract, checkServerZeroGpuQuota, readZeroGpuJson, verifyZeroGpuContract, zeroGpuRequest, zeroGpuServerFetcher } from '../lib/zeroGpuReadiness.ts';
import { ZeroGpuContractUnavailableError, ZeroGpuProductionPausedError } from '../lib/zeroGpuDiagnostics.ts';
import { checkZeroGpuQuota, proxyZeroGpuProviderRequest, ZeroGpuProxyError } from '../server/zeroGpuQuota.ts';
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

const quotaPayload = (overrides = {}) => ({
  base: 300, current: 300, resetsAt: '2030-01-02T03:04:05.000Z', overquotaUsed: 0, ...overrides,
});
const allowedQuota = (model = 'ltx23', overrides = {}) => ({
  status: 'available', model, requiredGpuSeconds: 75, remainingGpuSeconds: 300,
  accountType: 'free', overquotaUsed: 0, resetAt: '2030-01-02T03:04:05.000Z', reason: 'available', ...overrides,
});

test('authenticated ZeroGPU quota uses the official Hugging Face response contract', async () => {
  let request;
  const result = await checkZeroGpuQuota('ltx23', async (url, init) => {
    request = { url: String(url), init };
    return Response.json(quotaPayload());
  }, { HF_TOKEN: 'synthetic-token', ZERO_GPU_FREE_USE_MODELS: 'ltx23' });
  assert.equal(request.url, 'https://huggingface.co/api/spaces/zero-gpu/quota');
  assert.equal(new Headers(request.init.headers).get('authorization'), 'Bearer synthetic-token');
  assert.equal(request.init.redirect, 'error');
  assert.deepEqual(result, {
    status: 'available', model: 'ltx23', requiredGpuSeconds: 75, remainingGpuSeconds: 300,
    accountType: 'free', overquotaUsed: 0, resetAt: '2030-01-02T03:04:05.000Z', reason: 'available',
  });
});

test('missing or conflicting Hugging Face credentials and malformed quota fail closed', async () => {
  let calls = 0;
  assert.equal((await checkZeroGpuQuota('ltx23', async () => { calls++; return Response.json(quotaPayload()); }, {})).reason, 'credentials_missing');
  assert.equal((await checkZeroGpuQuota('ltx23', async () => { calls++; return Response.json(quotaPayload()); },
    { HF_TOKEN: 'one', HUGGINGFACE_HUB_TOKEN: 'two' })).reason, 'credential_conflict');
  assert.equal(calls, 0);
  for (const response of [
    new Response(JSON.stringify({ base: 300, current: 300 }), { status: 401 }),
    Response.json(quotaPayload({ current: 301 })),
    Response.json(quotaPayload({ resetsAt: 'not-a-date' })),
  ]) {
    assert.equal((await checkZeroGpuQuota('ltx23', async () => response, { HF_TOKEN: 'test-token', ZERO_GPU_FREE_USE_MODELS: 'ltx23' })).status, 'unknown');
  }
});

test('only known free quota, with sufficient remaining GPU-seconds and no overquota use, is allowed', async () => {
  const read = value => checkZeroGpuQuota('ltx23', async () => Response.json(value), { HF_TOKEN: 'test-token', ZERO_GPU_FREE_USE_MODELS: 'ltx23' });
  assert.equal((await read(quotaPayload({ current: 74 }))).reason, 'insufficient_quota');
  assert.equal((await read(quotaPayload({ base: 2400, current: 2400 }))).reason, 'paid_account');
  assert.equal((await read(quotaPayload({ base: 3600, current: 3600 }))).reason, 'paid_account');
  assert.equal((await read(quotaPayload({ overquotaUsed: 1 }))).reason, 'paid_overquota');
  assert.equal((await checkZeroGpuQuota('unreviewed-model', async () => assert.fail('unsupported model must not call HF'),
    { HF_TOKEN: 'test-token', ZERO_GPU_FREE_USE_MODELS: 'ltx23' })).reason, 'unsupported_model');
});

test('an unreported overage cannot authorize speech, reference uploads or clip jobs', async () => {
  const env = { HF_TOKEN: 'synthetic-token', ZERO_GPU_FREE_USE_MODELS: 'qwen3tts,ltx25audio' };
  const audio = 'https://naicoi-ltx25-image-audio-to-video.hf.space/gradio_api';
  for (const overquotaUsed of [null, undefined]) {
    const calls = [];
    const fetcher = async url => {
      calls.push(String(url));
      return Response.json(quotaPayload({ overquotaUsed }));
    };
    const observed = await checkZeroGpuQuota('qwen3tts', fetcher, env);
    assert.equal(observed.status, 'unknown');
    assert.equal(observed.reason, 'invalid_quota');
    for (const [model, target] of [
      ['qwen3tts', 'https://qwen-qwen3-tts.hf.space/gradio_api/call/generate_custom_voice'],
      ['ltx25audio', audio + '/upload'],
      ['ltx25audio', audio + '/call/ltx25_image_audio_to_video_generate'],
    ]) {
      await assert.rejects(proxyZeroGpuProviderRequest({
        model, target, method: 'POST', bodyBase64: 'e30=',
        contentType: target.endsWith('/upload') ? 'multipart/form-data; boundary=fixture' : 'application/json',
      }, fetcher, env), error => error.status === 403 &&
        error.preSubmissionRejection === (target.endsWith('/upload') ? undefined : 'unverified'));
    }
    assert.deepEqual(calls, Array(4).fill('https://huggingface.co/api/spaces/zero-gpu/quota'));
  }
});

test('the client refuses an available balance without explicit zero overage, including an older server response', async () => {
  for (const overquotaUsed of [null, undefined, 1]) {
    await assert.rejects(checkEarlyZeroGpuQuota('ltx23', signal(), async () =>
      Response.json(allowedQuota('ltx23', { overquotaUsed }))), /nicht verifizierbar/);
  }
});

test('authenticated provider proxy binds quota and inference to the same server token', async () => {
  const requests = [];
  const fetcher = async (url, init) => {
    requests.push({ url: String(url), authorization: new Headers(init.headers).get('authorization') });
    if (String(url).endsWith('/quota')) return Response.json(quotaPayload());
    return Response.json({ event_id: 'accepted-1' });
  };
  const response = await proxyZeroGpuProviderRequest({
    model: 'ltx23',
    target: 'https://lightricks-ltx-2-3.hf.space/gradio_api/call/generate_video',
    method: 'POST',
    contentType: 'application/json',
    bodyBase64: 'e30=',
  }, fetcher, { HF_TOKEN: 'synthetic-token', ZERO_GPU_FREE_USE_MODELS: 'ltx23' });
  assert.equal(response.status, 200);
  assert.deepEqual(requests.map(request => request.url), [
    'https://huggingface.co/api/spaces/zero-gpu/quota',
    'https://lightricks-ltx-2-3.hf.space/gradio_api/call/generate_video',
  ]);
  assert.ok(requests.every(request => request.authorization === 'Bearer synthetic-token'));

  let providerCalls = 0;
  await assert.rejects(proxyZeroGpuProviderRequest({
    model: 'ltx23',
    target: 'https://lightricks-ltx-2-3.hf.space/gradio_api/call/generate_video',
    method: 'POST',
    contentType: 'application/json',
    bodyBase64: 'e30=',
  }, async url => {
    if (String(url).endsWith('/quota')) return Response.json(quotaPayload({ base: 2400, current: 2400 }));
    providerCalls++;
    return Response.json({});
  }, { HF_TOKEN: 'synthetic-token', ZERO_GPU_FREE_USE_MODELS: 'ltx23' }), error => error instanceof ZeroGpuProxyError && error.status === 403);
  assert.equal(providerCalls, 0);
});

test('client quota gate trusts only the authenticated same-origin JSON snapshot', async () => {
  const active = signal();
  const snapshot = allowedQuota();
  const available = await checkServerZeroGpuQuota('ltx23', provider, active, async (url, init) => {
    assert.equal(url, '/api/zero-gpu/quota?model=ltx23');
    assert.equal(init.credentials, 'same-origin');
    return Response.json(snapshot, { headers: { 'x-ratelimit-remaining': '0' } });
  });
  assert.equal(available.status, 'available');
  await assert.rejects(checkServerZeroGpuQuota('ltx23', provider, active, async () =>
    Response.json({ ...snapshot, status: 'blocked', reason: 'paid_account', accountType: 'pro-or-team' })),
  error => error instanceof ZeroGpuProductionPausedError && error.reason === 'quota');
  await assert.rejects(checkServerZeroGpuQuota('ltx23', provider, active, async () =>
    Response.json({ ...snapshot, status: 'available', accountType: 'unknown' })), /nicht verifizierbar/);
  await assert.rejects(checkServerZeroGpuQuota('ltx23', provider, active, async () =>
    Response.json({ status: 'available', remainingGpuSeconds: 300 }, { headers: { 'x-ratelimit-remaining': '300' } })),
  /nicht verifizierbar/);
});

test('new-film Qwen and audio quota observations use read-only same-origin requests and fail closed', async () => {
  const calls=[];
  const read=(model, result, active=signal())=>checkEarlyZeroGpuQuota(model,active,async (url,init)=>{
    calls.push(url);
    assert.equal(init.method,'GET');
    assert.equal(init.credentials,'same-origin');
    assert.equal(init.redirect,'error');
    assert.equal(init.cache,'no-store');
    assert.equal(init.body,undefined);
    return Response.json(result);
  });
  await read('qwen3tts',allowedQuota('qwen3tts',{requiredGpuSeconds:60}));
  const audio=allowedQuota('ltx25audio',{requiredGpuSeconds:92});
  await assert.rejects(read('ltx25audio',{...audio,status:'blocked',reason:'insufficient_quota',remainingGpuSeconds:91}),
    error=>error instanceof ZeroGpuProductionPausedError && error.reason==='quota');
  await assert.rejects(read('ltx25audio',{...audio,status:'unknown',reason:'credentials_missing',remainingGpuSeconds:null}),/Hugging-Face-Zugang fehlt.*Kein Auftrag gestartet/);
  await assert.rejects(read('ltx25audio',audio,AbortSignal.abort()),{name:'AbortError'});
  assert.deepEqual(calls,['/api/zero-gpu/quota?model=qwen3tts','/api/zero-gpu/quota?model=ltx25audio','/api/zero-gpu/quota?model=ltx25audio']);
});

test('provider browser requests are tunneled without forwarding client credentials', async () => {
  let forwarded;
  const proxyFetch = zeroGpuServerFetcher('qwen3tts', async (url, init) => {
    forwarded = { url, init, body: JSON.parse(String(init.body)) };
    return new Response('ok');
  });
  const response = await proxyFetch('https://qwen-qwen3-tts.hf.space/gradio_api/call/generate_custom_voice', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: ['line'] }),
  });
  assert.equal(await response.text(), 'ok');
  assert.equal(forwarded.url, '/api/zero-gpu/provider');
  assert.equal(forwarded.init.credentials, 'same-origin');
  assert.equal(new Headers(forwarded.init.headers).has('authorization'), false);
  assert.equal(forwarded.body.model, 'qwen3tts');
  assert.equal(forwarded.body.method, 'POST');
  assert.deepEqual(JSON.parse(Buffer.from(forwarded.body.bodyBase64, 'base64').toString()), { data: ['line'] });
});

test('public runtime and generic rate-limit headers cannot replace personal quota JSON', async () => {
  await assert.rejects(checkServerZeroGpuQuota('ltx23', provider, signal(), async () =>
    Response.json({ remaining: 300 }, { headers: { 'x-zerogpu-quota-remaining': '300', 'x-ratelimit-remaining': '300' } })),
  /nicht verifizierbar/);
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

test('last server quota refusal is definitive before submission, not an unknown provider job', async () => {
  const { serializeZeroGpuProxyError } = await import('../server/zeroGpuQuota.ts');
  const { ZERO_GPU_PRE_SUBMISSION_REJECTION_HEADER } = await import('../lib/zeroGpuQuotaPolicy.ts');
  for (const [payload, expected] of [[quotaPayload({ current: 74 }), 'quota'], [quotaPayload({ current: 301 }), 'unverified']]) {
    let submissions = 0;
    const fetcher = async url => {
      if (String(url).endsWith('/quota')) return Response.json(payload);
      submissions++;
      return Response.json({ event_id: 'never-submit' });
    };
    await assert.rejects(proxyZeroGpuProviderRequest({ model: 'ltx23', target: contract.origin + '/gradio_api/call/generate_video', method: 'POST', contentType: 'application/json', bodyBase64: 'e30=' }, fetcher, { HF_TOKEN: 'synthetic-token', ZERO_GPU_FREE_USE_MODELS: 'ltx23' }), error => {
      assert.ok(error instanceof ZeroGpuProxyError);
      const failure = serializeZeroGpuProxyError(error);
      assert.equal(failure.status, 403);
      assert.equal(failure.headers[ZERO_GPU_PRE_SUBMISSION_REJECTION_HEADER], expected);
      return true;
    });
    assert.equal(submissions, 0);
  }
  assert.equal(serializeZeroGpuProxyError(new ZeroGpuProxyError(403, 'Unreviewed refusal')).headers[ZERO_GPU_PRE_SUBMISSION_REJECTION_HEADER], undefined);
});

test('only the same-origin proxy can release an unsent job using its quota refusal marker', async () => {
  const header = 'x-zero-gpu-pre-submission-rejection';
  const target = contract.origin + '/gradio_api/call/generate_video';
  for (const [status, marker, reason] of [[403, 'quota', 'quota'], [403, 'unverified', 'unknown'], [503, 'unverified', 'unknown']]) {
    const proxy = zeroGpuServerFetcher('ltx23', async url => {
      assert.equal(url, '/api/zero-gpu/provider');
      return new Response(null, { status, headers: { [header]: marker } });
    });
    await assert.rejects(zeroGpuRequest(signal(), proxy, provider)(target, { method: 'POST', body: '{}' }), e => e instanceof ZeroGpuProductionPausedError && e.submissionRejected && e.reason === reason);
  }
  for (const [status, marker] of [[403, undefined], [403, 'unknown'], [502, 'quota']]) {
    const proxy = zeroGpuServerFetcher('ltx23', async () => new Response(null, { status, headers: marker ? { [header]: marker } : {} }));
    await assert.rejects(zeroGpuRequest(signal(), proxy, provider)(target, { method: 'POST', body: '{}' }), e => !(e instanceof ZeroGpuProductionPausedError) && e.message.includes('HTTP'));
  }
  await assert.rejects(zeroGpuRequest(signal(), async () => new Response(null, { status: 403, headers: { [header]: 'quota' } }), provider)(target, { method: 'POST' }), e => !(e instanceof ZeroGpuProductionPausedError));
  const proxy = zeroGpuServerFetcher('ltx23', async () => new Response(null, { status: 403, headers: { [header]: 'quota' } }));
  await assert.rejects(zeroGpuRequest(signal(), proxy, provider)(contract.origin + '/gradio_api/upload', { method: 'POST', body: '{}' }), e => !(e instanceof ZeroGpuProductionPausedError));
});

test('aborting the final quota observation cannot submit an unconfirmed GPU job later', async () => {
  const controller = new AbortController();
  let deliver, entered, submissions = 0, discarded = 0;
  const started = new Promise(resolve => entered = resolve);
  const pending = proxyZeroGpuProviderRequest({ model: 'ltx23', target: contract.origin + '/gradio_api/call/generate_video', method: 'POST', contentType: 'application/json', bodyBase64: 'e30=' }, async url => {
    if (String(url).endsWith('/quota')) { entered(); return new Promise(resolve => deliver = resolve); }
    submissions++; return Response.json({ event_id: 'must-not-start' });
  }, { HF_TOKEN: 'synthetic-token', ZERO_GPU_FREE_USE_MODELS: 'ltx23' }, controller.signal);
  await started;
  controller.abort();
  try { await assert.rejects(within(pending), { name: 'AbortError' }); }
  finally { deliver(new Response(new ReadableStream({ cancel() { discarded++; } }))); }
  await tick();
  assert.equal(submissions, 0);
  assert.equal(discarded, 1);
});

test('browser and server proxy agree on a real pre-submission refusal and the next explicit attempt', async () => {
  const { serializeZeroGpuProxyError } = await import('../server/zeroGpuQuota.ts');
  let quota = 74, observations = 0, submissions = 0;
  const upstream = async url => {
    if (String(url).endsWith('/quota')) { observations++; return Response.json(quotaPayload({ current: quota })); }
    submissions++;
    return Response.json({ event_id: 'accepted-after-reset' });
  };
  const proxy = zeroGpuServerFetcher('ltx23', async (url, init) => {
    assert.equal(url, '/api/zero-gpu/provider');
    try {
      return await proxyZeroGpuProviderRequest(JSON.parse(init.body), upstream, { HF_TOKEN: 'synthetic-token', ZERO_GPU_FREE_USE_MODELS: 'ltx23' }, init.signal);
    } catch (error) {
      if (!(error instanceof ZeroGpuProxyError)) throw error;
      const failure = serializeZeroGpuProxyError(error);
      return Response.json(failure.body, { status: failure.status, headers: failure.headers });
    }
  });
  const request = zeroGpuRequest(signal(), proxy, provider);
  const target = contract.origin + '/gradio_api/call/generate_video';
  await assert.rejects(request(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), e => e instanceof ZeroGpuProductionPausedError && e.submissionRejected && e.reason === 'quota');
  assert.equal(submissions, 0);
  assert.equal(observations, 1);
  quota = 300;
  const accepted = await request(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.deepEqual(await accepted.json(), { event_id: 'accepted-after-reset' });
  assert.equal(submissions, 1);
  assert.equal(observations, 2);
});

test('every media upload needs current free quota and approval for that exact model before bytes leave the studio', async () => {
  const request = { model:'ltx23', target:contract.origin+'/gradio_api/upload', method:'POST',
    contentType:'multipart/form-data; boundary=example', bodyBase64:Buffer.from('--example--').toString('base64') };
  const authorized = { HF_TOKEN:'synthetic-token', ZERO_GPU_FREE_USE_MODELS:'qwen3tts, ltx23' };
  const calls = [];
  let quota = quotaPayload({current:74});
  const provider = async url=>{
    calls.push(String(url).endsWith('/quota')?'quota':'media');
    return Response.json(quota);
  };
  await assert.rejects(proxyZeroGpuProviderRequest(request,provider,authorized),
    e=>e instanceof ZeroGpuProxyError && e.status===403 && !e.preSubmissionRejection);
  assert.deepEqual(calls,['quota']);
  quota = quotaPayload();
  for (const models of [undefined,'','ltx25,ltx25audio','ltx230','*']) {
    const env = {...authorized,ZERO_GPU_FREE_USE_MODELS:models};
    const check = await checkZeroGpuQuota('ltx23',provider,env);
    assert.equal(check.reason,'usage_unconfirmed');
    await assert.rejects(checkServerZeroGpuQuota('ltx23', 'ZeroGPU', signal(), async () => Response.json(check)), /Nutzungsrechte/);
    await assert.rejects(proxyZeroGpuProviderRequest(request,provider,env),{status:403});
    await assert.rejects(proxyZeroGpuProviderRequest({...request,target:contract.origin+'/gradio_api/call/generate_video',
      contentType:'application/json',bodyBase64:'e30='},provider,env),{status:403,preSubmissionRejection:'unverified'});
  }
  assert.deepEqual(calls,['quota']);
  assert.equal((await proxyZeroGpuProviderRequest(request,provider,authorized)).status,200);
  assert.deepEqual(calls,['quota','quota','media']);
  const resume = { model:'ltx23',target:contract.origin+'/gradio_api/call/generate_video/existing-1',
    method:'GET',contentType:null,bodyBase64:null };
  assert.equal((await proxyZeroGpuProviderRequest(resume,provider,{ HF_TOKEN:'synthetic-token' })).status,200);
  assert.deepEqual(calls,['quota','quota','media','media']);
});

test('a positive status cannot override a contradictory billing or authorization reason', async () => {
  for (const reason of ['credentials_missing','paid_account','paid_overquota','invalid_quota','future_status']) {
    await assert.rejects(checkServerZeroGpuQuota('ltx23',provider,signal(),async()=>Response.json(allowedQuota('ltx23',{reason}))),/nicht verifizierbar/);
  }
  for(const [reason, message] of [['credentials_missing',/Zugang fehlt/],['credential_conflict',/widersprüchlich/],['provider_auth',/abgelehnt/]]) {
    await assert.rejects(checkEarlyZeroGpuQuota('ltx23',undefined,async()=>Response.json(allowedQuota('ltx23',{
      status:'unknown',reason,remainingGpuSeconds:null,accountType:'unknown',overquotaUsed:null,resetAt:null
    }))),message);
  }
});

test('verified free shortfall reports exact capacity and reset at both preflight and final refusal', async () => {
  const { serializeZeroGpuProxyError } = await import('../server/zeroGpuQuota.ts');
  const { ZERO_GPU_QUOTA_SHORTFALL_HEADER } = await import('../lib/zeroGpuQuotaPolicy.ts');
  const blocked = allowedQuota('ltx23',{ status:'blocked',reason:'insufficient_quota',remainingGpuSeconds:42 });
  const detailed = e=>e instanceof ZeroGpuProductionPausedError && e.reason==='quota' && /42 GPU-Sekunden verfügbar, mindestens 75 benötigt/.test(e.message) && /Gemeldeter Rücksetzzeitpunkt/.test(e.message);
  await assert.rejects(checkServerZeroGpuQuota('ltx23',provider,signal(),async()=>Response.json(blocked)), e=>detailed(e)&&!e.submissionRejected);
  let observations=0,submissions=0;
  const proxy=zeroGpuServerFetcher('ltx23',async(url,init)=>{
    try { return await proxyZeroGpuProviderRequest(JSON.parse(init.body),async target=>{
      if(String(target).endsWith('/quota')){observations++;return Response.json(quotaPayload({current:42}));}
      submissions++;return Response.json({event_id:'never'});
    },{HF_TOKEN:'synthetic-token',ZERO_GPU_FREE_USE_MODELS:'ltx23'}); }
    catch(e){ const failure=serializeZeroGpuProxyError(e); assert.equal(JSON.parse(failure.headers[ZERO_GPU_QUOTA_SHORTFALL_HEADER]).remainingGpuSeconds,42);return Response.json(failure.body,{status:failure.status,headers:failure.headers}); }
  });
  await assert.rejects(zeroGpuRequest(signal(),proxy,provider)(contract.origin+'/gradio_api/call/generate_video',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),e=>detailed(e)&&e.submissionRejected);
  assert.equal(observations,1);assert.equal(submissions,0);
});
test('malformed shortfalls never change refusal authority; inconsistent available snapshots stay blocked', async()=>{
  const { ZERO_GPU_PRE_SUBMISSION_REJECTION_HEADER:marker, ZERO_GPU_QUOTA_SHORTFALL_HEADER:detail }=await import('../lib/zeroGpuQuotaPolicy.ts');
  const target=contract.origin+'/gradio_api/call/generate_video';
  for(const payload of ['broken',JSON.stringify({model:'qwen3tts',requiredGpuSeconds:60,remainingGpuSeconds:42,resetAt:null}),JSON.stringify({model:'ltx23',requiredGpuSeconds:75,remainingGpuSeconds:75,resetAt:null})]){
    const proxy=zeroGpuServerFetcher('ltx23',async()=>new Response(null,{status:403,headers:{[marker]:'quota',[detail]:payload}}));
    await assert.rejects(zeroGpuRequest(signal(),proxy,provider)(target,{method:'POST',body:'{}'}),e=>e instanceof ZeroGpuProductionPausedError&&e.submissionRejected&&!e.message.includes('GPU-Sekunden verfügbar'));
  }
  for(const overrides of [{remainingGpuSeconds:301},{reason:'insufficient_quota'}]) await assert.rejects(checkServerZeroGpuQuota('ltx23',provider,signal(),async()=>Response.json(allowedQuota('ltx23',overrides))),/nicht verifizierbar/);
  const shortfall={...allowedQuota(),status:'blocked',reason:'insufficient_quota',remainingGpuSeconds:42,resetAt:null};
  await assert.rejects(checkServerZeroGpuQuota('ltx23',provider,signal(),async()=>Response.json(shortfall)),/Rücksetzzeitpunkt nicht bestätigt/);
  await assert.rejects(checkServerZeroGpuQuota('ltx23',provider,signal(),async()=>Response.json({...shortfall,remainingGpuSeconds:74.999})),/74,99 GPU-Sekunden verfügbar/);
  await assert.rejects(checkServerZeroGpuQuota('ltx23',provider,signal(),async()=>Response.json({...shortfall,accountType:'pro-or-team'})),e=>e instanceof ZeroGpuProductionPausedError&&!e.message.includes('GPU-Sekunden verfügbar'));
});

test('shared preview quota is refreshed across Qwen speech, LTX audio uploads, submission and optional LTX 2.3', async () => {
  const env = { HF_TOKEN: 'synthetic-token', ZERO_GPU_FREE_USE_MODELS: 'qwen3tts,ltx25audio,ltx23' };
  const audio = 'https://naicoi-ltx25-image-audio-to-video.hf.space/gradio_api';
  const speech = 'https://qwen-qwen3-tts.hf.space/gradio_api/call/generate_custom_voice';
  const clip = audio + '/call/ltx25_image_audio_to_video_generate';
  const optional = contract.origin + '/gradio_api/call/generate_video';
  for (const remaining of [92, 91]) {
    const balances = [300, 240, 240, remaining, 74];
    const events = [];
    const upstream = async (url, init) => {
      if (String(url) === 'https://huggingface.co/api/spaces/zero-gpu/quota') {
        assert.equal(init.cache, 'no-store');
        const current = balances.shift();
        events.push(current);
        return json({ base: 300, current, overquotaUsed: 0 });
      }
      events.push(String(url));
      return json({});
    };
    const post = (model, target) => proxyZeroGpuProviderRequest({
      model, target, method: 'POST', bodyBase64: 'e30=',
      contentType: target.endsWith('/upload') ? 'multipart/form-data; boundary=fixture' : 'application/json',
    }, upstream, env);
    await post('qwen3tts', speech);
    await post('ltx25audio', audio + '/upload');
    await post('ltx25audio', audio + '/upload');
    if (remaining === 92) await post('ltx25audio', clip);
    else await assert.rejects(post('ltx25audio', clip), { status: 403, preSubmissionRejection: 'quota' });
    await assert.rejects(post('ltx23', optional), { status: 403, preSubmissionRejection: 'quota' });
    assert.deepEqual(events, [300, speech, 240, audio + '/upload', 240, audio + '/upload',
      remaining, ...(remaining === 92 ? [clip] : []), 74]);
  }
});
