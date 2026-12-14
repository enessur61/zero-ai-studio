import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProjectAsset } from '../src/types/zero.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { compileProjectMontage, defaultMontageDraft, isMontageImage, isMontageSoundtrack, montageSourcesCurrent,
  moveMontageShot, prepareProjectMontage, renderPreparedMontage, saveMontageDraft, restoreMontageDraft, clearMontageDraft, findMontageResumeProject, hasSavedMontageDraft, type MontageProject, type MontageDraft, type MontageRenderResult } from '../src/zero/studio/projectMontage.ts';

// Embedded PNG is checked by signature in compile; real image decode is covered by browser acceptance.
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const asset = (id: string, type: ProjectAsset['type'], url: string): ProjectAsset => ({ id, title: id, type, url, modelId: 'local', createdAt: '2026-12-10' });
const project: MontageProject = { id: 'my-project', version: 3, updatedAt: '2026-12-10T00:00:00Z', assets: [asset('one', 'image', png), asset('two', 'image', png)] };
const draft: MontageDraft = { ...defaultMontageDraft(project), shots: [{ assetId: 'one', durationSec: 2, camera: 'Statisch', caption: 'Anfang' }, { assetId: 'two', durationSec: 3, camera: 'Langsamer Zoom-In', caption: 'Ende' }] };
const signal = () => new AbortController().signal;
const decode = async () => ({ width: 640, height: 480 });
async function wav(seconds: number, silent = false) {
  const sampleRate = 16000, frames = sampleRate * seconds;
  const pcm = Float32Array.from({ length: frames }, (_, i) => silent ? 0 : .3 * Math.sin(i * 2 * Math.PI * 220 / sampleRate));
  const blob = audioBufferToWavBlob({ length: frames, numberOfChannels: 1, sampleRate, getChannelData: () => pcm });
  return `data:audio/wav;base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`;
}

test('compile creates a new frame-aligned timeline, preserves original assets and outputs exact SRT', () => {
  const before = structuredClone(project), original = structuredClone(draft);
  const plan = compileProjectMontage(project, draft);
  assert.equal(plan.durationSec, 5);
  assert.deepEqual(plan.scenes.map(s => [s.id, s.index, s.durationSec, s.cameraMovement]), [['montage-1',0,2,'Statisch'],['montage-2',1,3,'Langsamer Zoom-In']]);
  assert.ok(plan.scenes.every(s => !s.videoUrl && !s.audioDataUrl && !s.voiceover && !s.characterIds.length && s.imageUrl === png));
  assert.equal(plan.subtitleSrt, '1\n00:00:00,000 --> 00:00:02,000\nAnfang\n\n2\n00:00:02,000 --> 00:00:05,000\nEnde');
  assert.deepEqual(project, before); assert.deepEqual(draft, original);
  assert.notEqual(plan.draft.shots, draft.shots);
  assert.notEqual(plan.sourceAssets[0], project.assets[0]);
});

test('shot reordering updates timing and leaves original selection untouched', () => {
  const reversed = moveMontageShot(draft.shots, 1, -1);
  assert.deepEqual(reversed.map(s => s.assetId), ['two','one']);
  assert.deepEqual(draft.shots.map(s => s.assetId), ['one','two']);
  const p = compileProjectMontage(project, { ...draft, shots: reversed });
  assert.match(p.subtitleSrt, /00:00:00,000 --> 00:00:03,000\nEnde/);
  assert.deepEqual(moveMontageShot(draft.shots, 0, -1), draft.shots);
  assert.throws(() => moveMontageShot(draft.shots, 2, -1), /Schnittposition/);
});

test('revision, ambiguous identity, external sources and malformed media fail closed', () => {
  assert.equal(isMontageImage(asset('remote','image','https://example.test/x.png')), false);
  assert.equal(isMontageImage(asset('svg','image','data:image/svg+xml;base64,AAAA')), false);
  assert.equal(isMontageSoundtrack(asset('remote','audio','blob:remote')), false);
  for (const bad of [
    { ...project, id: 'other' }, { ...project, version: 4 }, { ...project, updatedAt: 'changed' },
    { ...project, assets: [...project.assets, project.assets[0]] },
    { ...project, assets: [asset('one','image','https://example.test/x.png'), project.assets[1]] },
    { ...project, assets: [asset('one','image','data:image/png;base64,QUFBQUFBQUFBQUFB'), project.assets[1]] },
    { ...project, assets: [asset('one','script',png), project.assets[1]] },
  ]) assert.throws(() => compileProjectMontage(bad, draft));
  assert.throws(() => compileProjectMontage(project, { ...draft, soundtrackId: 'one' }), /WAV/);
});

