import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { planLocalMusic } from '../lib/localMusicPlan.ts';
import { renderStudioScore, verifyStudioScore, STUDIO_SCORE_BYTES, STUDIO_SCORE_RATE } from '../lib/studioScore.ts';
import { prepareProjectReview, advanceProjectReview, presentStudioScore, presentStudioAssets, presentAdaptiveSceneSound, verifiedStudioDelivery, listVerifiedStudioDeliveries, listStudioWorkspaceTasks, controlStudioWorkspaceTask } from '../src/zero/kernel/projectReviewScheduler.ts';
import { materializeStudioDelivery, readStudioWorkspaceTasks, LocalArtifactShelf, verifyStudioLocalAudioAsset } from '../src/zero/studio/localArtifactShelf.ts';
import { adoptStudioDeliveryAudio } from '../server/studioDeliveryAsset.ts';
import { studioToolAcceptsArtifact } from '../src/zero/intelligence/studioToolEngine.ts';
import type { AutomationRun, FilmScene, StudioProject, StudioWorkflowKind } from '../src/types/zero.ts';

const now = '2026-12-10T12:00:00Z';
const source: StudioProject = { id: 'source', ownerId: 'owner', title: 'Thriller', version: 7, updatedAt: now,
  logline: '', genre: 'Spannung', targetDurationSec: 8, concept: '', story: '', screenplay: '', characterIds: [], snapshots: [],
  status: 'Konzept', createdAt: now, scenes: [{ id: 's1', title: 'Verfolgung', durationSec: 8, soundCue: 'Schritte.', speechTurns: [{ speakerId: 'mara', text: 'Der letzte Zug wartet.' }] } as FilmScene], assets: [] };
const target: StudioProject = { ...structuredClone(source), id: 'target', title: 'Ziel', assets: [{ id: 'original', title: 'Original', type: 'image', modelId: 'original', url: 'data:image/png;base64,abc', createdAt: now }] };
const state = (run: AutomationRun, project = source, dest = target) => ({ automationRuns: [run], projects: [project, dest], memories: [] });
function start(kind: StudioWorkflowKind = 'studio-score-v1', project = source) { const run = prepareProjectReview([], project, 'owner', 'job', now, kind); assert.ok(run); return run; }
async function advance(run: AutomationRun, project = source) { const next = await advanceProjectReview(JSON.parse(JSON.stringify(state(run, project))), now); assert.ok(next); return next; }
async function finish(run = start(), project = source) { for (let i=0; i<10 && ['geplant','läuft'].includes(run.status); i++) run = await advance(run, project); assert.equal(run.status, 'abgeschlossen'); return run; }
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

