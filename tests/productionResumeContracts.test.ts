import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLazyReadinessCheck } from '../src/zero/core/lazyReadiness.ts';
import { prepareDirectorClipIdentity, resolvePendingClipPrompt, locateDirectorCutIdentity, resolveDirectorPendingCut, unreferencedDirectorCutInputs } from '../src/zero/memory/clipPromptIdentity.ts';
import { productionSignature, productionArchiveId, productionMediaDigest } from '../lib/productionSignature.ts';
import { findCompleteArchivedClip, ltxSceneCut, createSceneArchiveLookup } from '../lib/fullSceneClips.ts';
import { buildDirectorModelPrompt } from '../lib/directorMotionPrompt.ts';
import { prepareMotionPrompt } from '../lib/clipQuality.ts';

test('wide framing is isolated from every previous signed portrait variant and pending job',async()=>{
  const base={model:'ltx23',prompt:'One continuous shot',durationSec:8,seed:36};
  const history=new Set(['An older exact instruction']);
  const portrait=await prepareDirectorClipIdentity(base,base.prompt,history,undefined,{scene:'one'});
  const landscape=await prepareDirectorClipIdentity({...base,clipLayout:'wide-v1' as const},base.prompt,history,undefined,{scene:'one'});
  const old=await portrait.archiveSignatures(),wide=await landscape.archiveSignatures();
  assert.equal(old.length,3);
  assert.equal(wide.length,3);
  for(const signature of old) {
    assert.equal(await landscape.exactInput(signature),undefined);
    assert.ok(!wide.includes(signature));
  }
  for(const signature of wide) {
    assert.equal(await portrait.exactInput(signature),undefined);
    assert.equal((await landscape.exactInput(signature))?.clipLayout,'wide-v1');
  }
  assert.equal((await portrait.exactInput(old[0]))?.prompt,base.prompt);
});
import { sceneCharacterSeed } from '../lib/zeroGpuContracts.ts';

test('archive-only work does not check the narrator provider; missing work shares one readiness check', async () => {
  let checks = 0;
  let finish!: () => void;
  const ready = createLazyReadinessCheck(async () => { checks++; await new Promise<void>(resolve => { finish = resolve; }); });
  const archived = 'data:audio/wav;base64,YQ==';
  assert.ok(archived);
  assert.equal(checks, 0);
  const a = ready();
  const b = ready();
  await Promise.resolve();
  assert.equal(checks, 1);
  finish();
  await Promise.all([a, b]);
  await ready();
  assert.equal(checks, 1);
});

test('readiness failure is not retried in the same attempt, and cancellation prevents a new check', async () => {
  let checks = 0;
  const failed = createLazyReadinessCheck(async () => { checks++; throw Error('provider unavailable'); });
  await assert.rejects(failed(), /provider unavailable/);
  await assert.rejects(failed(), /provider unavailable/);
  assert.equal(checks, 1);
  const controller = new AbortController();
  controller.abort();
  const cancelled = createLazyReadinessCheck(async () => { checks++; });
  await assert.rejects(cancelled(controller.signal), { name: 'AbortError' });
  assert.equal(checks, 1);
});

test('historical prompt is recoverable only when the full signed media identity agrees', async () => {
  const base = { model: 'ltx23', durationSec: 8, seed: 42, image: 'image-digest', audio: null };
  const sign = (prompt: string) => productionSignature({ ...base, prompt });
  const old = 'Elias opens the door.';
  const current = old + ' Preserve clothing and expression.';
  const signature = await sign(old);
  const seen: string[] = [];
  const matched = await resolvePendingClipPrompt([current, current, old], signature, async prompt => {
    seen.push(prompt); return sign(prompt);
  });
  assert.equal(matched, old);
  assert.deepEqual(seen, [current, old]);
  const id = await productionArchiveId('episode', 'scene', signature);
  const url = await findCompleteArchivedClip('episode', { id: 'scene', title: 'Elias', durationSec: 8, productionSignature: signature }, [
    { id, projectId: 'episode', sceneId: 'scene' },
  ], undefined, async () => 8);
  assert.equal(url, '/api/projects/episode/videos/' + id);
  assert.equal(await resolvePendingClipPrompt([current, old], signature,
    prompt => productionSignature({ ...base, seed: 43, prompt })), undefined);
  assert.equal(await resolvePendingClipPrompt([current], signature, sign), undefined);
  await assert.rejects(resolvePendingClipPrompt([old], 'bad', sign), /Signatur/);
});

