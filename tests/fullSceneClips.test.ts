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

test('resume after a quota failure reuses completed archive writes and generates only missing scenes', async () => {
  const saved = new Map<string, string>();
  const requested: string[] = [];
  let interrupted = true;
  const services = {
    findArchived: async (s: typeof scenes[number]) => saved.get(s.id),
    generate: async (s: typeof scenes[number], _duration: number, previous: ReadonlyMap<string, string>) => {
      requested.push(s.id);
      if (s.id === 'b') {
        assert.equal(previous.get('a'), '/archive/a');
        if (interrupted) throw new Error('quota');
      }
      return blob;
    },
    measure: async () => 10,
    archive: async (s: typeof scenes[number]) => {
      const url = '/archive/' + s.id;
      saved.set(s.id, url);
      return url;
    },
  };
  await assert.rejects(prepareFullSceneClips(scenes, services), /quota/);
  assert.deepEqual([...saved.keys()], ['a']);
  interrupted = false;
  const result = await prepareFullSceneClips(scenes, services);
  assert.deepEqual([...result.keys()], ['a', 'b']);
  assert.deepEqual(requested, ['a', 'b', 'b']);
  await prepareFullSceneClips(scenes, services);
  assert.deepEqual(requested, ['a', 'b', 'b']);
});

test('archive selection validates project, scene, and duration, without using quota on read failure', async () => {
  const { findCompleteArchivedClip } = await import('../lib/fullSceneClips.ts');
  const ids = ['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','cccccccc-cccc-cccc-cccc-cccccccccccc'];
  const assets = [
    { id: ids[2], projectId: 'other', sceneId: 'a' },
    { id: ids[2], projectId: 'p', sceneId: 'b' },
    { id: ids[0], projectId: 'p', sceneId: 'a' },
    { id: ids[1], projectId: 'p', sceneId: 'a' },
  ];
  const checked: string[] = [];
  const found = await findCompleteArchivedClip('p', scenes[0], assets, undefined, async url => {
    checked.push(url);
    return url.endsWith(ids[0]) ? 4 : 5.2;
  });
  assert.deepEqual(checked, ids.slice(0, 2).map(id => '/api/projects/p/videos/' + id));
  assert.equal(found, checked[1]);

  let generated = false;
  await assert.rejects(prepareFullSceneClips(scenes, {
    findArchived: scene => findCompleteArchivedClip('p', scene, assets, undefined, async () => { throw new Error('Archiv nicht erreichbar'); }),
    generate: async () => { generated = true; return blob; },
    measure: async () => 10,
    archive: async () => '/unused',
  }), /Archiv nicht erreichbar/);
  assert.equal(generated, false);
});

test('unsupported local codec is not a network or login error and does not waste archive quota', async () => {
  const { measureSceneClipUrl, findCompleteArchivedClip } = await import('../lib/fullSceneClips.ts');
  const f = fixture(true);
  Object.defineProperty(f.video, 'error', { value: { code: 4 } });
  await assert.rejects(measureGeneratedClip(blob, undefined, f.create), /MediaError 4.*Codec/);
  assert.equal(f.video.released, true);
  const bytes = new Uint8Array(1024);
  bytes.set(new TextEncoder().encode('ftyp'), 4);
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), '/api/projects/p/videos/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa?download=1');
    assert.equal(init?.credentials, 'same-origin');
    return new Response(bytes, { headers: { 'content-type': 'video/mp4', 'content-length': '1024', etag: `"${digest}"` } });
  };
  try {
    let generated = false;
    await assert.rejects(prepareFullSceneClips(scenes, {
      findArchived: scene => findCompleteArchivedClip('p', scene, [{ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', projectId: 'p', sceneId: 'a' }], undefined, url => measureSceneClipUrl(url, undefined, f.create)),
      generate: async () => { generated = true; return blob; },
      measure: async () => 10,
      archive: async () => '/unused',
    }), /MediaError 4/);
    assert.equal(generated, false);
  } finally { globalThis.fetch = originalFetch; }
});
test('local blob read failure never recommends authentication', async () => {
  const f = fixture(true);
  Object.defineProperty(f.video, 'error', { value: { code: 2 } });
  await assert.rejects(measureGeneratedClip(blob, undefined, f.create), /MediaError 2: lokale Mediendaten/);
});

test('strict resume only probes the matching immutable archive key', async () => {
  const { productionArchiveId } = await import('../lib/productionSignature.ts');
  const { findCompleteArchivedClip } = await import('../lib/fullSceneClips.ts');
  const productionSignature = 'a'.repeat(64);
  const scene = { ...scenes[1], productionSignature };
  const id = await productionArchiveId('project', scene.id, productionSignature);
  const assets = [{ id: '00000000-0000-4000-8000-000000000001', projectId: 'project', sceneId: scene.id },
    { id, projectId: 'project', sceneId: scene.id }];
  const probed: string[] = [];
  const found = await findCompleteArchivedClip('project', scene, assets, undefined, async url => { probed.push(url); return 10; });
  assert.deepEqual(probed, [found]);
  assert.ok(found?.endsWith(id));
  await assert.rejects(findCompleteArchivedClip('project', scene, assets, undefined, async () => 4), /deckt die Szene nicht/);
});

test('uses a clip concurrently confirmed by the archive without another upload', async () => {
  const recovered = await prepareFullSceneClips([scenes[0]], {
    generate: async () => ({ archive: '/api/projects/p/videos/racing-clip' }),
    measure: async () => assert.fail('archive was already verified in the job lock'),
    archive: async () => assert.fail('no duplicate archive write'),
  });
  assert.equal(recovered.get(scenes[0].id), '/api/projects/p/videos/racing-clip');
});
