import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureDirectorCastCutReference, prepareDirectorClipReference } from '../lib/directorClipReference.ts';
const shot = {id:'a',durationSec:5,characterIds:['elias'],location:'Flur',timeOfDay:'Nacht'};
const portrait = 'data:image/png;base64,AAAA';
const different = 'data:image/webp;base64,AAAA';
test('conflicting portrait identities never pick an arbitrary character reference', async () => {
  for (const references of [[portrait,different],[different,portrait],[portrait,'https://other.invalid/image.jpg']]) {
    const profiles=references.map(referenceImageUrl=>({id:'elias',referenceImageUrl}));
    const result=await prepareDirectorClipReference([shot],shot,'p',new Map(),profiles);
    assert.equal(result.image,undefined);
    assert.equal(result.continuesShot,false);
  }
});
test('identical portraits, metadata-poor aliases and explicit scene image preserve valid reference', async () => {
  const result=await prepareDirectorClipReference([shot],shot,'p',new Map(),[{id:'elias',referenceImageUrl:portrait},{id:'elias',referenceImageUrl:portrait}]);
  assert.equal(result.image?.type,'image/png');
  const missing=await prepareDirectorClipReference([shot],shot,'p',new Map(),[{id:'elias',referenceImageUrl:''},{id:'elias',referenceImageUrl:portrait}]);
  assert.equal(missing.image?.type,'image/png');
  const explicit={...shot,imageUrl:different};
  const chosen=await prepareDirectorClipReference([explicit],explicit,'p',new Map(),[{id:'elias',referenceImageUrl:portrait},{id:'elias',referenceImageUrl:different}]);
  assert.equal(chosen.image?.type,'image/webp');
});
test('validated previous cut remains authoritative over ambiguous portrait records', async () => {
  const next={...shot,id:'b'};
  const frame=new Blob(['fixture'],{type:'image/jpeg'});
  const result=await prepareDirectorClipReference([shot,next],next,'p',new Map([['a','/api/projects/p/videos/a']]),[{id:'elias',referenceImageUrl:portrait},{id:'elias',referenceImageUrl:different}],undefined,async (url,duration)=>{
    assert.equal(url,'/api/projects/p/videos/a');assert.equal(duration,5);return frame;
  });
  assert.deepEqual(result,{image:frame,continuesShot:true});
});

test('a different shot can use a reviewed frame of exactly the same cast as an identity anchor', async () => {
  const first = { ...shot, characterIds: ['elias', 'mara'] };
  const otherCast = { ...shot, id: 'b' };
  const wrongProject = { ...first, id: 'c' };
  const next = { ...first, id: 'd', characterIds: ['mara', 'elias'], location: 'Bahnsteig', timeOfDay: 'Morgen' };
  const reviewed = new Map([
    ['a', '/api/projects/p/videos/a'],
    ['b', '/api/projects/p/videos/b'],
    ['c', '/api/projects/other/videos/c'],
  ]);
  const timeline = [first, otherCast, wrongProject, next];
  const frame = new Blob(['frame'], { type: 'image/jpeg' });
  const signal = new AbortController().signal;
  assert.equal(await captureDirectorCastCutReference(timeline, next.id, 'p', reviewed, signal, async (url, duration, activeSignal) => {
    assert.equal(url, '/api/projects/p/videos/a');
    assert.equal(duration, first.durationSec);
    assert.equal(activeSignal, signal);
    return frame;
  }), frame);
  reviewed.delete('a');
  assert.equal(await captureDirectorCastCutReference(timeline, next.id, 'p', reviewed, signal,
    async () => assert.fail('an unrelated cast or a foreign archive cannot provide the image')), undefined);
  const unreviewed = [{ ...first, videoUrl: '/api/projects/p/videos/a' }, next];
  assert.equal(await captureDirectorCastCutReference(unreviewed, next.id, 'p', new Map(), signal,
    async () => assert.fail('scene metadata is not a reviewed clip')), undefined);
});

const bundled = '/assets/images/elias.png';
const referenceShot = {...shot,imageUrl:bundled};
const readReference = (fetcher: typeof fetch, signal?: AbortSignal) => prepareDirectorClipReference([referenceShot],referenceShot,'p',new Map(),[],signal,undefined,fetcher);
async function within<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('reference stalled')),300);})]); }
  finally {clearTimeout(timer);}
}