test('five existing music profiles render distinct, repeatable canonical PCM cues', async () => {
  const hashes = new Set<string>();
  for (const prompt of ['Thriller','ruhig','hoffnungsvoll','Action','traurig']) {
    const {params, style} = planLocalMusic(prompt, 4);
    const blob = await renderStudioScore(params, style), bytes = new Uint8Array(await blob.arrayBuffer());
    const quality = await verifyStudioScore(blob);
    assert.equal(bytes.length, STUDIO_SCORE_BYTES); assert.equal(quality.durationSec, 4);
    assert.equal(new DataView(bytes.buffer).getUint32(24, true), STUDIO_SCORE_RATE);
    assert.ok(quality.peak <= .7 && quality.rms >= .005);
    hashes.add(hash(bytes));
    assert.equal(hash(new Uint8Array(await (await renderStudioScore(params, style)).arrayBuffer())), hash(bytes));
  }
  assert.equal(hashes.size, 5);
});
test('canonical cue rejects bad headers, silence, clipping and wrong duration', async () => {
  const {params, style} = planLocalMusic('Action', 4);
  const original = new Uint8Array(await (await renderStudioScore(params, style)).arrayBuffer());
  for (const damage of [(b:Uint8Array)=>{b[0]=0;}, (b:Uint8Array)=>b.fill(0,44), (b:Uint8Array)=>{b[44]=255;b[45]=127;}]) {
    const bytes=original.slice(); damage(bytes);
    await assert.rejects(verifyStudioScore(new Blob([bytes],{type:'audio/wav'})));
  }
  await assert.rejects(renderStudioScore({...params,durationSec:5},style));
});
test('serialized scheduler exposes only verified score and exact manifest bytes through the common shelf', async () => {
  const first=await advance(start()); const second=await advance(first);
  assert.ok(second.steps.find(s=>s.id==='score')?.artifact);
  assert.deepEqual(listVerifiedStudioDeliveries(state(second),'owner'),[]);
  assert.ok(presentStudioScore(second,source).steps.every(s=>!s.artifact && !s.checkpointDigest));
  const final=await finish(second); const summary=listVerifiedStudioDeliveries(state(final),'owner');
  assert.equal(summary.length,1); assert.equal(summary[0].kind,'studio-score-v1');
  assert.ok(presentStudioScore(final,source).steps.every(s=>!s.artifact));
  assert.equal(readStudioWorkspaceTasks(listStudioWorkspaceTasks(state(final),'owner'))[0].totalSteps,4);
  const delivery=verifiedStudioDelivery(final,source,'owner')!; assert.ok(delivery);
  const [file]=await materializeStudioDelivery(summary[0],delivery);
  assert.equal(file.byteLength,STUDIO_SCORE_BYTES); assert.equal(file.sha256,hash(new Uint8Array(await file.blob.arrayBuffer())));
  assert.ok(file.name.endsWith('musikmotiv.wav'));
  const shelf=new LocalArtifactShelf(); const input={source:'brain' as const,name:file.name,blob:file.blob,deliveryOrigin:file.origin};
  assert.equal((await shelf.publish(input)).reused,false); assert.equal((await shelf.publish(input)).reused,true);
  const prepared=await shelf.prepareDeliveryAudio(file); assert.equal(prepared.artifact.deliveryOrigin?.derivation?.sourceSha256,file.sha256);
  assert.equal((await shelf.prepareDeliveryAudio(file)).reused,true);
  assert.equal(studioToolAcceptsArtifact('audio.scene-sfx', final.steps.find(s=>s.id==='score')!.artifact),false);
  assert.equal(prepareProjectReview([final],source,'owner','other',now,'studio-score-v1'),final);
});
test('score rejects changed mood, stale revision, copied run, missing proof and byte mutation', async () => {
  const final=await finish();
  const changed={...source,title:'Traurig',genre:'Trauer',scenes:[]};
  for (const project of [changed,{...source,updatedAt:'2026-12-10T12:01:00Z'},{...source,ownerId:'foreign'}]) assert.equal(verifiedStudioDelivery(final,project,'owner'),undefined);
  assert.notEqual(prepareProjectReview([final],changed,'owner','new',now,'studio-score-v1')?.id,final.id);
  const damaged=structuredClone(final); const artifact=damaged.steps.find(s=>s.id==='score')!.artifact!;
  artifact.text=artifact.text.slice(0,100)+(artifact.text[100]==='A'?'B':'A')+artifact.text.slice(101);
  assert.equal(verifiedStudioDelivery(damaged,source,'owner'),undefined);
  assert.equal(verifiedStudioDelivery({...final,id:'copy'},source,'owner'),undefined);
  assert.equal(verifiedStudioDelivery({...final,steps:final.steps.map(s=>s.id==='verify'?{...s,checkpointDigest:undefined}:s)},source,'owner'),undefined);
});
test('explicit retry keeps completed score bytes and binds them to the new run', async () => {
  const partial=await advance(await advance(start()));
  const row=listStudioWorkspaceTasks(state(partial),'owner')[0];
  const cancelled=controlStudioWorkspaceTask(state(partial),'owner',partial.id,row.revision,'cancel','unused',now)!;
  assert.ok(cancelled); const saved={...state(partial),automationRuns:cancelled.automationRuns};
  const stopped=listStudioWorkspaceTasks(saved,'owner')[0]; assert.ok(stopped.recovery);
  const retry=controlStudioWorkspaceTask(saved,'owner',partial.id,stopped.revision,'retry','successor',now)!; assert.ok(retry);
  const next=retry.automationRuns.find(r=>r.id==='successor')!;
  assert.equal(next.steps.find(s=>s.id==='score')?.artifact?.text,partial.steps.find(s=>s.id==='score')?.artifact?.text);
  assert.notEqual(next.steps.find(s=>s.id==='score')?.checkpointDigest,partial.steps.find(s=>s.id==='score')?.checkpointDigest);
  const final=await finish(next); assert.ok(verifiedStudioDelivery(final,source,'owner'));
  assert.equal(controlStudioWorkspaceTask({...saved,automationRuns:retry.automationRuns},'owner',partial.id,stopped.revision,'retry','another',now),undefined);
});
function request(run:AutomationRun, dest=target) {const file=verifiedStudioDelivery(run,source,'owner')!.files.find(f=>f.format==='wav')!; return {confirmed:true,projectId:dest.id,projectVersion:dest.version,projectUpdatedAt:dest.updatedAt,sha256:file.sha256};}
test('verified project adoption preserves original asset, source and snapshots and deduplicates exact WAV', async () => {
  const run=await finish(); const initial=state(run); const before=JSON.stringify(initial); const body=request(run);
  const result=await adoptStudioDeliveryAudio(initial,'owner',run.id,body,'new-asset',now);
  assert.equal(result.status,201); if(!('project' in result)) assert.fail('Expected project');
  assert.equal(result.asset.type,'music'); assert.equal(result.asset.studioDelivery?.sha256,body.sha256);
  assert.equal(hash(Buffer.from(result.asset.url.split(',')[1],'base64')),body.sha256);
  assert.deepEqual(result.project.assets.slice(1),target.assets); assert.deepEqual(result.project.snapshots,target.snapshots);
  assert.equal(JSON.stringify(initial),before); assert.equal(result.project.version,target.version); assert.ok(Date.parse(result.project.updatedAt)>Date.parse(target.updatedAt));
  assert.equal((await adoptStudioDeliveryAudio(state(run,source,result.project),'owner',run.id,body,'duplicate',now)).status,409);
  const again=await adoptStudioDeliveryAudio(state(run,source,result.project),'owner',run.id,request(run,result.project),'duplicate',now);
  assert.equal(again.status,200); assert.ok('reused' in again && again.reused && again.asset.id==='new-asset');
});
test('adoption fails closed for unconfirmed, stale, foreign, duplicate, pending and altered requests', async () => {
  const run=await finish(); const body=request(run); const valid=state(run);
  for (const [s,r,expected] of [
    [valid,{...body,confirmed:false},400], [valid,{...body,url:'https://example.test'},400], [valid,{...body,sha256:'0'.repeat(64)},409],
    [valid,{...body,projectVersion:99},409], [state(run,{...source,ownerId:'other'}),body,404], [state(run,source,{...target,ownerId:'other'}),body,404],
    [{...valid,automationRuns:[run,run]},body,404], [{...valid,projects:[source,target,target]},body,404], [state(start()),body,409],
    [state(run,{...source,updatedAt:'2026-12-10T12:01:00Z'}),body,409],
    [state(run,source,{...target,assets:Array.from({length:200},(_,i)=>({...target.assets[0],id:String(i)}))}),body,409],
  ] as const) assert.equal((await adoptStudioDeliveryAudio(s,'owner',run.id,r,'new-asset',now)).status,expected);
});
test('existing SFX and package WAV use the same adoption route without changing their type', async () => {
  for (const kind of ['scene-sfx-v1','studio-assets-v1'] as const) {
    const run=await finish(start(kind)); const result=await adoptStudioDeliveryAudio(state(run),'owner',run.id,request(run),'new',now);
    assert.equal(result.status,201); assert.ok('asset' in result && result.asset.type==='audio' && result.asset.studioDelivery?.kind===kind);
  }
});
test('same project adoption invalidates the old source revision instead of creating duplicates', async () => {
  const run=await finish(); const body=request(run,source); const first=await adoptStudioDeliveryAudio(state(run),'owner',run.id,body,'first',now);
  assert.equal(first.status,201); if(!('project' in first)) assert.fail('Expected project');
  const next={...body,projectUpdatedAt:first.project.updatedAt};
  assert.equal((await adoptStudioDeliveryAudio(state(run,first.project),'owner',run.id,next,'second',now)).status,409);
  assert.equal(first.project.assets.length,1);
});