test('aborted prompt verification cannot authorize later archive work', async () => {
  const controller = new AbortController();
  const signature = await productionSignature('old');
  await assert.rejects(resolvePendingClipPrompt(['old', 'new'], signature, async prompt => {
    controller.abort();
    return productionSignature(prompt);
  }, controller.signal), { name: 'AbortError' });
});

test('pre-ensemble video reservations and archives require the exact unreferenced media identity', async () => {
  const scene = {
    id: 'ensemble', title: 'Ensemble', durationSec: 8, characterIds: ['elias', 'mara'],
    videoPrompt: 'Elias und Mara wenden sich dem Fenster zu.', imagePrompt: 'Abendlicht', location: 'Wohnung',
  };
  const model = 'ltx23';
  const seed = sceneCharacterSeed(scene.characterIds, scene.id);
  const prompt = buildDirectorModelPrompt(scene, false, false).prompt;
  const previous = await productionSignature({
    model, prompt: 'Elias und Mara wenden sich dem Fenster zu.. Abendlicht. Wohnung',
    durationSec: scene.durationSec, seed, image: null, audio: null,
  });
  const variants = prepareMotionPrompt(prompt, false, { ...scene, narrationText: '', dialogueText: '' });
  const unreferenced = await prepareDirectorClipIdentity({ model, prompt, seed, durationSec: scene.durationSec },
    variants.prompt, variants.historicalPrompts);
  assert.deepEqual(await unreferenced.exactInput(previous), { model, prompt, seed, durationSec: scene.durationSec });
  assert.ok((await unreferenced.archiveSignatures()).includes(previous));
  const id = await productionArchiveId('episode', scene.id, previous);
  const assets = [{ id, projectId: 'episode', sceneId: scene.id, productionSignature: previous }];
  const reusable = await findCompleteArchivedClip('episode', { ...scene, productionSignature: previous }, assets, undefined, async () => 8);
  assert.equal(reusable, '/api/projects/episode/videos/' + id);
  assert.equal(await findCompleteArchivedClip('different-episode', { ...scene, productionSignature: previous },
    assets, undefined, async () => assert.fail('foreign archive must not be decoded')), undefined);

  for (const change of [{ image: new Blob(['contact sheet'], { type: 'image/jpeg' }) }, { seed: seed + 1 },
    { durationSec: 9 }, { model: 'ltx25audio' }]) {
    const changed = await prepareDirectorClipIdentity({ model, prompt, seed, durationSec: scene.durationSec, ...change },
      variants.prompt, variants.historicalPrompts);
    assert.equal(await changed.exactInput(previous), undefined);
  }
  const cancelled = new AbortController();
  const identity = await prepareDirectorClipIdentity({ model, prompt, seed, durationSec: scene.durationSec },
    variants.prompt, variants.historicalPrompts, cancelled.signal);
  cancelled.abort();
  await assert.rejects(identity.exactInput(previous), { name: 'AbortError' });
});

