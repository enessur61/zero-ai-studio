import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkZeroGpuAvailability, generateZeroGpuVideo, resumeDirectorZeroGpuVideo, readZeroGpuResult, ZeroGpuProductionPausedError } from '../lib/zeroGpuVideo.ts';
import { createDirectorClipJournal, withDirectorClipJobLock } from '../lib/directorClipJobs.ts';
const base = 'https://lightricks-ltx-2-3.hf.space';
const names = ['input_image','prompt','duration','enhance_prompt','seed','randomize_seed','height','width'];
const goodRuntime = {stage:'RUNNING',hardware:{current:'zero-a10g',requested:'zero-a10g'}};
const json = (v: unknown) => new Response(JSON.stringify(v));
const file = new Uint8Array(1024); file.set([0,0,0,32,102,116,121,112]);
const quota = {status:'available',model:'ltx23',requiredGpuSeconds:75,remainingGpuSeconds:300,accountType:'free',overquotaUsed:0,resetAt:null,reason:'available'};
function fixture(options: {runtime?: unknown; params?: string[]; output?: unknown; status?: number; image?: boolean; events?: string; quota?: unknown} = {}) {
  const calls: string[] = [];
  const providerFetch: typeof fetch = async (url, init) => {
    const path = String(url); calls.push(path);
    assert.equal(init?.credentials,'omit'); assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('authorization'),null);
    if (path.endsWith('/runtime')) return new Response(JSON.stringify(options.runtime ?? goodRuntime),{headers:{'x-ratelimit-remaining':'10'}});
    if (path.endsWith('/info')) return json({named_endpoints:{'/generate_video':{parameters:(options.params ?? names).map(parameter_name=>({parameter_name}))}}});
    if (path.endsWith('/upload')) {
      assert.ok(init?.body instanceof Uint8Array);
      assert.match(new Headers(init?.headers).get('content-type') ?? '',/^multipart\/form-data;\s*boundary=/);
      return json(['/tmp/reference.jpg']);
    }
    if (path.endsWith('/call/generate_video')) {
      assert.deepEqual(JSON.parse(String(init?.body)).data,[options.image ? {path:'/tmp/reference.jpg',orig_name:'reference.jpg',meta:{_type:'gradio.FileData'}} : null,'Move the actor',3,false,42,false,768,512]);
      return options.status ? new Response('',{status:options.status}) : json({event_id:'abc-123'});
    }
    if (path.endsWith('/abc-123')) return new Response(options.events ?? 'event: heartbeat\r\ndata: null\r\n\r\nevent: complete\ndata: '+JSON.stringify(options.output ?? [{video:{url:base+'/gradio_api/file=/tmp/clip.mp4'}},42])+'\n\n');
    assert.equal(path,base+'/gradio_api/file=/tmp/clip.mp4');
    return new Response(file);
  };
  const fetcher: typeof fetch = async (url, init) => {
    const path = String(url);
    if (path.startsWith('/api/zero-gpu/quota?')) {
      assert.equal(init?.credentials,'same-origin');
      return Response.json(options.quota ?? quota);
    }
    if (path === '/api/zero-gpu/provider') {
      assert.equal(init?.credentials,'same-origin');
      assert.equal(new Headers(init?.headers).get('authorization'),null);
      const proxy = JSON.parse(String(init?.body)) as {
        target: string; method: string; contentType: string | null; bodyBase64: string | null;
      };
      return providerFetch(proxy.target, {
        method: proxy.method,
        headers: proxy.contentType ? { 'content-type': proxy.contentType } : undefined,
        body: proxy.bodyBase64 ? Buffer.from(proxy.bodyBase64, 'base64') : undefined,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: init?.signal,
      });
    }
    return providerFetch(url, init);
  };
  return {calls,fetcher};
}
function interruptProviderRequest(provider: ReturnType<typeof fixture>, matches: (target: string, method: string) => boolean): typeof fetch {
  return async (url, init) => {
    if (String(url) === '/api/zero-gpu/provider') {
      const request = JSON.parse(String(init?.body)) as {target: string; method: string};
      if (matches(request.target, request.method)) throw new TypeError('connection interrupted');
    }
    return provider.fetcher(url, init);
  };
}
test('authenticated official Space contract submits once and returns MP4 container bytes',async()=>{
  const {calls,fetcher}=fixture();
  const clip=await generateZeroGpuVideo({prompt:'Move the actor'},undefined,fetcher);
  assert.equal(clip.type,'video/mp4');assert.equal(clip.size,1024);assert.equal(calls.length,5);
});
test('reference image uses the Gradio upload contract before prediction',async()=>{
  const {calls,fetcher}=fixture({image:true});
  await generateZeroGpuVideo({prompt:'Move the actor',image:new Blob(['image fixture'],{type:'image/jpeg'})},undefined,fetcher);
  assert.ok(calls[2].endsWith('/upload'));assert.equal(calls.length,6);
});
test('insufficient or paid quota evidence prevents upload and GPU submission',async()=>{
  for(const snapshot of [
    {...quota,status:'blocked',reason:'insufficient_quota',remainingGpuSeconds:74},
    {...quota,status:'blocked',reason:'paid_account',accountType:'pro-or-team'},
  ]){
    const {calls,fetcher}=fixture({image:true,quota:snapshot});
    await assert.rejects(generateZeroGpuVideo({prompt:'Move the actor',image:new Blob(['image fixture'],{type:'image/jpeg'})},undefined,fetcher),ZeroGpuProductionPausedError);
    assert.equal(calls.length,2);
    assert.equal(calls.some(path=>path.endsWith('/upload')||path.includes('/call/')),false);
  }
});
test('runtime must confirm both requested and current ZeroGPU hardware',async()=>{
  for(const runtime of [{stage:'PAUSED',hardware:goodRuntime.hardware},{stage:'RUNNING',hardware:{current:'a10g-small',requested:'zero-a10g'}},{stage:'RUNNING',hardware:{current:'zero-a10g',requested:'a10g-small'}}]){
    const {calls,fetcher}=fixture({runtime});await assert.rejects(generateZeroGpuVideo({prompt:'Move the actor'},undefined,fetcher),/nicht bestätigt/);assert.equal(calls.length,1);
  }
});
test('API signature drift does not submit a GPU job',async()=>{
  const {calls,fetcher}=fixture({params:['prompt']});await assert.rejects(generateZeroGpuVideo({prompt:'Move the actor'},undefined,fetcher),/API hat sich geändert/);assert.equal(calls.length,2);
});
test('quota rejection has no retry or paid fallback',async()=>{
  for(const status of [402,429]){const {calls,fetcher}=fixture({status});await assert.rejects(generateZeroGpuVideo({prompt:'Move the actor'},undefined,fetcher),ZeroGpuProductionPausedError);assert.equal(calls.length,3);}
});
test('a provider stream error pauses the job without assuming quota exhaustion', async () => {
  const { calls, fetcher } = fixture({ events: 'event: error\ndata: null\n\n' });
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined, fetcher), (error: unknown) =>
    error instanceof ZeroGpuProductionPausedError && /Grund ist unbestätigt/.test(error.message));
  assert.equal(calls.length, 4);
});
test('an explicit GPU quota message pauses without retrying or relaying provider text', async () => {
  const { calls, fetcher } = fixture({ events: 'event: error\ndata: {"message":"You have exceeded your GPU quota"}\n\n' });
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined, fetcher),
    (error: unknown) => error instanceof ZeroGpuProductionPausedError && /ausgeschöpftes ZeroGPU-Kontingent/.test(error.message));
  assert.equal(calls.length, 4);
});
test('reject result URL outside the fixed Space',async()=>{
  const {calls,fetcher}=fixture({output:[{video:{url:'https://example.com/gradio_api/file=/tmp/clip.mp4'}}]});await assert.rejects(generateZeroGpuVideo({prompt:'Move the actor'},undefined,fetcher),/Unerwartete Videoquelle/);assert.equal(calls.length,4);
});
test('abort and invalid inputs do not send a request',async()=>{
  const {calls,fetcher}=fixture();const c=new AbortController();c.abort();await assert.rejects(generateZeroGpuVideo({prompt:'Move the actor'},c.signal,fetcher),{name:'AbortError'});await assert.rejects(generateZeroGpuVideo({prompt:''},undefined,fetcher));assert.equal(calls.length,0);
});