test('duration, unique selection, format and caption limits are enforced', () => {
  for (const changes of [{ durationSec: NaN }, { durationSec: 1 }, { durationSec: 15.5 }, { durationSec: 16 }, { caption: 'x'.repeat(241) }, { caption: '\0' }, { camera: 'arbitrary script' }]) {
    assert.throws(() => compileProjectMontage(project, { ...draft, shots: [{ ...draft.shots[0], ...changes }] as MontageDraft['shots'] }));
  }
  assert.throws(() => compileProjectMontage(project, { ...draft, shots: [draft.shots[0], draft.shots[0]] }), /eindeutige/);
  const assets = Array.from({length: 5}, (_, i) => asset(String(i),'image',png));
  assert.throws(() => compileProjectMontage({...project, assets}, {...draft, shots: assets.map(a=>({assetId:a.id,durationSec:15,camera:'Statisch',caption:''}))}), /60 Sekunden/);
  assert.throws(() => compileProjectMontage(project, { ...draft, shots: [] }), /Montageentwurf/);
});

test('prepared sources become invalid if bytes, type, identity or revision change', () => {
  const plan = compileProjectMontage(project, draft);
  assert.equal(montageSourcesCurrent(project, plan), true);
  for (const changed of [{ ...project, updatedAt: 'later' }, { ...project, assets: [asset('one','image',png+'changed'), project.assets[1]] },
      { ...project, assets: [...project.assets, project.assets[0]] }, { ...project, assets: [project.assets[0]] }]) assert.equal(montageSourcesCurrent(changed, plan), false);
});

test('preflight performs actual bounded WAV parsing; only music may loop', async () => {
  const sound = await wav(2), longer = await wav(5), silence = await wav(5,true);
  const withAudio = {...project,assets:[...project.assets,asset('music','music',sound),asset('short','audio',sound),asset('voice','audio',longer),asset('silent','audio',silence)]};
  const plan = (id: string) => compileProjectMontage(withAudio,{...draft,soundtrackId:id});
  let calls = 0;
  const ready = await prepareProjectMontage(plan('music'),signal(),async () => { calls++; return decode(); });
  assert.equal(calls,2); assert.equal(ready.audioDurationSec,2); assert.equal(ready.imageCount,2);
  assert.equal((await prepareProjectMontage(plan('voice'),signal(),decode)).audioDurationSec,5);
  await assert.rejects(prepareProjectMontage(plan('short'),signal(),decode),/kürzer/);
  await assert.rejects(prepareProjectMontage(plan('silent'),signal(),decode),/Signal/);
  await assert.rejects(prepareProjectMontage(plan('music'),signal(),async()=>({width:8192,height:8192})),/Megapixel/);
  await assert.rejects(prepareProjectMontage(plan('music'),signal(),async()=>{throw Error('decode failed');}),/decode failed/);
});

test('cancelled preparation never yields a ready montage', async () => {
  const c = new AbortController(); let calls=0;
  await assert.rejects(prepareProjectMontage(compileProjectMontage(project,draft),c.signal,async()=>{calls++; c.abort(); return decode();}), {name:'AbortError'});
  assert.equal(calls,1);
});

function fixtureResult(plan: ReturnType<typeof compileProjectMontage>, patch: Partial<MontageRenderResult> = {}): MontageRenderResult {
  const blob = new Blob(['fixture'],{type:'video/mp4'});
  return {blob, videoUrl:URL.createObjectURL(blob), mimeType:'video/mp4', durationSec:plan.durationSec, sizeBytes:blob.size,
    hasAudioTrack:Boolean(plan.audioUrl), audioTrackMetadataVerified:true, videoDecodeVerified:true, browserAudioTrackDetected:null,
    subtitleSrt:plan.subtitleSrt, ...patch};
}

