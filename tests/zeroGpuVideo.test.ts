import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkZeroGpuAvailability, generateZeroGpuVideo, ZeroGpuProductionPausedError } from '../lib/zeroGpuVideo.ts';
const base = 'https://lightricks-ltx-2-3.hf.space';
const names = ['input_image','prompt','duration','enhance_prompt','seed','randomize_seed','height','width'];
const goodRuntime = {stage:'RUNNING',hardware:{current:'zero-a10g',requested:'zero-a10g'}};
const json = (v: unknown) => new Response(JSON.stringify(v));
const file = new Uint8Array(1024); file.set([0,0,0,32,102,116,121,112]);
function fixture(options: {runtime?: unknown; params?: string[]; output?: unknown; status?: number; image?: boolean; events?: string} = {}) {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const path = String(url); calls.push(path);
    assert.equal(init?.credentials,'omit'); assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('authorization'),null);
    if (path.endsWith('/runtime')) return json(options.runtime ?? goodRuntime);
    if (path.endsWith('/info')) return json({named_endpoints:{'/generate_video':{parameters:(options.params ?? names).map(parameter_name=>({parameter_name}))}}});
    if (path.endsWith('/upload')) { assert.ok(init?.body instanceof FormData); return json(['/tmp/reference.jpg']); }
    if (path.endsWith('/call/generate_video')) {
      assert.deepEqual(JSON.parse(String(init?.body)).data,[options.image ? {path:'/tmp/reference.jpg',orig_name:'reference.jpg',meta:{_type:'gradio.FileData'}} : null,'Move the actor',3,false,42,false,768,512]);
      return options.status ? new Response('',{status:options.status}) : json({event_id:'abc-123'});
    }
    if (path.endsWith('/abc-123')) return new Response(options.events ?? 'event: heartbeat\r\ndata: null\r\n\r\nevent: complete\ndata: '+JSON.stringify(options.output ?? [{video:{url:base+'/gradio_api/file=/tmp/clip.mp4'}},42])+'\n\n');
    assert.equal(path,base+'/gradio_api/file=/tmp/clip.mp4');
    return new Response(file);
  };
  return {calls,fetcher};
}
test('anonymous official Space contract submits once and returns MP4 container bytes',async()=>{
  const {calls,fetcher}=fixture();
  const clip=await generateZeroGpuVideo({prompt:'Move the actor'},undefined,fetcher);
  assert.equal(clip.type,'video/mp4');assert.equal(clip.size,1024);assert.equal(calls.length,5);
});
test('reference image uses the Gradio upload contract before prediction',async()=>{
  const {calls,fetcher}=fixture({image:true});
  await generateZeroGpuVideo({prompt:'Move the actor',image:new Blob(['image fixture'],{type:'image/jpeg'})},undefined,fetcher);
  assert.ok(calls[2].endsWith('/upload'));assert.equal(calls.length,6);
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