test('availability only reads public runtime and API metadata', async () => {
  const { calls, fetcher } = fixture();
  await checkZeroGpuAvailability('ltx23', undefined, async (url, init) => {
    assert.equal(init?.method ?? 'GET', 'GET');
    assert.equal(init?.body, undefined);
    assert.equal(init?.cache, 'no-store');
    return fetcher(url, init);
  });
  assert.deepEqual(calls, ['https://huggingface.co/api/spaces/Lightricks/LTX-2-3/runtime', base + '/gradio_api/info']);
});

test('availability rejects schema drift and reports metadata throttling without claiming a quota result', async () => {
  const { fetcher } = fixture({ params: ['prompt'] });
  await assert.rejects(checkZeroGpuAvailability('ltx23', undefined, fetcher), /API hat sich geändert/);
  await assert.rejects(checkZeroGpuAvailability('ltx23', undefined, async () => new Response(null, { status: 429 })), /HTTP 429/);
});

test('aborting availability after the runtime request prevents the API request', async () => {
  const { calls, fetcher } = fixture();
  const controller = new AbortController();
  await assert.rejects(checkZeroGpuAvailability('ltx23', controller.signal, async (url, init) => {
    const response = await fetcher(url, init);
    controller.abort();
    return response;
  }), { name: 'AbortError' });
  assert.equal(calls.length, 1);
});

