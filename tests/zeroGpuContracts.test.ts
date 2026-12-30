import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateZeroGpuVideo } from '../lib/zeroGpuVideo.ts';
import { buildAudioDrivenSceneWav } from '../lib/audioDrivenScene.ts';
import { assertShortPcmWav, generateMissingSceneClips, sceneCharacterSeed, zeroGpuContract, type ZeroGpuModel } from '../lib/zeroGpuContracts.ts';
import { ZERO_GPU_FREE_BASE_SECONDS, zeroGpuQuotaRequirement } from '../lib/zeroGpuQuotaPolicy.ts';
const file = new Uint8Array(1024); file.set([0,0,0,32,102,116,121,112]);
const image = new Blob(['image fixture'], {type:'image/jpeg'});
function wav(seconds: number, audible = false) {
  const b = Buffer.alloc(44 + Math.round(seconds * 16000) * 2);
  b.write('RIFF',0); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8); b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20); b.writeUInt16LE(1,22); b.writeUInt32LE(16000,24); b.writeUInt32LE(32000,28); b.writeUInt16LE(2,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(b.length-44,40);
  if (audible) for (let i = 44; i < b.length; i += 2) b.writeInt16LE(Math.round(Math.sin(i / 10) * 4000), i);
  return new Blob([b], {type:'audio/wav'});
}
function mock(model: ZeroGpuModel, expected: unknown[], options: { mismatch?: boolean; failure?: boolean; names?: string[]; endpoint?: string; ambiguous?: boolean; controls?:Record<string,unknown> } = {}) {
  const c = zeroGpuContract(model), calls: string[] = [], uploads: string[] = [];
  const endpoint = options.endpoint ?? c.endpoint;
  const providerFetch: typeof fetch = async (url, init) => {
    const path = String(url); calls.push(path);
    assert.equal(init?.credentials,'omit'); assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('authorization'),null);
    if (path.endsWith('/runtime')) { assert.equal(path,'https://huggingface.co/api/spaces/'+c.space+'/runtime'); return new Response(JSON.stringify({stage:'RUNNING',hardware:{current:'zero-a10g',requested:'zero-a10g'}}),{headers:{'x-ratelimit-remaining':'10'}}); }
    assert.ok(path.startsWith(c.origin + '/'));
    if (path.endsWith('/info')) {
      const signature = { parameters: (options.mismatch ? ['wrong'] : options.names ?? c.parameters).map(parameter_name=>({
        parameter_name, ...(options.controls?.[parameter_name] as object | undefined),
      })) };
      return Response.json({ named_endpoints: { [endpoint]: signature, ...(options.ambiguous && { '/ltx25_image_audio_to_video_generate': signature }) } });
    }
    if (path.endsWith('/upload')) {
      const body = init?.body instanceof Uint8Array ? Buffer.from(init.body).toString('latin1') : '';
      const filename = /filename="([^"]+)"/u.exec(body)?.[1];
      assert.ok(filename);
      uploads.push(filename);
      return Response.json(['/tmp/'+filename]);
    }
    if (path.endsWith('/call'+endpoint)) { assert.deepEqual(JSON.parse(String(init?.body)).data,expected); return options.failure ? new Response('',{status:429}) : Response.json({event_id:'one'}); }
    if (path.endsWith('/call'+endpoint+'/one')) return new Response('event: complete\ndata: '+JSON.stringify([{video:{url:c.origin+'/gradio_api/file=/tmp/clip.mp4'}}])+'\n\n');
    assert.equal(path,c.origin+'/gradio_api/file=/tmp/clip.mp4'); return new Response(file);
  };
  const fetcher: typeof fetch = async (url, init) => {
    const path = String(url);
    if (path.startsWith('/api/zero-gpu/quota?')) {
      assert.equal(init?.credentials,'same-origin'); assert.equal(init?.redirect,'error');
      assert.equal(new Headers(init?.headers).get('authorization'),null);
      assert.equal(new URL(path,'http://localhost').searchParams.get('model'),model);
      const requiredGpuSeconds = zeroGpuQuotaRequirement(model);
      assert.ok(requiredGpuSeconds !== undefined);
      return Response.json({status:'available',model,requiredGpuSeconds,remainingGpuSeconds:ZERO_GPU_FREE_BASE_SECONDS,
        accountType:'free',overquotaUsed:0,resetAt:null,reason:'available'});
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
        signal: init?.signal,
        cache: 'no-store',
      });
    }
    return providerFetch(url,init);
  };
  return {fetcher,calls,uploads};
}
const media = (name:string) => ({path:'/tmp/'+name,orig_name:name,meta:{_type:'gradio.FileData'}});
const wideControls = {
  height: {component:'Number',type:{type:'integer'}},
  width: {component:'Number',type:{type:'integer'}},
  aspect_ratio: {component:'Radio',type:{type:'string',enum:['16:9','1:1','9:16']}},
  resolution: {component:'Dropdown',type:{type:'string',enum:['512p','768p','1080p']}},
};
test('a new widescreen scene requests landscape pixels or named audio framing without changing the generation budget',async()=>{
  const prompt='A crane unfolds in profile';
  const wide=mock('ltx23',[null,prompt,8,false,44,false,512,768],{controls:wideControls});
  await generateZeroGpuVideo({model:'ltx23',prompt,seed:44,durationSec:8,clipLayout:'wide-v1'},undefined,wide.fetcher);
  const names=['audio','image','aspect_ratio','loras','prompt','resolution','seed'];
  const audio=mock('ltx25audio',[media('speech.wav'),media('reference.jpg'),'16:9',null,prompt,'512p',73],
    {names,endpoint:'/ltx25_image_audio_to_video_generate',controls:wideControls});
  await generateZeroGpuVideo({model:'ltx25audio',prompt,seed:73,image,audio:wav(4,true),clipLayout:'wide-v1'},undefined,audio.fetcher);
  assert.deepEqual(audio.uploads,['reference.jpg','speech.wav']);
});
test('unsupported, removed or smaller landscape controls stop before sending an image, voice or video request',async()=>{
  for(const [model,controls] of [
    ['ltx23',{}], ['ltx23',{...wideControls,width:{component:'Number',type:{type:'integer',maximum:512}}}],
    ['ltx25audio',{}], ['ltx25audio',{...wideControls,aspect_ratio:{type:{type:'string',enum:['9:16']}}}],
    ['ltx25audio',{...wideControls,resolution:{type:{type:'string',enum:['1080p']}}}],
  ] as const){
    const m=mock(model,[],{controls});
    await assert.rejects(generateZeroGpuVideo({model,prompt:'turn',image,audio:model==='ltx23'?undefined:wav(3,true),
      clipLayout:'wide-v1'},undefined,m.fetcher),/Querformat/);
    assert.equal(m.calls.length,2);
    assert.equal(m.uploads.length,0);
  }
  const m=mock('ltx23',[]);
  await assert.rejects(generateZeroGpuVideo({model:'ltx23',prompt:'turn',clipLayout:'wide-v2' as never},undefined,m.fetcher),/Querformat/);
  assert.equal(m.calls.length,0);
});
test('LTX 2.5 uses distinct run API, fixed duration and disabled enhancement',async()=>{
  const m=mock('ltx25',['Moving actor',media('reference.jpg'),832,512,3,77,'conv',false,false,false]);
  const b=await generateZeroGpuVideo({model:'ltx25',prompt:'Moving actor',image,seed:77},undefined,m.fetcher);
  assert.equal(b.size,1024); assert.deepEqual(m.uploads,['reference.jpg']);
});
test('SadTalker receives the unchanged portrait and full original short WAV',async()=>{
  const m=mock('sadtalker',[media('reference.jpg'),media('speech.wav'),'crop',false,0,1]);
  await generateZeroGpuVideo({model:'sadtalker',prompt:'',image,audio:wav(2)},undefined,m.fetcher);
  assert.deepEqual(m.uploads,['reference.jpg','speech.wav']);
});
test('long, invalid and missing WAVs never submit or upload',async()=>{
  const m=mock('sadtalker',[]);
  for(const audio of [wav(2.01),new Blob(['not wav'],{type:'audio/wav'}),undefined]) await assert.rejects(generateZeroGpuVideo({model:'sadtalker',prompt:'',image,audio},undefined,m.fetcher));
  await assert.rejects(generateZeroGpuVideo({model:'sadtalker',prompt:'',audio:wav(1)},undefined,m.fetcher));
  assert.equal(m.calls.length,0); await assertShortPcmWav(wav(2));
});
test('unexpected contract and unavailable quota do not fall back',async()=>{
  const m=mock('ltx25',[],{mismatch:true}); await assert.rejects(generateZeroGpuVideo({model:'ltx25',prompt:'x'},undefined,m.fetcher),/API hat sich geändert/); assert.equal(m.calls.length,2);
  const q=mock('ltx25',['x',null,832,512,3,42,'conv',false,false,false],{failure:true}); await assert.rejects(generateZeroGpuVideo({model:'ltx25',prompt:'x'},undefined,q.fetcher),/HTTP 429.*kein automatischer Neuversuch/); assert.equal(q.calls.length,3);
  assert.throws(()=>zeroGpuContract('wan' as ZeroGpuModel),/Unbekannt/);
});
test('character seed follows sorted character IDs, not scene order',()=>{
  assert.equal(sceneCharacterSeed(['elias'],'1'),sceneCharacterSeed(['elias'],'2'));
  assert.equal(sceneCharacterSeed(['elias','mira'],'1'),sceneCharacterSeed(['mira','elias','mira'],'2'));
  assert.notEqual(sceneCharacterSeed(['elias'],'1'),sceneCharacterSeed(['mira'],'1'));
  assert.notEqual(sceneCharacterSeed([],'1'),sceneCharacterSeed([],'2'));
});
test('batch skips existing clips, runs sequentially and stops at three',async()=>{
  const scenes=[{id:'a',videoUrl:'/archive/a'},...['b','c','d','e'].map(id=>({id}))]; const order:string[]=[]; let busy=false;
  assert.equal(await generateMissingSceneClips(scenes,async s=>{assert.equal(busy,false);busy=true;await Promise.resolve();order.push(s.id);busy=false;}),3);
  assert.deepEqual(order,['b','c','d']);
});
test('batch stops on first quota error or abort, preserving prior work',async()=>{
  const order:string[]=[]; const scenes=['a','b','c'].map(id=>({id}));
  await assert.rejects(generateMissingSceneClips(scenes,async s=>{order.push(s.id);if(s.id==='b')throw Error('quota');}),/quota/);assert.deepEqual(order,['a','b']);
  const ctrl=new AbortController();order.length=0;await assert.rejects(generateMissingSceneClips(scenes,async s=>{order.push(s.id);ctrl.abort();},ctrl.signal),{name:'AbortError'});assert.deepEqual(order,['a']);
});