test('a later portrait does not hide signed unreferenced ensemble cuts at either frame-plan duration', async () => {
  const cut = ltxSceneCut(1.1, 27 / 24);
  const base = { model: 'ltx23', prompt: 'Elias und Mara wenden sich zum Fenster.', seed: 42 };
  const { current, historical } = unreferencedDirectorCutInputs(base, cut);
  const identify = <T extends typeof base & { durationSec: number; image?: Blob }>(input: T) =>
    prepareDirectorClipIdentity(input, input.prompt, new Set<string>());
  for (const durationSec of [1.2, 1.1]) {
    const saved = await identify({ ...base, durationSec });
    const withPortrait = await identify({ ...base, durationSec, image: new Blob(['portrait']) });
    assert.equal(await withPortrait.exactInput(saved.signature), undefined);
    const resumed = await resolveDirectorPendingCut(saved.signature, current, identify, historical);
    assert.equal(resumed?.durationSec, durationSec);
    assert.equal(resumed.image, undefined);
    const id = await productionArchiveId('episode', 'ensemble', saved.signature);
    const assets = [{ id, projectId: 'episode', sceneId: 'ensemble', productionSignature: saved.signature }];
    const lookup = createSceneArchiveLookup(assets, async () => assets,
      (signature, records) => findCompleteArchivedClip('episode',
        { id: 'ensemble', title: 'Ensemble', durationSec: cut.requiredDurationSec, productionSignature: signature },
        records, undefined, async () => 1.2));
    const result = await locateDirectorCutIdentity(current, identify, lookup, historical);
    assert.equal(result.archive, '/api/projects/episode/videos/' + id);
    assert.equal(result.input.durationSec, durationSec);
  }
  const equalCuts = unreferencedDirectorCutInputs(base, ltxSceneCut(8, 8));
  assert.equal(await equalCuts.historical(), undefined);
});

test('measured media padding of one export frame is reusable without expanding the authored shot', async () => {
  const { prepareFullSceneClips, ltx23ClipDuration } = await import('../lib/fullSceneClips.ts');
  const scene = { id: 's', title: 'Archived shot', durationSec: 10, productionSignature: 'a'.repeat(64) };
  const id = await productionArchiveId('p', scene.id, scene.productionSignature);
  const assets = [{ id, projectId: 'p', sceneId: scene.id }];
  const padded = 10.04;
  assert.throws(() => ltx23ClipDuration(padded), /höchstens 10/);
  assert.equal(await findCompleteArchivedClip('p', scene, assets, undefined, async () => padded), `/api/projects/p/videos/${id}`);
  const clips = await prepareFullSceneClips([scene], {
    generate: async (_scene, duration) => { assert.equal(duration, 10); return new Blob(['fixture']); },
    measure: async () => padded,
    archive: async () => `/api/projects/p/videos/${id}`,
  });
  assert.equal(clips.get(scene.id), `/api/projects/p/videos/${id}`);
  assert.equal(scene.durationSec, 10);
});

test('strict clip checks reject short coverage and source padding beyond one export frame', async () => {
  const { prepareFullSceneClips } = await import('../lib/fullSceneClips.ts');
  const scene = { id: 's', title: 'Shot', durationSec: 10, productionSignature: 'a'.repeat(64) };
  const id = await productionArchiveId('p', scene.id, scene.productionSignature);
  for (const duration of [9.99, 10.05, 11, Infinity, NaN]) {
    await assert.rejects(findCompleteArchivedClip('p', scene, [{ id, projectId: 'p', sceneId: scene.id }], undefined, async () => duration));
    await assert.rejects(prepareFullSceneClips([scene], {
      generate: async () => new Blob(['fixture']), measure: async () => duration,
      archive: async () => assert.fail('invalid clip must not be archived'),
    }));
  }
});

test('invalid signed archive identities cannot be interpreted as missing clips', async () => {
  const scene = { id: 's', title: 'Shot', durationSec: 10 };
  for (const productionSignature of ['', 'bad', 'A'.repeat(64)]) {
    await assert.rejects(findCompleteArchivedClip('p', { ...scene, productionSignature }, [], undefined, async () => assert.fail('invalid identity must not probe archive')), /Signatur/i);
  }
  await assert.rejects(findCompleteArchivedClip('p', { ...scene, durationSec: 10.04, productionSignature: 'a'.repeat(64) }, []), /höchstens 10/);
});