test('oversized target snapshot blocks copy without deleting any media or changing state', async () => {
  const run=await finish();
  const archived = {...target, snapshots:[{state:{assets:[{...target.assets[0],url:'x'.repeat(20*1024*1024)}]}}] as StudioProject['snapshots']};
  const input=state(run,source,archived);
  const result=await adoptStudioDeliveryAudio(input,'owner',run.id,request(run,archived),'new',now);
  assert.equal(result.status,413); assert.equal(archived.assets.length,1); assert.equal(archived.snapshots[0].state.assets.length,1);
});

test('local score and SFX cannot reuse conflicting or unproven byte-identical archive assets', async () => {
  for(const kind of ['studio-score-v1','scene-sfx-v1','studio-assets-v1'] as const) {
    const run=await finish(start(kind));
    const first=await adoptStudioDeliveryAudio(state(run),'owner',run.id,request(run),'new',now);
    assert.ok(!('error' in first));
    for(const assets of [
      [{...first.asset,modelId:'unrelated'}],
      [{...first.asset,durationSec:100}],
      [{...first.asset,studioDelivery:undefined}],
      [{...first.asset,studioDelivery:{...first.asset.studioDelivery!,sha256:'0'.repeat(64)}}],
      [first.asset,{...first.asset,id:'alias',type:'audio' as const,modelId:'unrelated'}],
      [first.asset,{...first.asset,id:'duplicate'}],
    ]) {
      const dest={...first.project,assets};
      const input=state(run,source,dest), before=JSON.stringify(input);
      assert.equal((await adoptStudioDeliveryAudio(input,'owner',run.id,request(run,dest),'other',now)).status,409);
      assert.equal(JSON.stringify(input),before);
    }
    const repeat=await adoptStudioDeliveryAudio(state(run,source,first.project),'owner',run.id,request(run,first.project),'other',now);
    assert.ok(!('error' in repeat) && repeat.reused);
  }
});