function directorFixture(shouldSave = (_value: string) => true) {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { if (shouldSave(value)) values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  const makeJournal = () => createDirectorClipJournal('project-1', 'scene-1', storage);
  const journal = makeJournal();
  const signature = 'a'.repeat(64);
  const checkpoint = {
    begin: (endpoint: string) => journal.begin(signature, 'ltx23', endpoint),
    accepted: (eventId: string) => journal.accepted(signature, eventId),
    result: (path: string) => journal.result(signature, path),
    rejected: () => journal.clear(signature),
  };
  return { journal, makeJournal, signature, checkpoint };
}

test('reconstructed Director recovers accepted event with GETs only after interrupted events', async () => {
  const { checkpoint, makeJournal, signature } = directorFixture();
  const provider = fixture();
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined,
    interruptProviderRequest(provider, target => target.endsWith('/abc-123')), checkpoint), /Browserzugriff/);
  const recovered = makeJournal().read();
  assert.equal(recovered?.eventId, 'abc-123');
  assert.equal(recovered?.signature, signature);
  const resume = fixture();
  await resumeDirectorZeroGpuVideo(recovered!, undefined, (url, init) => {
    const request = JSON.parse(String(init?.body)) as {method: string};
    assert.equal(request.method, 'GET');
    return resume.fetcher(url, init);
  }, checkpoint);
  assert.deepEqual(resume.calls, [base+'/gradio_api/call/generate_video/abc-123', base+'/gradio_api/file=/tmp/clip.mp4']);
  assert.ok(makeJournal().read()?.resultPath, 'store result location until the archive confirms persistence');
  makeJournal().clear(signature);
  assert.equal(makeJournal().read(), undefined);
});

test('already received result survives an interrupted download without re-reading its event stream', async () => {
  const { checkpoint, journal } = directorFixture();
  const provider = fixture();
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined,
    interruptProviderRequest(provider, target => target.includes('file=')), checkpoint), /Browserzugriff/);
  const retry = fixture();
  await resumeDirectorZeroGpuVideo(journal.read()!, undefined, retry.fetcher, checkpoint);
  assert.deepEqual(retry.calls, [base+'/gradio_api/file=/tmp/clip.mp4']);
});