test('a later unknown clip reservation blocks missing-work preflight unless its exact archive ID exists', async () => {
  const { createDirectorClipJournal, assertNoUnresolvedClipReservations } = await import('../lib/directorClipJobs.ts');
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
  const scenes = [{ id: 'first', title: 'First' }, { id: 'later', title: 'Later' }];
  const signature = 'b'.repeat(64);
  const journal = createDirectorClipJournal('p', 'later', storage);
  journal.begin(signature, 'ltx23', '/generate_video');
  const id = await productionArchiveId('p', 'later', signature);
  for (const assets of [[], [{ id, projectId: 'other', sceneId: 'later' }], [{ id, projectId: 'p', sceneId: 'first' }], [{ id: 'wrong', projectId: 'p', sceneId: 'later' }]]) {
    await assert.rejects(assertNoUnresolvedClipReservations('p', scenes, assets, undefined, storage), /Later.*unbekannt/);
  }
  await assertNoUnresolvedClipReservations('p', scenes, [{ id, projectId: 'p', sceneId: 'later' }], undefined, storage);
  assert.deepEqual(journal.read(), { signature, model: 'ltx23', endpoint: '/generate_video' }, 'metadata is not archive confirmation or permission to clear');
  journal.accepted(signature, 'job-42');
  await assertNoUnresolvedClipReservations('p', scenes, [], undefined, storage);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(assertNoUnresolvedClipReservations('p', scenes, [], controller.signal, storage), { name: 'AbortError' });
});

test('cancelling clip identity during a stalled reference read releases the production without hashing later audio', async () => {
  const controller = new AbortController();
  const image = new Blob(['image']);
  const audio = new Blob(['audio']);
  let entered!: () => void, deliver!: (bytes: ArrayBuffer) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  image.arrayBuffer = () => new Promise(resolve => { deliver = resolve; entered(); });
  audio.arrayBuffer = async () => assert.fail('cancelled identity must not read audio');
  const pending = prepareDirectorClipIdentity({ model: 'ltx25audio', prompt: 'old', durationSec: 8, seed: 2, image, audio }, 'new', new Set(['old']), controller.signal);
  await started;
  controller.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await assert.rejects(Promise.race([pending, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('identity stalled')), 500); })]), { name: 'AbortError' });
  } finally { clearTimeout(timer); deliver(new Uint8Array([1]).buffer); }
});

test('clip identity snapshots reference bytes and authored variants before the first asynchronous read', async () => {
  const original = new Blob(['original']);
  const originalBytes = await original.arrayBuffer();
  const changed = new Blob(['changed']);
  let entered!: () => void, deliver!: (bytes: ArrayBuffer) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  original.arrayBuffer = () => new Promise(resolve => { deliver = resolve; entered(); });
  const base = { model: 'ltx23', prompt: 'old', durationSec: 8, seed: 42, image: original };
  const historical = new Set(['old']);
  const pending = prepareDirectorClipIdentity(base, 'new', historical);
  await started;
  base.image = changed; base.seed = 99; base.durationSec = 9;
  historical.clear(); historical.add('unreviewed');
  deliver(originalBytes);
  const identity = await pending;
  const expected = await prepareDirectorClipIdentity({ model: 'ltx23', prompt: 'old', durationSec: 8, seed: 42, image: new Blob(['original']) }, 'new', new Set(['old']));
  assert.equal(identity.input.image, original);
  assert.equal(identity.input.seed, 42);
  assert.equal(identity.input.durationSec, 8);
  assert.equal(identity.signature, expected.signature);
  assert.deepEqual(await identity.archiveSignatures(), await expected.archiveSignatures());
  assert.equal((await identity.exactInput((await expected.archiveSignatures())[1]))?.prompt, 'old');
  assert.ok(Object.isFrozen(identity.input));
  const unreviewed = await productionSignature({ model: 'ltx23', prompt: 'unreviewed', durationSec: 8, seed: 42,
    image: await productionMediaDigest(new Blob(['original'])), audio: null });
  assert.equal(await identity.exactInput(unreviewed), undefined);
});