test('LTX audio sends full WAV and portrait by verified parameter names, with no paid fallback', async () => {
  const names = ['audio','image','aspect_ratio','loras','prompt','resolution','seed'];
  const expected = [media('speech.wav'),media('reference.jpg'),'9:16',null,'A woman speaks','512p',73];
  const m = mock('ltx25audio', expected, { names, endpoint: '/ltx25_image_audio_to_video_generate' });
  const result = await generateZeroGpuVideo({ model:'ltx25audio', prompt:'A woman speaks', image, audio:wav(4,true), seed:73 },undefined,m.fetcher);
  assert.equal(result.size,1024);
  assert.deepEqual(m.uploads,['reference.jpg','speech.wav']);
  assert.ok(m.calls.some(path=>path.endsWith('/call/ltx25_image_audio_to_video_generate')));
});

test('LTX audio blocks truncation, silence, missing references and changed schemas before upload', async () => {
  const invalid = mock('ltx25audio', []);
  for (const audio of [wav(.5,true),wav(10.01,true),wav(3),undefined]) {
    await assert.rejects(generateZeroGpuVideo({ model:'ltx25audio',prompt:'Talk',image,audio },undefined,invalid.fetcher));
  }
  await assert.rejects(generateZeroGpuVideo({ model:'ltx25audio',prompt:'Talk',audio:wav(3,true) },undefined,invalid.fetcher));
  assert.equal(invalid.calls.length,0);
  for (const options of [{mismatch:true},{ambiguous:true},{names:['audio','audio','aspect_ratio','loras','prompt','resolution','seed']}]) {
    const m = mock('ltx25audio', [], options);
    await assert.rejects(generateZeroGpuVideo({model:'ltx25audio',prompt:'Talk',image,audio:wav(3,true)},undefined,m.fetcher), /API hat sich geändert/);
    assert.equal(m.calls.length,2);
    assert.equal(m.uploads.length,0);
  }
});