test('client local audio acceptance verifies persisted provenance, full project and WAV rather than a detached ACK asset', async () => {
  for(const kind of ['studio-score-v1','scene-sfx-v1','studio-assets-v1'] as const) {
    const run=await finish(start(kind));
    const summary=listVerifiedStudioDeliveries(state(run),'owner')[0];
    const accepted=await adoptStudioDeliveryAudio(state(run),'owner',run.id,request(run),'new',now);
    assert.ok(!('error' in accepted));
    await verifyStudioLocalAudioAsset(target,accepted.project,summary,accepted.asset.id,false);
    await verifyStudioLocalAudioAsset(accepted.project,accepted.project,summary,accepted.asset.id,true);
    for(const changed of [
      {...accepted.project,assets:[accepted.asset]},
      {...accepted.project,assets:accepted.project.assets.map(asset=>asset.id===accepted.asset.id?{...asset,modelId:'wrong'}:asset)},
      {...accepted.project,assets:accepted.project.assets.map(asset=>asset.id===accepted.asset.id?{...asset,studioDelivery:{...asset.studioDelivery!,runId:'wrong'}}:asset)},
      {...accepted.project,assets:accepted.project.assets.map(asset=>asset.id===accepted.asset.id?{...asset,url:asset.url.slice(0,-8)+'AAAAAAAA'}:asset)},
      {...accepted.project,screenplay:'unexpected'},
    ]) await assert.rejects(verifyStudioLocalAudioAsset(target,changed,summary,accepted.asset.id,false));
  }
});