test('expanded CFR cut recovers the exact legacy audio/prompt archive and never submits old duration on a miss', async () => {
  const cut = ltxSceneCut(1.1, 27 / 24);
  assert.deepEqual(cut, {requiredDurationSec: 1.125, requestSec: 1.2, legacyRequestSec: 1.1});
  const image = new Blob(['portrait']);
  // Distinct immutable WAV fixtures exercise actual media digests, including
  // the old padding bytes. No provider or decoder is invoked.
  const old = {model:'ltx25audio', prompt:'old', durationSec:cut.legacyRequestSec, seed:42, image, audio:new Blob(['old wav'])};
  const current = {...old, durationSec:cut.requestSec, audio:new Blob(['new padded wav'])};
  const identify = (input: typeof current) => prepareDirectorClipIdentity(input,'current',new Set(['old']));
  const prior = await identify(old), preferred = await identify(current);
  const legacySignature = (await prior.archiveSignatures())[1];
  const archived = {id:await productionArchiveId('p','shot',legacySignature), projectId:'p', sceneId:'shot', productionSignature:legacySignature};
  let probes = 0, refreshes = 0, historical = 0;
  const lookup = createSceneArchiveLookup([],async()=>{refreshes++;return [archived]},async (signature,assets)=>
    findCompleteArchivedClip('p',{id:'shot',title:'Dialog',durationSec:cut.requiredDurationSec,productionSignature:signature},assets,undefined,async()=>{probes++;return 1.2}));
  const found = await locateDirectorCutIdentity(current,identify,lookup,async()=>{historical++;return old});
  assert.equal(found.archive,`/api/projects/p/videos/${archived.id}`);
  assert.equal(found.input.durationSec,1.1); assert.equal(found.input.audio,old.audio);
  assert.equal(probes,1); assert.equal(refreshes,1); assert.equal(historical,1);
  const miss = await locateDirectorCutIdentity(current,identify,async()=>undefined,async()=>old);
  assert.equal(miss.archive,undefined); assert.equal(miss.signature,preferred.signature);
  assert.equal(miss.input.durationSec,1.2); assert.equal(miss.input.audio,current.audio);
  const recovered=await resolveDirectorPendingCut(legacySignature,current,identify,async()=>old);
  assert.equal(recovered?.durationSec,1.1);assert.equal(recovered?.prompt,'old');assert.equal(recovered?.audio,old.audio);
  assert.equal(await resolveDirectorPendingCut('f'.repeat(64),current,identify,async()=>old),undefined);
  assert.equal((await resolveDirectorPendingCut(preferred.signature,current,identify,async()=>assert.fail('no historical lookup after match')))?.durationSec,1.2);
});

test('short or uncertain historical archive and cancellation cannot become fresh video work', async () => {
  const cut=ltxSceneCut(1.1,1.125),current={model:'ltx23',prompt:'shot',durationSec:cut.requestSec,seed:1},old={...current,durationSec:cut.legacyRequestSec};
  const identify=(input:typeof current)=>prepareDirectorClipIdentity(input,input.prompt,new Set());
  const prior=await identify(old),record={id:await productionArchiveId('p','s',prior.signature),projectId:'p',sceneId:'s',productionSignature:prior.signature};
  const lookup=(signatures:readonly string[])=>createSceneArchiveLookup([record],async()=>[record],async(signature,assets)=>
    findCompleteArchivedClip('p',{id:'s',title:'short archive',durationSec:cut.requiredDurationSec,productionSignature:signature},assets,undefined,async()=>1.1))(signatures);
  await assert.rejects(locateDirectorCutIdentity(current,identify,lookup,async()=>old),/deckt die Szene nicht/);
  await assert.rejects(locateDirectorCutIdentity(current,identify,async()=>{throw Error('archive read failed')},async()=>assert.fail('cannot interpret read failure as miss')),/archive read failed/);
  const controller=new AbortController();
  await assert.rejects(locateDirectorCutIdentity(current,identify,async()=>{controller.abort();return undefined},async()=>assert.fail('no history after abort'),controller.signal),{name:'AbortError'});
});