test('uncertain submission blocks replacement but a definitive HTTP 429 releases checkpoint', async () => {
  const unknown = directorFixture();
  const provider = fixture();
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined,
    interruptProviderRequest(provider, (_target, method) => method === 'POST'), unknown.checkpoint));
  const pending = unknown.journal.read()!;
  assert.equal(pending.eventId, undefined);
  const next = fixture();
  await assert.rejects(resumeDirectorZeroGpuVideo(pending, undefined, next.fetcher), /Status.*unbekannt/);
  assert.deepEqual(next.calls, []);
  assert.throws(() => unknown.journal.begin('b'.repeat(64), 'ltx23', '/generate_video'), /bereits vorgemerkt/);
  const rejected = directorFixture();
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined, fixture({ status: 429 }).fetcher, rejected.checkpoint));
  assert.equal(rejected.journal.read(), undefined);
});

test('tampered recovery targets and overlapping same-scene jobs fail before a provider call', async () => {
  const f = fixture();
  const job = { signature: 'a'.repeat(64), model: 'ltx23' as const, endpoint: '/generate_video', eventId:'existing' };
  await assert.rejects(resumeDirectorZeroGpuVideo({ ...job, endpoint: '/unverified' }, undefined, f.fetcher));
  await assert.rejects(resumeDirectorZeroGpuVideo({ ...job, resultPath: '//example.com/file=/out.mp4' }, undefined, f.fetcher));
  assert.deepEqual(f.calls, []);
  let acquired!: () => void;
  let finish!: () => void;
  const entered = new Promise<void>(resolve => { acquired = resolve; });
  const first = withDirectorClipJobLock('scene', () => new Promise<void>(resolve => { finish = resolve; acquired(); }));
  await entered;
  try {
    await assert.rejects(withDirectorClipJobLock('scene', async () => assert.fail('second run')), /bereits.*verarbeitet/);
  } finally { finish(); }
  await first;
});

test('a confirmed video result path cannot be replaced or contain query credentials', () => {
  const { journal, signature, checkpoint } = directorFixture();
  checkpoint.begin('/generate_video');
  checkpoint.accepted('abc-123');
  for (const invalid of ['/file=clip.mp4?token=secret', '/file=clip.mp4#fragment', '/file=a/../../other', '/file=a\\other']) {
    assert.throws(() => checkpoint.result(invalid), /zugeordnet/);
  }
  checkpoint.result('/gradio_api/file=/tmp/clip.mp4');
  checkpoint.result('/gradio_api/file=/tmp/clip.mp4');
  assert.throws(() => checkpoint.result('/gradio_api/file=/tmp/different.mp4'), /zugeordnet/);
  assert.deepEqual(journal.read(), { signature, model: 'ltx23', endpoint: '/generate_video', eventId: 'abc-123', resultPath: '/gradio_api/file=/tmp/clip.mp4' });
});

test('a directly supplied invalid recovery path never makes a network request', async () => {
  const job = { signature: 'a'.repeat(64), model: 'ltx23' as const, endpoint: '/generate_video', eventId: 'existing' };
  for (const resultPath of ['/file=clip.mp4?token=secret', '/file=clip.mp4#fragment', '/file=a/../../other', base + '/file=clip.mp4', '']) {
    await assert.rejects(resumeDirectorZeroGpuVideo({ ...job, resultPath }, undefined,
      async () => assert.fail('Invalid checkpoint must not access the provider')), /Videoquelle|Videoauftrag/);
  }
});

test('Director submits no generation request if the pending reservation is lost', async () => {
  const { checkpoint, journal } = directorFixture(() => false);
  const methods: string[] = [];
  const provider = fixture();
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined, (url, init) => {
    if (String(url) === '/api/zero-gpu/provider') {
      methods.push((JSON.parse(String(init?.body)) as {method: string}).method);
    }
    return provider.fetcher(url, init);
  }, checkpoint), /checkpoint.*nicht bestätigt/i);
  assert.deepEqual(methods, ['GET', 'GET']);
  assert.equal(journal.read(), undefined);
});

