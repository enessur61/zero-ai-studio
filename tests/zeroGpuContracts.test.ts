import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateZeroGpuVideo } from '../lib/zeroGpuVideo.ts';
import { assertShortPcmWav, generateMissingSceneClips, sceneCharacterSeed, zeroGpuContract, type ZeroGpuModel } from '../lib/zeroGpuContracts.ts';
const file = new Uint8Array(1024); file.set([0,0,0,32,102,116,121,112]);
const image = new Blob(['image fixture'], {type:'image/jpeg'});
function wav(seconds: number) {
  const b = Buffer.alloc(44 + Math.round(seconds * 16000) * 2);
  b.write('RIFF',0); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8); b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20); b.writeUInt16LE(1,22); b.writeUInt32LE(16000,24); b.writeUInt32LE(32000,28); b.writeUInt16LE(2,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(b.length-44,40);
  return new Blob([b], {type:'audio/wav'});
}
function mock(model: ZeroGpuModel, expected: unknown[], options: { mismatch?: boolean; failure?: boolean } = {}) {
  const c = zeroGpuContract(model), calls: string[] = [], uploads: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const path = String(url); calls.push(path);
    assert.equal(init?.credentials,'omit'); assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('authorization'),null);
    if (path.endsWith('/runtime')) { assert.equal(path,'https://huggingface.co/api/spaces/'+c.space+'/runtime'); return Response.json({stage:'RUNNING',hardware:{current:'zero-a10g',requested:'zero-a10g'}}); }
    assert.ok(path.startsWith(c.origin + '/'));
    if (path.endsWith('/info')) return Response.json({named_endpoints:{[c.endpoint]:{parameters:(options.mismatch ? ['wrong'] : c.parameters).map(parameter_name=>({parameter_name}))}}});
    if (path.endsWith('/upload')) { const f=(init?.body as FormData).get('files') as File; uploads.push(f.name); return Response.json(['/tmp/'+f.name]); }
    if (path.endsWith('/call'+c.endpoint)) { assert.deepEqual(JSON.parse(String(init?.body)).data,expected); return options.failure ? new Response('',{status:429}) : Response.json({event_id:'one'}); }
    if (path.endsWith('/call'+c.endpoint+'/one')) return new Response('event: complete\ndata: '+JSON.stringify([{video:{url:c.origin+'/gradio_api/file=/tmp/clip.mp4'}}])+'\n\n');
    assert.equal(path,c.origin+'/gradio_api/file=/tmp/clip.mp4'); return new Response(file);
  };
  return {fetcher,calls,uploads};
}
const media = (name:string) => ({path:'/tmp/'+name,orig_name:name,meta:{_type:'gradio.FileData'}});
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
  const q=mock('ltx25',['x',null,832,512,3,42,'conv',false,false,false],{failure:true}); await assert.rejects(generateZeroGpuVideo({model:'ltx25',prompt:'x'},undefined,q.fetcher),/Kontingent derzeit nicht verfügbar/); assert.equal(q.calls.length,3);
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