import { directorPerformanceContext, assertDirectorArchiveMiss } from '../src/zero/memory/clipPromptIdentity.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } from '../lib/sceneSpeech.ts';
const performanceScene = {id:'scene',durationSec:3,characterIds:['mara','elias'],videoPrompt:'Close shot',imagePrompt:'Station',cameraMovement:'Statisch' as const,location:'Station',timeOfDay:'Nacht',narrationText:'',dialogueText:'',speechTurns:[{speakerId:'mara',text:'Warte.',performance:'actor-sad' as const,audioAssetId:'take1'}]};
const performanceProfiles=[{id:'mara',name:'Mara',appearance:'Dark hair',faceFeatures:'Brown eyes',clothing:'Coat',consistencyPrompt:'Keep face'}, {id:'elias',name:'Elias',appearance:'Short hair',faceFeatures:'Blue eyes',clothing:'Jacket',consistencyPrompt:'Keep face'}];
const performanceFrame={startSec:0,durationSec:3,frameCount:72};
const performanceBase={model:'ltx23',prompt:'same wire prompt',durationSec:3,seed:42,image:new Blob(['same image'],{type:'image/png'})};
test('new cinematic signature binds ordered cast, visual direction and exact cut; old bytes remain lookup only',async()=>{
  const key=async (scene=performanceScene,frame=performanceFrame,profiles=performanceProfiles)=>prepareDirectorClipIdentity(performanceBase,performanceBase.prompt,new Set(['old prompt']),undefined,directorPerformanceContext(scene,frame,profiles,false));
  const current=await key();
  const old=await prepareDirectorClipIdentity(performanceBase,performanceBase.prompt,new Set(['old prompt']));
  assert.notEqual(current.signature,old.signature);
  assert.deepEqual((await current.archiveSignatures()).slice(0,2),[current.signature,old.signature]);
  assert.equal((await current.exactInput(old.signature))?.prompt,performanceBase.prompt);
  for(const changed of [await key({...performanceScene,characterIds:['elias','mara']}),await key(performanceScene,{...performanceFrame,startSec:1}),await key(performanceScene,{...performanceFrame,durationSec:2,frameCount:48}),await key(performanceScene,performanceFrame,[{...performanceProfiles[0],clothing:'Red coat'},performanceProfiles[1]]),await key({...performanceScene,location:'Street'}),await key({...performanceScene,speechTurns:[{...performanceScene.speechTurns[0],text:'Geh.'}]})]){
    assert.notEqual(changed.signature,current.signature);
    assert.equal(await changed.exactInput(current.signature),undefined);
  }
  assert.equal((await key({...performanceScene,speechTurns:[{...performanceScene.speechTurns[0],audioAssetId:'replacement'}]})).signature,current.signature);
  assert.throws(()=>directorPerformanceContext(performanceScene,{...performanceFrame,startSec:.01},performanceProfiles,false),/Schnittgrenze/);
  assert.throws(()=>directorPerformanceContext(performanceScene,performanceFrame,[...performanceProfiles,{...performanceProfiles[0],clothing:'Other'}],false),/Figurenprofile/);
});
test('audio-driven cinematic identity binds the verified recorded role clock and take, not just text',async()=>{
  const turns=performanceScene.speechTurns;
  const clock={version:1 as const,sampleRate:8000,totalSamples:8000,audioDigest:'a'.repeat(64),spans:[{speakerId:'mara',startSample:0,endSample:8000}]};
  const scene={...performanceScene,characterIds:['mara'],voiceover:{modelId:CAST_VOICE_MODEL,sourceText:sceneSpeechText(performanceScene),castSignature:castSpeechSignature(turns),castTimeline:clock}};
  const key=async(s=scene,c=clock)=>prepareDirectorClipIdentity({...performanceBase,model:'ltx25audio',audio:new Blob(['same audio'],{type:'audio/wav'})},performanceBase.prompt,new Set(),undefined,directorPerformanceContext(s,performanceFrame,performanceProfiles,true,c));
  const current=await key();
  const otherClock={...clock,audioDigest:'b'.repeat(64)};
  assert.notEqual((await key({...scene,voiceover:{...scene.voiceover,castTimeline:otherClock}},otherClock)).signature,current.signature);
  const replacement=[{...turns[0],audioAssetId:'replacement'}];
  assert.notEqual((await key({...scene,speechTurns:replacement,voiceover:{...scene.voiceover,castSignature:castSpeechSignature(replacement)}})).signature,current.signature);
  await assert.rejects(key(scene,otherClock),/Rollenzeitdaten/);
  await assert.rejects(key({...scene,voiceover:{...scene.voiceover,castSignature:'stale'}}),/Rollenzeitdaten/);
});
test('cut provenance binds reviewed archive bytes; mismatching archives never authorize automatic replacement',async()=>{
  const origin={sceneId:'prior',archiveUrl:'/api/projects/episode/videos/clip1',captureSec:2,bytes:{sha256:'c'.repeat(64),sizeBytes:2048,contentType:'video/mp4' as const}};
  const key=async(o=origin)=>prepareDirectorClipIdentity(performanceBase,performanceBase.prompt,new Set(),undefined,directorPerformanceContext(performanceScene,performanceFrame,performanceProfiles,false,undefined,o));
  const current=await key();
  assert.notEqual((await key({...origin,captureSec:1})).signature,current.signature);
  assert.notEqual((await key({...origin,bytes:{...origin.bytes,sha256:'d'.repeat(64)}})).signature,current.signature);
  await assert.rejects(key({...origin,sceneId:'scene'}),/Schnittreferenz/);
  await assert.rejects(key({...origin,bytes:{...origin.bytes,sha256:'bad'}}));
  assert.doesNotThrow(()=>assertDirectorArchiveMiss('episode','scene',[{projectId:'other',sceneId:'scene'},{projectId:'episode',sceneId:'prior'}]));
  assert.throws(()=>assertDirectorArchiveMiss('episode','scene',[{projectId:'episode',sceneId:'scene'}]),/Keine automatische Neuerzeugung/);
});

