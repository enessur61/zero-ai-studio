import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { findCompleteArchivedClip, measureSceneClipUrl, prepareFullSceneClips, assertClipArchiveRevision, assertReviewedClipArchive, captureSourceClipProvenance, assertSourceClipArchive, prepareRecordedSourceClips } from '../lib/fullSceneClips.ts';
import { createDirectorClipJournal, assertNoUnresolvedClipReservations } from '../lib/directorClipJobs.ts';
import { productionArchiveId } from '../lib/productionSignature.ts';

const signature = 'a'.repeat(64);
const scene = { id: 'later', title: 'Later', durationSec: 8, productionSignature: signature };
const id = await productionArchiveId('p', scene.id, signature);
const record = { id, projectId: 'p', sceneId: scene.id };
const url = '/api/projects/p/videos/' + id;
// The production reader now obtains immutable archives as complete, verified
// files. Keep decoder fault tests independent from transport, but exercise
// the same authenticated download and Blob handoff used by the real reader.
const originalFetch = globalThis.fetch;
const payload = new Uint8Array(2048);
payload.set(new TextEncoder().encode('ftyp'), 4);
const hash = Buffer.from(await crypto.subtle.digest('SHA-256', payload)).toString('hex');
before(() => {
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), `${url}?download=1`);
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(new Headers(init?.headers).get('range'), null);
    return new Response(payload, { headers: {
      'content-type': 'video/mp4', 'content-length': String(payload.length), etag: `"${hash}"`,
    } });
  };
});
after(() => { globalThis.fetch = originalFetch; });

const conflictRecords = [{...record, productionSignature: 'b'.repeat(64)}, {...record, projectId: 'other'}, {...record, sceneId: 'first'}];

test('strict archive identity conflicts block reuse and new generation in either record order', async () => {
  for (const bad of conflictRecords) {
    for (const assets of [[bad], [record,bad], [bad,record]]) {
      let probes=0, generates=0;
      await assert.rejects(prepareFullSceneClips([scene], {
        findArchived: s => findCompleteArchivedClip('p',s,assets,undefined,async()=>{probes++;return 8;}),
        generate: async()=>{generates++;return new Blob(['fixture']);},
        measure:async()=>8, archive:async()=>url,
      }), /Archividentität/);
      assert.equal(probes,0); assert.equal(generates,0);
    }
  }
});
test('matching immutable IDs, legacy missing signature metadata and duplicate consistent records are reusable', async () => {
  let probes=0;
  assert.equal(await findCompleteArchivedClip('p',scene,[record,{...record,productionSignature:signature}],undefined,async()=>{probes++;return 8;}),url);
  assert.equal(probes,1);
  assert.equal(await findCompleteArchivedClip('p',scene,[{...record,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}],undefined,async()=>assert.fail('wrong key')),undefined);
});
test('unresolved later reservation requires nonconflicting exact archive metadata before earlier work', async () => {
  const values = new Map<string,string>();
  const storage = { getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);},removeItem:(key:string)=>{values.delete(key);} };
  const journal=createDirectorClipJournal('p',scene.id,storage);
  journal.begin(signature,'ltx23','/generate_video');
  for(const bad of conflictRecords) for(const assets of [[bad],[record,bad],[bad,record]]) {
    await assert.rejects(assertNoUnresolvedClipReservations('p',[{id:'first',title:'First'},scene],assets,undefined,storage),/Later.*unbekannt/);
  }
  await assertNoUnresolvedClipReservations('p',[scene],[record],undefined,storage);
  assert.deepEqual(journal.read(),{signature,model:'ltx23',endpoint:'/generate_video'});
});
function fixture(change: (video: {readyState:number;videoWidth:number;videoHeight:number;duration:number;seeking:boolean;error:{code:number}|null})=>void = ()=>{}) {
  class Video extends EventTarget {
    readyState=2;videoWidth=512;videoHeight=768;duration=8;seeking=false;error:{code:number}|null=null;
    src='';muted=false;playsInline=false;preload='';released=false;
    load(){if(this.src){assert.match(this.src, /^blob:/);change(this);this.dispatchEvent(new Event('loadeddata'));}}
    pause(){} removeAttribute(){this.src='';this.released=true;}
  }
  const video=new Video();return {video,create:()=>video as unknown as HTMLVideoElement};
}
test('loadeddata with an existing codec or network error cannot authorize reuse or regeneration', async()=>{
  const {productionSignature:_,...legacy}=scene;
  for(const code of [2,4]) {
    const f=fixture(v=>{v.error={code};});let generates=0;
    await assert.rejects(prepareFullSceneClips([legacy],{
      findArchived:s=>findCompleteArchivedClip('p',s,[record],undefined,u=>measureSceneClipUrl(u,undefined,f.create)),
      generate:async()=>{generates++;return new Blob(['fixture']);},measure:async()=>8,archive:async()=>url,
    }),new RegExp('MediaError '+code));
    assert.equal(generates,0);assert.ok(f.video.released);
  }
});
test('ambiguous loadeddata metadata does not count as corrupt archived media or trigger replacement',async()=>{
  const {productionSignature:_,...legacy}=scene;
  for(const change of [
    (v:ReturnType<typeof fixture>['video'])=>{v.readyState=1;},
    (v:ReturnType<typeof fixture>['video'])=>{v.videoWidth=NaN;},
    (v:ReturnType<typeof fixture>['video'])=>{v.videoHeight=-1;},
    (v:ReturnType<typeof fixture>['video'])=>{v.duration=NaN;},
    (v:ReturnType<typeof fixture>['video'])=>{v.seeking=true;},
  ]) {
    const f=fixture(change);let generates=0;
    await assert.rejects(prepareFullSceneClips([legacy],{
      findArchived:s=>findCompleteArchivedClip('p',s,[record],undefined,u=>measureSceneClipUrl(u,undefined,f.create)),
      generate:async()=>{generates++;return new Blob(['fixture']);},measure:async()=>8,archive:async()=>url,
    }),/Videotimeline/);
    assert.equal(generates,0);assert.ok(f.video.released);
  }
});
test('valid decoded metadata still supports reuse and known unsigned decode error retains previous fallback', async()=>{
  const f=fixture();assert.equal(await measureSceneClipUrl(url,undefined,f.create),8);assert.ok(f.video.released);
  const {productionSignature:_,...legacy}=scene;
  const invalid=fixture(v=>{v.error={code:3};});
  assert.equal(await findCompleteArchivedClip('p',legacy,[record],undefined,u=>measureSceneClipUrl(u,undefined,invalid.create)),undefined);
  assert.ok(invalid.video.released);
});