test('completed scene-sound delivery is tied to the actual selected sound, not only revision metadata', async () => {
  const run = await finish(start('scene-sfx-v1'));
  const changed = {...source, scenes: source.scenes.map(scene=>({...scene,soundCue:'Herzschlag.'}))};
  const original=verifiedStudioDelivery(run,source,'owner')!;
  assert.equal(original.files[0].sha256,'f4a16fa2c833ad802852b7042b8d3dd50c69d40fd252a11cf090177db58bada2');
  assert.equal(Boolean(verifiedStudioDelivery(run,changed,'owner')),false);
  assert.equal(presentAdaptiveSceneSound(run,changed).status,'fehler');
  assert.ok(presentAdaptiveSceneSound(run,changed).steps.every(step=>!step.artifact));
  assert.deepEqual(listVerifiedStudioDeliveries(state(run,changed),'owner'),[]);
  assert.equal(listStudioWorkspaceTasks(state(run,changed),'owner')[0].current,false);
  assert.equal(prepareProjectReview([run],changed,'owner','replacement',now,'scene-sfx-v1')?.id,'replacement');
  // The actual selected sound has not changed just because the prose changed.
  const same = {...source, scenes: source.scenes.map(scene=>({...scene,soundCue:'Regen. Leise Schritte.'}))};
  assert.ok(verifiedStudioDelivery(run,same,'owner'));
  assert.equal(prepareProjectReview([run],same,'owner','replacement',now,'scene-sfx-v1'),run);
});

test('completed production packages reject changed subtitles or sound at the same restored revision', async () => {
  const run=await finish(start('studio-assets-v1'));
  const changedText={...source,scenes:source.scenes.map(scene=>({...scene,speechTurns:[{speakerId:'mara',text:'Heute kommt niemand.'}]}))};
  const changedSound={...source,scenes:source.scenes.map(scene=>({...scene,soundCue:'Türknall.'}))};
  const original=verifiedStudioDelivery(run,source,'owner')!;
  assert.deepEqual(original.files.map(file=>file.sha256),['00fc4fa5985f772b0e84db3431176ebd32037c4ac390151829f802e4b3ccc582','f4a16fa2c833ad802852b7042b8d3dd50c69d40fd252a11cf090177db58bada2']);
  for(const changed of [changedText,changedSound]) {
    assert.equal(Boolean(verifiedStudioDelivery(run,changed,'owner')),false);
    assert.equal(presentStudioAssets(run,changed).status,'fehler');
    assert.ok(presentStudioAssets(run,changed).steps.every(step=>!step.artifact));
    assert.equal(listStudioWorkspaceTasks(state(run,changed),'owner')[0].current,false);
    assert.equal(prepareProjectReview([run],changed,'owner','replacement',now,'studio-assets-v1')?.id,'replacement');
  }
  assert.ok(verifiedStudioDelivery(run,{...source,logline:'Unrelated edit'},'owner'));
});

test('a retained local audio checkpoint cannot finish or resume against a changed restored source', async () => {
  let partial=start('scene-sfx-v1');
  for(let i=0;i<6&&!partial.steps.find(step=>step.id==='sfx')?.artifact;i++) partial=await advance(partial);
  assert.equal(partial.status,'läuft');
  assert.ok(partial.steps.find(step=>step.id==='sfx')?.artifact);
  const changed={...source,scenes:source.scenes.map(scene=>({...scene,soundCue:'Herzschlag.'}))};
  const stale=listStudioWorkspaceTasks(state(partial,changed),'owner')[0];
  assert.equal(stale.canResume,false);
  assert.equal(prepareProjectReview([partial],changed,'owner','other',now,'scene-sfx-v1'),undefined);
  assert.equal(controlStudioWorkspaceTask(state(partial,changed),'owner',partial.id,stale.revision,'resume','unused',now),undefined);
  const closed=await advance(partial,changed);
  assert.equal(closed.status,'fehler');
  assert.equal(closed.steps.find(step=>step.id==='verify')?.failureCode,'stale-input');
  assert.ok(partial.steps.find(step=>step.id==='sfx')?.artifact);
});