test('lost event checkpoint leaves the prior reservation blocking replacement', async () => {
  const { checkpoint, makeJournal } = directorFixture(value => !JSON.parse(value).eventId);
  const provider = fixture();
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined, provider.fetcher, checkpoint), /checkpoint.*nicht bestätigt/i);
  assert.equal(provider.calls.length, 3);
  const recovered = makeJournal().read();
  assert.ok(recovered);
  assert.equal(recovered.eventId, undefined);
  const retry = fixture();
  await assert.rejects(resumeDirectorZeroGpuVideo(recovered, undefined, retry.fetcher), /Status.*unbekannt/);
  assert.deepEqual(retry.calls, []);
});

test('shared result reader accepts CR-only and arbitrarily split CRLF/UTF-8 without submitting a job', async () => {
  const active = new AbortController().signal;
  for (const newline of ['\n','\r','\r\n']) {
    const message = 'event: heartbeat'+newline+'data: null'+newline+newline+'event: complete'+newline+'data: ["Grüße"]'+newline+newline;
    const bytes = new TextEncoder().encode(message);
    for(let step=1;step<=bytes.length;step++){
      let i=0;
      const stream=new ReadableStream<Uint8Array>({pull(controller){if(i>=bytes.length){controller.close();return;}controller.enqueue(bytes.slice(i,i+step));i+=step;}});
      assert.deepEqual(await readZeroGpuResult(new Response(stream),active),['Grüße']);
    }
  }
});
test('result reader bounds individual events instead of rejecting a valid batch of heartbeats', async () => {
  const active=new AbortController().signal;
  const many='event: heartbeat\ndata: null\n\n'.repeat(10000);
  assert.deepEqual(await readZeroGpuResult(new Response(many+'event: complete\ndata: [42]\n\n'),active),[42]);
  await assert.rejects(readZeroGpuResult(new Response('event: heartbeat\ndata: '+ 'x'.repeat(256001)+'\n\n'),active),/zu groß/);
  await assert.rejects(readZeroGpuResult(new Response('event: complete\ndata: [42]'),active),/ohne Abschlussbestätigung/);
});

test('server quota rejection releases the never-submitted clip journal for an explicit later resume', async () => {
  const director = directorFixture();
  const blocked = fixture();
  let callsToSubmission = 0;
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined, async (url, init) => {
    if (String(url) === '/api/zero-gpu/provider') {
      const request = JSON.parse(String(init?.body)) as { target: string; method: string };
      if (request.method === 'POST' && request.target.endsWith('/call/generate_video')) {
        callsToSubmission++;
        return new Response(null, { status: 403, headers: { 'x-zero-gpu-pre-submission-rejection': 'quota' } });
      }
    }
    return blocked.fetcher(url, init);
  }, director.checkpoint), (e: unknown) => e instanceof ZeroGpuProductionPausedError && e.reason === 'quota' && e.submissionRejected);
  assert.equal(callsToSubmission, 1);
  assert.equal(blocked.calls.length, 2);
  assert.equal(director.makeJournal().read(), undefined);
  const next = fixture();
  await generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined, next.fetcher, director.checkpoint);
  assert.equal(next.calls.filter(url => url.endsWith('/call/generate_video')).length, 1);
  assert.equal(director.makeJournal().read()?.eventId, 'abc-123');
});

test('unmarked provider 403 keeps the uncertain clip journal blocked', async () => {
  const director = directorFixture();
  await assert.rejects(generateZeroGpuVideo({ prompt: 'Move the actor' }, undefined, fixture({ status: 403 }).fetcher, director.checkpoint), /HTTP 403/);
  assert.ok(director.makeJournal().read());
  assert.equal(director.makeJournal().read()?.eventId, undefined);
});