test('streamed reference preserves historical byte identity and MIME with one same-origin read',async()=>{
  const chunks=[new Uint8Array([0,1,2]),new Uint8Array([253,254,255])];let calls=0;
  const result=await readReference(async(url,init)=>{
    calls++;assert.equal(url,bundled);assert.equal(init?.credentials,'same-origin');assert.equal(init?.redirect,'error');
    return new Response(new ReadableStream({start(c){for(const chunk of chunks)c.enqueue(chunk);c.close();}}),{headers:{'content-type':'image/png'}});
  });
  assert.equal(calls,1);assert.equal(result.image?.type,'image/png');assert.equal(result.continuesShot,false);
  assert.deepEqual(new Uint8Array(await result.image!.arrayBuffer()),new Uint8Array([0,1,2,253,254,255]));
});
test('invalid MIME, HTTP failure and declared oversize release the reference without reading the body',async()=>{
  for(const [status,headers] of [[200,{'content-type':'text/html'}],[403,{'content-type':'image/png'}],[200,{'content-type':'image/png','content-length':String(5*1024*1024+1)}]] as const){
    let cancelled=0,reads=0,calls=0;
    await assert.rejects(readReference(async()=>{calls++;return new Response(new ReadableStream({pull(){reads++;},cancel(){cancelled++;}},{highWaterMark:0}),{status,headers});}),/Bildreferenz/);
    assert.equal(calls,1);assert.equal(reads,0);assert.equal(cancelled,1);
  }
});
test('actual image overflow stops after 5 MiB; empty body is not an eligible reference',async()=>{
  let cancelled=0,reads=0;
  await assert.rejects(readReference(async()=>new Response(new ReadableStream({pull(c){reads++;c.enqueue(new Uint8Array(reads===1?5*1024*1024:1));},cancel(){cancelled++;}},{highWaterMark:0}),{headers:{'content-type':'image/png'}})),/5 MiB/);
  assert.equal(reads,2);assert.equal(cancelled,1);
  await assert.rejects(readReference(async()=>new Response(new Uint8Array(0),{headers:{'content-type':'image/png'}})),/Bildreferenz/);
});
test('abort during reference fetch or body read returns no image and never retries',async()=>{
  for(const phase of ['headers','body']){
    const controller=new AbortController();let deliver:(r:Response)=>void=()=>{},entered:()=>void=()=>{},calls=0,cancelled=0;
    const started=new Promise<void>(resolve=>{entered=resolve;});
    const response=new Response(new ReadableStream({pull(){entered();return new Promise(()=>{});},cancel(){cancelled++;}},{highWaterMark:0}),{headers:{'content-type':'image/png'}});
    const pending=readReference(()=>{calls++;return phase==='headers'?new Promise(resolve=>{deliver=resolve;entered();}):Promise.resolve(response);},controller.signal);
    await within(started);controller.abort();await assert.rejects(within(pending),{name:'AbortError'});
    if(phase==='headers')deliver(response);
    await new Promise(resolve=>setImmediate(resolve));assert.equal(cancelled,1);assert.equal(calls,1);
  }
});