test('archive listing must confirm the same owned project revision before work', () => {
  const revision = { id: 'p', ownerId: 'owner', version: 7, updatedAt: '2026-12-11T00:00:00Z' };
  assert.doesNotThrow(() => assertClipArchiveRevision(revision, { ...revision }));
  for (const other of [undefined, {}, { ...revision, version: 8 }, { ...revision, ownerId: 'other' }, { ...revision, updatedAt: 'changed' }, { ...revision, id: 'other' }]) {
    assert.throws(() => assertClipArchiveRevision(revision, other), /kein neuer KI-Auftrag/);
  }
  assert.throws(() => assertClipArchiveRevision({ ...revision, ownerId: undefined }, { ...revision, ownerId: undefined }), /kein neuer KI-Auftrag/);
});
test('final strict export requires every original reviewed immutable clip, not another take', async () => {
  const secondId = await productionArchiveId('p', 'second', 'c'.repeat(64));
  const second = { id: secondId, projectId: 'p', sceneId: 'second' };
  const clips = new Map([[scene.id, url], ['second', '/api/projects/p/videos/' + secondId]]);
  await assertReviewedClipArchive('p', clips, [record, {...second, productionSignature:'c'.repeat(64)}]);
  for (const assets of [[record], [record, { ...second, projectId: 'other' }], [record, { ...second, sceneId: scene.id }], [record, second, second]]) {
    await assert.rejects(() => assertReviewedClipArchive('p', clips, assets), /fehlt oder ist nicht mehr eindeutig/);
  }
  await assert.rejects(() => assertReviewedClipArchive('p', new Map([[scene.id, url], ['second', url]]), [record, second]), /fehlt oder ist nicht mehr eindeutig/);
  await assert.rejects(() => assertReviewedClipArchive('p', new Map([[scene.id, 'blob:clip']]), [record]), /fehlt oder ist nicht mehr eindeutig/);
  await assert.rejects(() => assertReviewedClipArchive('p', clips, [record, {...second,productionSignature:'d'.repeat(64)}]), /Produktionssignatur/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(() => assertReviewedClipArchive('p', clips, [record,second],controller.signal), {name:'AbortError'});
});

test('final archive confirmation rejects a different byte identity even for the same signed clip', async () => {
  const identity = {sha256:hash,sizeBytes:payload.length,contentType:'video/mp4' as const};
  const row = {...record,...identity};
  const clips = new Map([[scene.id,url]]);
  const proofs = new Map([[url,identity]]);
  await assertReviewedClipArchive('p',clips,[row],undefined,proofs);
  for(const changed of [{...row,sha256:'b'.repeat(64)}, {...row,sizeBytes:payload.length+1}, {...row,contentType:'video/webm'}, record]) {
    await assert.rejects(assertReviewedClipArchive('p',clips,[changed],undefined,proofs),{name:'ProjectVideoIntegrityError'});
  }
  await assert.rejects(assertReviewedClipArchive('p',clips,[row],undefined,new Map()),{name:'ProjectVideoIntegrityError'});
});

test('ordered resume keeps intact slots and only requests missing clips; a changed prior proof blocks the next request', async () => {
  const identity={sha256:hash,sizeBytes:payload.length,contentType:'video/mp4' as const};
  const row={...record,...identity};
  const next={id:'next',title:'Next',durationSec:8,productionSignature:'c'.repeat(64)};
  const nextId=await productionArchiveId('p',next.id,next.productionSignature);
  const nextUrl='/api/projects/p/videos/'+nextId;
  for(const changed of [false,true]) {
    const proofs=new Map<string,typeof identity>();
    let generated=0;
    const run=prepareFullSceneClips([scene,next],{
      findArchived:s=>findCompleteArchivedClip('p',s,[row],undefined,async(u,_signal,asset)=>{
        assert.equal(asset,row); proofs.set(u,identity); return 8;
      }),
      generate:async(s,_duration,previous)=>{
        await assertReviewedClipArchive('p',previous,[changed?{...row,sha256:'d'.repeat(64)}:row],undefined,proofs);
        assert.equal(s.id,next.id); generated++; return new Blob(['fixture']);
      },measure:async()=>8,archive:async()=>nextUrl,
    });
    if(changed) {await assert.rejects(run,{name:'ProjectVideoIntegrityError'});assert.equal(generated,0);}
    else {assert.deepEqual([...await run],[[scene.id,url],[next.id,nextUrl]]);assert.equal(generated,1);}
  }
});

test('repair of a damaged signed archive can use only a confirmed completed journal result', async () => {
  const {repairPendingDirectorClip}=await import('../lib/directorClipJobs.ts');
  const proof={sha256:hash,sizeBytes:payload.length,contentType:'video/mp4' as const};
  const job={signature,model:'ltx23' as const,endpoint:'/generate_video',eventId:'accepted',resultPath:'/gradio_api/file=/tmp/clip.mp4'};
  const calls:string[]=[];
  const blob=new Blob([payload],{type:'video/mp4'});
  const io={confirm:async()=>{calls.push('confirm');},readResult:async()=>{calls.push('read');return blob;},repair:async(value:Blob)=>{assert.equal(value,blob);calls.push('repair');}};
  for(const bad of [undefined,{...job,resultPath:undefined},{...job,eventId:undefined},{...job,signature:'b'.repeat(64)},{...job,resultPath:'https://other.invalid/file=clip.mp4'}]) {
    await assert.rejects(repairPendingDirectorClip(bad,signature,proof,io),{name:'ProjectVideoIntegrityError'});
  }
  assert.deepEqual(calls,[]);
  await repairPendingDirectorClip(job,signature,proof,io);
  assert.deepEqual(calls,['confirm','read','confirm','repair']);
  calls.length=0;let confirms=0;
  await assert.rejects(repairPendingDirectorClip(job,signature,proof,{...io,confirm:async()=>{if(++confirms===2)throw Error('archive changed');}}),/archive changed/);
  assert.deepEqual(calls,['read']);
  calls.length=0; const c=new AbortController();
  await assert.rejects(repairPendingDirectorClip(job,signature,proof,{...io,readResult:async()=>{c.abort();return blob;}},c.signal),{name:'AbortError'});
  assert.deepEqual(calls,['confirm']);
});


test('captured source provenance binds the actual ordered frame plan to archive bytes', async () => {
  const proof={sha256:hash,sizeBytes:payload.length,contentType:'video/mp4' as const};
  const otherSignature='c'.repeat(64), otherId=await productionArchiveId('p','other',otherSignature);
  const otherUrl='/api/projects/p/videos/'+otherId;
  const input=[{...scene,durationSec:5.03,videoUrl:url},{id:'other',durationSec:4.97,videoUrl:otherUrl}];
  const reviewed=new Map([[url,proof],[otherUrl,{...proof,sha256:'d'.repeat(64)}]]);
  const captured=captureSourceClipProvenance('p',input,reviewed);
  assert.deepEqual(captured.clips.map(c=>[c.sceneId,c.frameCount]),[[scene.id,120],['other',120]]);
  const rows=[{...record,...proof,productionSignature:signature},{id:otherId,projectId:'p',sceneId:'other',productionSignature:otherSignature,...reviewed.get(otherUrl)!}];
  await assertSourceClipArchive({id:'p',scenes:input},captured,rows);
  reviewed.set(url,{...proof,sha256:'b'.repeat(64)});
  assert.equal(captured.clips[0].sha256,hash);
  for(const changed of [[...input].reverse(),[{...input[0],durationSec:5.1},{...input[1],durationSec:4.9}],input.slice(0,1)]){
    await assert.rejects(assertSourceClipArchive({id:'p',scenes:changed},captured,rows),{name:'ProjectVideoIntegrityError'});
  }
  for(const changed of [[rows[0]], [rows[0],{...rows[1],sha256:'e'.repeat(64)}], [rows[0],rows[1],rows[1]]]){
    await assert.rejects(assertSourceClipArchive({id:'p',scenes:input},captured,changed));
  }
  assert.throws(()=>captureSourceClipProvenance('other',input,reviewed),{name:'ProjectVideoIntegrityError'});
  assert.throws(()=>captureSourceClipProvenance('p',[input[0],{...input[1],videoUrl:url}],reviewed),{name:'ProjectVideoIntegrityError'});
  const controller=new AbortController();controller.abort();
  await assert.rejects(assertSourceClipArchive({id:'p',scenes:input},captured,rows,controller.signal),{name:'AbortError'});
});


test('known completed cuts review only their original archive slots, never an alternate take', async()=>{
  const proof={sha256:hash,sizeBytes:payload.length,contentType:'video/mp4' as const};
  const otherSignature='c'.repeat(64),otherId=await productionArchiveId('p','other',otherSignature),otherUrl='/api/projects/p/videos/'+otherId;
  const input=[{...scene,durationSec:5.03,videoUrl:url},{id:'other',title:'Other',durationSec:4.97,videoUrl:otherUrl}];
  const captured=captureSourceClipProvenance('p',input,new Map([[url,proof],[otherUrl,proof]]));
  const rows=[{...record,...proof,productionSignature:signature},{id:otherId,projectId:'p',sceneId:'other',productionSignature:otherSignature,...proof},
    {id:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',projectId:'p',sceneId:'other',...proof}];
  const calls:string[]=[],progress:number[]=[];
  const review=async(s:{durationSec:number},u:string,p:typeof proof)=>{calls.push(u);assert.deepEqual(p,proof);return s.durationSec;};
  const result=await prepareRecordedSourceClips({id:'p',scenes:input},captured,rows,review,n=>progress.push(n));
  assert.deepEqual([...result],[[scene.id,url],['other',otherUrl]]);assert.deepEqual(calls,[url,otherUrl]);assert.deepEqual(progress,[1,2]);
  calls.length=0;
  await assert.rejects(prepareRecordedSourceClips({id:'p',scenes:input},captured,rows.filter(r=>r.id!==otherId),review));
  assert.deepEqual(calls,[]);
  await assert.rejects(prepareRecordedSourceClips({id:'p',scenes:input},captured,rows,async(_s,u)=>{calls.push(u);return 1;}),/nicht vollständig/);
  assert.deepEqual(calls,[url]);
});