test('renderer gets exact local inputs, strict stills and no own-server or inference permission', async () => {
  const plan=compileProjectMontage(project,draft), prepared=await prepareProjectMontage(plan,signal(),decode);
  const out=await renderPreparedMontage(prepared,async options=>{
    assert.equal(options.requireSceneStills,true); assert.equal(options.preserveSceneTiming,true); assert.equal(options.allowOwnServerCpuMp4,false);
    assert.equal(options.requireMp4,true); assert.equal(options.includeSceneVoiceovers,false); assert.equal(options.requestedResolution,'720p');
    assert.deepEqual(options.scenes,plan.scenes); return fixtureResult(plan);
  },signal());
  assert.equal(out.audioSignalVerified,false); URL.revokeObjectURL(out.video.videoUrl);
});

test('renderer output must match exact duration, subtitles, container, decode and audio state; stale URL released', async () => {
  const plan=compileProjectMontage(project,draft), prepared=await prepareProjectMontage(plan,signal(),decode);
  for (const patch of [{durationSec:4},{subtitleSrt:'other'},{hasAudioTrack:true},{videoDecodeVerified:false},{audioTrackMetadataVerified:false},{sizeBytes:999},{mimeType:'video/webm'}]) {
    const output=fixtureResult(plan,patch);
    await assert.rejects(renderPreparedMontage(prepared,async()=>output,signal()),/Montageplan/);
    await assert.rejects(fetch(output.videoUrl));
  }
  const c=new AbortController(), output=fixtureResult(plan);
  await assert.rejects(renderPreparedMontage(prepared,async()=>{c.abort();return output;},c.signal),{name:'AbortError'});
  await assert.rejects(fetch(output.videoUrl));
});

test('selected audio requires actual output audio verifier; failed proof releases the output', async () => {
  const withMusic={...project,assets:[...project.assets,asset('music','music',await wav(2))]};
  const plan=compileProjectMontage(withMusic,{...draft,soundtrackId:'music'}), prepared=await prepareProjectMontage(plan,signal(),decode);
  let verifies=0;
  const result=await renderPreparedMontage(prepared,async opts=>{assert.equal(opts.audioUrl,plan.audioUrl);return fixtureResult(plan);},signal(),undefined,async(blob,duration)=>{
    verifies++; assert.equal(blob.type,'video/mp4');assert.equal(duration,5);
  });
  assert.equal(verifies,1); assert.equal(result.audioSignalVerified,true); URL.revokeObjectURL(result.video.videoUrl);
  const bad=fixtureResult(plan);
  await assert.rejects(renderPreparedMontage(prepared,async()=>bad,signal(),undefined,async()=>{throw Error('No audio signal');}),/No audio signal/);
  await assert.rejects(fetch(bad.videoUrl));
});

function checkpointStorage() {
  const values = new Map<string,string>();
  return { getItem: (key:string)=>values.get(key)??null, setItem: (key:string,value:string)=>{values.set(key,value);}, values };
}
const otherPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=';

test('saved montage rejects substituted image or soundtrack at the same restored project revision', async () => {
  const storage=checkpointStorage(), sound=await wav(5);
  const owned={...project,ownerId:'owner',assets:[...project.assets,asset('track','audio',sound)]};
  const edit={...draft,soundtrackId:'track'};
  assert.equal(await saveMontageDraft(storage,owned,edit),true);
  assert.ok(await restoreMontageDraft(storage,owned));
  assert.doesNotMatch([...storage.values.values()].join(''),/data:image|data:audio|blob:/);
  const changedImage={...owned,assets:[{...owned.assets[0],url:otherPng},...owned.assets.slice(1)]};
  assert.equal(await restoreMontageDraft(storage,changedImage),undefined);
  const bytes=Buffer.from(sound.split(',')[1],'base64'); bytes[100]^=1;
  const changedAudio={...owned,assets:owned.assets.map(a=>a.id==='track'?{...a,url:'data:audio/wav;base64,'+bytes.toString('base64')}:a)};
  assert.equal(await restoreMontageDraft(storage,changedAudio),undefined);
  assert.ok(await restoreMontageDraft(storage,{...owned,assets:[...owned.assets,asset('extra','image',otherPng)]}));
});