const fakeAudio = (channels: number, length: number, sampleRate: number): AudioBuffer => {
  const pcm = Array.from({length:channels},()=>new Float32Array(length));
  return { numberOfChannels:channels, length, sampleRate, duration:length/sampleRate, getChannelData:(i:number)=>pcm[i] } as AudioBuffer;
};
test('audio-driven film shot retains complete speech and pads the planned cut without duplicating words',async()=>{
  const context = { createBuffer: fakeAudio };
  const input = fakeAudio(1,8000,16000);
  const samples = input.getChannelData(0);
  for(let i=0;i<samples.length;i++) samples[i]=Math.sin(i/12)*0.3;
  const output = await buildAudioDrivenSceneWav(context,input,2,2);
  assert.equal(output.size,44+2*16000*2);
  const pcm = new Int16Array(await output.slice(44).arrayBuffer());
  assert.ok(pcm.subarray(0,8000).some(sample=>Math.abs(sample)>1000));
  assert.ok(pcm.subarray(8000).every(sample=>sample===0));
  assert.ok(Math.abs(samples[500])>0.1);
  const long = fakeAudio(1,48000,16000);
  long.getChannelData(0).set(Float32Array.from({length:48000},(_,i)=>Math.sin(i/12)*0.3));
  await assert.rejects(buildAudioDrivenSceneWav(context,long,2,2),/passt nicht vollständig/);
  await assert.rejects(buildAudioDrivenSceneWav(context,fakeAudio(1,8000,16000),2,2),/keine hörbare Sprache/);
});