test('cancelling a stalled portrait decode releases earlier and late bitmaps exactly once', async () => {
  const { composeCharacterReferenceSheet } = await import('../lib/directorClipReference.ts');
  const controller = new AbortController();
  const closed: string[] = [];
  const bitmap = (id: string) => ({ width: 64, height: 64, close: () => { closed.push(id); } }) as ImageBitmap;
  let entered!: () => void, deliver!: (value: ImageBitmap) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const late = new Promise<ImageBitmap>(resolve => { deliver = resolve; });
  let calls = 0;
  const pending = composeCharacterReferenceSheet([new Blob(['a']), new Blob(['b'])], controller.signal,
    async () => { if (++calls === 1) return bitmap('first'); entered(); return late; },
    () => assert.fail('cancelled decode must not create a canvas'));
  await within(started);
  controller.abort();
  await assert.rejects(within(pending), { name: 'AbortError' });
  assert.deepEqual(closed, ['first']);
  deliver(bitmap('late'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(closed, ['first', 'late']);
  assert.equal(calls, 2);
});

test('cancelling a stalled JPEG encoder releases all portrait resources without waiting for its callback', async () => {
  const { composeCharacterReferenceSheet } = await import('../lib/directorClipReference.ts');
  const controller = new AbortController();
  let closed = 0, entered!: () => void, deliver!: (blob: Blob) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const canvas = { width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }),
    toBlob(callback: (blob: Blob) => void) { deliver = callback; entered(); } };
  const pending = composeCharacterReferenceSheet([new Blob(['a']), new Blob(['b'])], controller.signal,
    async () => ({ width: 64, height: 64, close() { closed++; } }) as ImageBitmap,
    () => canvas as unknown as HTMLCanvasElement);
  await within(started);
  controller.abort();
  await assert.rejects(within(pending), { name: 'AbortError' });
  assert.equal(closed, 2);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
  deliver(new Blob(['late'], { type: 'image/jpeg' }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, 2);
});

test('the Director rejects a cancelled ensemble composition before any reference can be published', async () => {
  const controller = new AbortController();
  const ensemble = { ...shot, characterIds: ['elias', 'mara'] };
  const profiles = [{ id: 'elias', referenceImageUrl: portrait }, { id: 'mara', referenceImageUrl: different }];
  let entered!: () => void, deliver!: (blob: Blob) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const pending = prepareDirectorClipReference([ensemble], ensemble, 'p', new Map(), profiles, controller.signal,
    undefined, async () => new Response(new Blob(['portrait'], { type: 'image/png' })),
    async () => new Promise<Blob>(resolve => { deliver = resolve; entered(); }));
  await within(started);
  controller.abort();
  await assert.rejects(within(pending), { name: 'AbortError' });
  deliver(new Blob(['late'], { type: 'image/jpeg' }));
  await new Promise(resolve => setImmediate(resolve));
});

test('distinct visible roles sharing exact portrait bytes retain historical reference but flag new dispatch', async () => {
  const scene = {...shot, characterIds:['elias','mara']};
  const urls = ['/assets/images/elias.png','/assets/images/mara.png'];
  const fetched: string[] = [];
  const sheet = new Blob(['historical-sheet'], {type:'image/jpeg'});
  const result = await prepareDirectorClipReference([scene],scene,'p',new Map(),[
    {id:'elias',name:'Elias',referenceImageUrl:urls[0]},
    {id:'mara',name:'Mara',referenceImageUrl:urls[1]},
  ],undefined,undefined,async url=>{
    fetched.push(String(url));
    return new Response(new Blob(['same-portrait'],{type:'image/png'}));
  },async images=>{
    assert.deepEqual(await Promise.all(images.map(image=>image.text())),['same-portrait','same-portrait']);
    return sheet;
  });
  assert.deepEqual(fetched,urls);
  assert.equal(result.image,sheet,'exact historical sheet remains available for lookup');
  assert.deepEqual(result.referenceCharacterNames,['Elias','Mara']);
  assert.equal(result.identityConflict,true);
  assert.match(result.warning ?? '',/identische Porträtbytes/u);
});

test('duplicate portrait dispatch gate preserves exact historic signatures and pending jobs', async () => {
  const {assertDirectorReferenceDispatch} = await import('../lib/directorClipReference.ts');
  const {prepareDirectorClipIdentity,locateDirectorCutIdentity,resolveDirectorPendingCut} = await import('../src/zero/memory/clipPromptIdentity.ts');
  const oldInput = {model:'ltx23',prompt:'Elias und Mara gehen.',durationSec:5,seed:123,image:new Blob(['same-sheet'],{type:'image/jpeg'})};
  const current = {...oldInput,identityConflict:true as const};
  const identify = (input: typeof oldInput) => prepareDirectorClipIdentity(input,input.prompt,new Set());
  const historical = await identify(oldInput);
  assert.equal((await identify(current)).signature,historical.signature);
  let reads = 0;
  const result = await locateDirectorCutIdentity(current,input=>prepareDirectorClipIdentity(input,input.prompt,new Set()),async signatures=>{
    reads++;
    assert.deepEqual(signatures,[historical.signature]);
    return '/api/projects/p/videos/old';
  },async()=>undefined);
  assert.equal(reads,1);
  assert.equal(result.archive,'/api/projects/p/videos/old');
  const pending = await resolveDirectorPendingCut(historical.signature,current,input=>prepareDirectorClipIdentity(input,input.prompt,new Set()),async()=>undefined);
  assert.equal(pending?.identityConflict,true);
  assert.throws(()=>assertDirectorReferenceDispatch(current),/identische Porträtbytes.*Kein neuer KI-Auftrag/u);
  assert.doesNotThrow(()=>assertDirectorReferenceDispatch({}));
});