test('montage recovery pointer rejects ambiguous project identities, including foreign duplicates', async () => {
  const storage=checkpointStorage(), owned={...project,ownerId:'owner'};
  assert.equal(await saveMontageDraft(storage,owned,draft),true);
  assert.equal(findMontageResumeProject(storage,[owned]),owned.id);
  assert.equal(findMontageResumeProject(storage,[owned,{...owned,ownerId:'foreign'}]),undefined);
  assert.equal(findMontageResumeProject(storage,[owned,structuredClone(owned)]),undefined);
});

test('an explicitly removed stale montage checkpoint can be cleared only by its original project owner', async () => {
  const storage=checkpointStorage(), owned={...project,ownerId:'owner'};
  assert.equal(await saveMontageDraft(storage,owned,draft),true);
  const stale={...owned,version:4,assets:[]};
  assert.equal(clearMontageDraft(storage,{...stale,ownerId:'foreign'}),false);
  assert.equal(clearMontageDraft(storage,{...stale,id:'another'}),false);
  assert.equal(clearMontageDraft(storage,stale),true);
  assert.equal(await restoreMontageDraft(storage,owned),undefined);
});

test('prepared montage is bound to the project owner as well as exact revision and sources', () => {
  const owned={...project,ownerId:'owner'}, plan=compileProjectMontage(owned,draft);
  assert.equal(montageSourcesCurrent(owned,plan),true);
  assert.equal(montageSourcesCurrent({...owned,ownerId:'foreign'},plan),false);
});

const montageStorageKey = 'zero:studio-session:v1:montage-checkpoint';

test('legacy v1 edits remain readable without claiming decoder proof; an explicit save upgrades only the selected source pins', async () => {
  const storage=checkpointStorage(), owned={...project,ownerId:'owner'};
  storage.setItem(montageStorageKey,JSON.stringify(JSON.stringify({version:1,ownerId:'owner',draft})));
  assert.deepEqual(await restoreMontageDraft(storage,owned),draft);
  assert.equal(await saveMontageDraft(storage,owned,draft),true);
  const payload=JSON.parse(JSON.parse(storage.getItem(montageStorageKey)!));
  assert.equal(payload.version,2);
  assert.deepEqual(payload.sources.map((pin:{id:string})=>pin.id),['one','two']);
  assert.ok(payload.sources.every((pin:{sha256:string})=>/^[a-f0-9]{64}$/u.test(pin.sha256)));
  assert.equal(payload.sources[0].sha256,payload.sources[1].sha256);
  assert.equal(hasSavedMontageDraft(storage,{...owned,ownerId:'foreign'}),false);
  // Inconsistent saved pin metadata cannot authorize restoration.
  payload.sources[0].sha256='0'.repeat(64);
  storage.setItem(montageStorageKey,JSON.stringify(JSON.stringify(payload)));
  assert.equal(await restoreMontageDraft(storage,owned),undefined);
  assert.equal(hasSavedMontageDraft(storage,owned),true,'stale copy is preserved for explicit removal');
});

test('late source, session or competing checkpoint changes cannot commit or publish an obsolete saved edit', async () => {
  const storage=checkpointStorage(), owned=structuredClone({...project,ownerId:'owner'});
  assert.equal(await saveMontageDraft(storage,owned,draft),true);
  const original=storage.getItem(montageStorageKey);
  let current=true;
  const pending=saveMontageDraft(storage,owned,{...draft,burnSubtitles:false},()=>current);
  current=false;
  await assert.rejects(pending,/geändert/);
  assert.equal(storage.getItem(montageStorageKey),original);
  const sourceChange=saveMontageDraft(storage,owned,draft);
  owned.assets[0].url=otherPng;
  await assert.rejects(sourceChange,/geändert/);
  assert.equal(storage.getItem(montageStorageKey),original);
  owned.assets[0].url=png;
  const competing=saveMontageDraft(storage,owned,{...draft,burnSubtitles:false});
  storage.setItem(montageStorageKey,'"other explicitly saved edit"');
  assert.equal(await competing,false);
  assert.equal(storage.getItem(montageStorageKey),'"other explicitly saved edit"');
  storage.setItem(montageStorageKey,original!);
  const restoring=restoreMontageDraft(storage,owned);
  clearMontageDraft(storage,owned);
  assert.equal(await restoring,undefined);
  assert.equal(storage.getItem(montageStorageKey),'""');
});