test('second historical clock variant is recovery-only and lazy, with no legacy dispatch after misses', async () => {
  const current = {model:'ltx25audio',prompt:'dialog',durationSec:2,seed:42,audio:new Blob(['aligned'])};
  const prior = {...current,audio:new Blob(['historically trimmed'])};
  const older = {...prior,durationSec:1.9};
  const identify = (input: typeof current) => prepareDirectorClipIdentity(input,input.prompt,new Set());
  const old = await identify(older), preferred = await identify(current);
  let visits = 0;
  const additional = async function* () { visits++; yield prior; visits++; yield older; };
  const lookup = async (signatures: readonly string[]) => signatures.includes(old.signature) ? 'existing-archive' : undefined;
  const found = await locateDirectorCutIdentity(current,identify,lookup,async()=>undefined,undefined,additional);
  assert.equal(found.archive,'existing-archive'); assert.equal(found.input.audio,older.audio); assert.equal(visits,2);
  const recovered=await resolveDirectorPendingCut(old.signature,current,identify,async()=>undefined,undefined,additional);
  assert.equal(recovered?.durationSec,1.9); assert.equal(recovered?.audio,prior.audio);
  const miss=await locateDirectorCutIdentity(current,identify,async()=>undefined,async()=>undefined,undefined,additional);
  assert.equal(miss.signature,preferred.signature); assert.equal(miss.input.audio,current.audio);
  const exact=await resolveDirectorPendingCut(preferred.signature,current,identify,async()=>assert.fail('unneeded duration'),undefined,async function*(){assert.fail('unneeded old clock');});
  assert.equal(exact?.audio,current.audio);
});
