import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILM_STYLES } from '../lib/filmStyleIntent.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { suggestBodyKeyframes, compileAuthoredBodyPrompt, authoredBodySource, BODY_RANGES } from '../lib/authoredBodyKeyframes.ts';
import { validKeyframes } from '../lib/creativeKeyframes.mjs';
import { compileSceneCameraRhythm } from '../lib/sceneCameraRhythm.ts';
import { compileVisualEffects } from '../lib/proceduralMedia.mjs';
import { CREATIVE_MOODS, compileCreativeCouncil, estimatedCaptionSeconds, type CreativeIntent } from '../src/zero/intelligence/creativeCouncil.ts';
import { prepareCreativeMontage } from '../src/zero/studio/creativeMontage.ts';
import { compileProjectMontage, defaultMontageDraft, montageSourcesCurrent, type MontageLocalMedia, type MontageProject, type MontageDraft } from '../src/zero/studio/projectMontage.ts';
import { localArtifactDataUrl } from '../src/zero/studio/localArtifactShelf.ts';
import type { FilmScene, StudioProject } from '../src/types/zero.ts';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=';
const project: MontageProject = { id: 'p', version: 1, updatedAt: 'now', assets: ['a','b','c'].map(id => ({ id, type: 'image', title: id, url: png, modelId: 'fixture', createdAt: 'now' })) };
const draft: MontageDraft = { ...defaultMontageDraft(project), shots: [
  { assetId: 'a', durationSec: 4, camera: 'Statisch', caption: 'Erster Abschnitt' },
  { assetId: 'b', durationSec: 4, camera: 'Statisch', caption: 'Ein langer Text '.repeat(9).trim() },
  { assetId: 'c', durationSec: 4, camera: 'Statisch', caption: 'Ende' },
] };
const intent: CreativeIntent = { style: 'auto', styleWords: 'Anime', mood: 'auto' };
const signal = () => new AbortController().signal;
const decode = async () => ({ width: 640, height: 480 });
const options = () => ({ addScore: true, mood: 'suspense' as const, signal: signal(), isCurrent: () => true });
const fixtureBlob = (seconds: number, peak = .5) => {
  const rate = 24000, frames = seconds * rate;
  const data = Float32Array.from({ length: frames }, (_, i) => peak * Math.sin(i * 2 * Math.PI * 220 / rate));
  return audioBufferToWavBlob({ length: frames, sampleRate: rate, numberOfChannels: 2, getChannelData: () => data });
};
const musicFixture = (onCall: () => void = () => {}) => async (command: string) => {
  onCall();
  assert.match(command, /^Musik: \d+ s spannung$/u);
  const seconds = Number(command.split(' ')[1]);
  return { summary: 'controlled PCM fixture', files: [{ fileName: 'fixture.wav', blob: fixtureBlob(seconds) }], completed: [] };
};
async function localScore(blob: Blob, seconds = 12): Promise<MontageLocalMedia> {
  const id = `local-fusion:director-score-v1:suspense:${seconds}`;
  return { id, origin: 'local-fusion', bytes: blob.size, type: 'audio', title: 'score fixture', url: await localArtifactDataUrl({ id, source: 'music', kind: 'audio', name: 'fixture.wav', blob, detail: '' }) };
}

test('all fifteen film-style policies compile actual montage variants without claiming the film technique', () => {
  const before = JSON.stringify({ project, draft });
  assert.equal(FILM_STYLES.length, 15);
  for (const style of FILM_STYLES) {
    const council = compileCreativeCouncil(project, draft, [], { style: style.id, styleWords: '', mood: 'auto' });
    assert.equal(council.style, style.id);
    assert.ok(CREATIVE_MOODS.includes(council.mood));
    assert.ok(council.variants.length >= 1 && council.variants.length <= 3);
    assert.equal(new Set(council.variants.map(v => JSON.stringify(v.draft.shots))).size, council.variants.length);
    for (const variant of council.variants) {
      const plan = compileProjectMontage(project, variant.draft);
      assert.equal(plan.durationSec, 12);
      assert.deepEqual(variant.draft.shots.map(s => s.caption), draft.shots.map(s => s.caption));
      assert.deepEqual(variant.draft.shots.map(s => s.assetId), ['a','b','c']);
      assert.equal(variant.changedDurations, 0);
      assert.equal(variant.shortCaptions, 1);
      assert.equal(plan.scenes.length, 3);
      assert.ok(plan.scenes.every(s => !s.videoUrl && !s.characterIds.length));
    }
  }
  assert.equal(JSON.stringify({ project, draft }), before);
});

test('explicit and automatic style recognition, ambiguity, exclusion and actual renderer cues', () => {
  const automatic = compileCreativeCouncil(project, draft, [], intent);
  assert.equal(automatic.style, 'anime');
  assert.equal(automatic.mood, 'action');
  assert.equal(automatic.recommended, 'dynamisch');
  const plan = compileProjectMontage(project, automatic.variants.find(v=>v.pace==='dynamisch')!.draft);
  assert.equal(plan.scenes[0].cameraMovement, 'Vertikaler Tilt');
  assert.ok(compileSceneCameraRhythm(plan.scenes[0]));
  assert.match(plan.scenes[1].videoPrompt, /Bildwechsel: wischen rechts/);
  assert.ok(compileVisualEffects(plan.scenes[0].videoPrompt, 0));
  assert.throws(() => compileCreativeCouncil(project, draft, [], { ...intent, styleWords: 'Anime und Dokumentarfilm' }), /Mehrere Filmstile/);
  const excluded = compileCreativeCouncil(project, draft, [], { ...intent, styleWords: 'kein Anime' });
  assert.equal(excluded.style, undefined);
  const doc = compileCreativeCouncil(project, draft, [], { ...intent, style: 'documentary', mood: 'suspense' });
  assert.equal(doc.variants.length, 1, 'identical observational cuts are not fake alternatives');
  assert.ok(doc.variants.every(v => v.draft.shots.every(s => s.camera === 'Statisch' && !s.look && !s.finish && !s.transition)));
  assert.throws(() => compileCreativeCouncil(project, draft, [], { ...intent, style: '__proto__' as never }), /Ungültiger/);
});

test('prediction distributes exact seconds toward readable captions, only with explicit retiming', () => {
  assert.equal(estimatedCaptionSeconds('   '), 0);
  assert.equal(estimatedCaptionSeconds('x'.repeat(46)), 4);
  const unchanged = compileCreativeCouncil(project, draft, [], intent);
  const adjusted = compileCreativeCouncil(project, draft, [], { ...intent, targetSec: 16 });
  for (const v of adjusted.variants) {
    assert.equal(v.draft.shots.reduce((a,b) => a+b.durationSec, 0), 16);
    assert.ok(v.draft.shots.every(s => s.durationSec >= 2 && s.durationSec <= 15));
    assert.ok(v.draft.shots[1].durationSec >= estimatedCaptionSeconds(draft.shots[1].caption));
    assert.equal(v.shortCaptions, 0);
    assert.ok(v.changedDurations > 0);
  }
  assert.equal(unchanged.variants[0].shortCaptions, 1);
  assert.throws(() => compileCreativeCouncil(project, draft, [], { ...intent, targetSec: 61 }), /Zieldauer/);
  assert.throws(() => compileCreativeCouncil(project, draft, [], { ...intent, targetSec: 5 }), /Zieldauer/);
  assert.throws(() => compileCreativeCouncil(project, draft, [], { ...intent, targetSec: 8.5 }), /Zieldauer/);
});

test('authored focus, manual cues, source and soundtrack identities are preserved', async () => {
  const withAudio = { ...project, assets: [...project.assets, { id: 'voice', type: 'audio' as const, title: 'voice', modelId: 'fixture', createdAt: 'now', url: (await localScore(fixtureBlob(12))).url }] };
  const focus = { curve: 'sanft' as const, keys: [[0, 0, 50, 100],[100,100,50,125]] };
  const edited: MontageDraft = { ...draft, soundtrackId: 'voice', shots: [
    { ...draft.shots[0], focusKeys: focus, look: '', finish: 'lichtsaum' },
    { ...draft.shots[1], camera: 'Schwenk Links', rhythm: 'anlauf', effect: 'regen', transition: '' }, draft.shots[2],
  ] };
  const council = compileCreativeCouncil(withAudio, edited, [], { ...intent, targetSec: 16 });
  for (const v of council.variants) {
    assert.deepEqual(v.draft.shots[0], edited.shots[0]);
    assert.equal(v.draft.shots[1].camera, 'Schwenk Links');
    assert.equal(v.draft.shots[1].rhythm, 'anlauf');
    assert.equal(v.draft.shots[1].transition, '');
    assert.equal(v.draft.shots[1].effect, 'regen');
    assert.equal(v.draft.soundtrackId, 'voice');
  }
  assert.throws(() => compileCreativeCouncil(withAudio, edited, [], { ...intent, targetSec: 6 }), /Zieldauer/);
  assert.equal(montageSourcesCurrent({ ...withAudio, version: 2 }, council.source), false);
});

test('real existing PCM encoder and controlled synthesis boundary: produce, bind, validate and reuse local score', async () => {
  let calls = 0, decodes = 0;
  const stages: string[] = [];
  const tools = { decodeImage: async () => { decodes++; return decode(); }, executeMusic: musicFixture(() => calls++) };
  const before = JSON.stringify({ project, draft });
  const generated = await prepareCreativeMontage(project, draft, [], { ...options(), onProgress: label => stages.push(label) }, tools);
  assert.equal(calls, 1);
  assert.equal(decodes, 1, 'identical image bytes decode once per preparation');
  assert.equal(generated.score, 'generated');
  assert.equal(generated.media.length, 1);
  assert.equal(generated.prepared.audioDurationSec, 12);
  assert.equal(generated.prepared.plan.soundtrackType, 'audio');
  assert.equal(generated.draft.soundtrackId, generated.media[0].id);
  assert.match(stages.at(-1)!, /Tonspur und Schnitt/);
  const reuse = await prepareCreativeMontage(project, draft, generated.media, options(), tools);
  assert.equal(calls, 1);
  assert.equal(reuse.score, 'reused');
  assert.equal(reuse.media, generated.media);
  const selected = await prepareCreativeMontage(project, generated.draft, generated.media, options(), tools);
  assert.equal(selected.score, 'selected');
  assert.equal(calls, 1);
  const silent = await prepareCreativeMontage(project, draft, [], { ...options(), addScore: false }, tools);
  assert.equal(silent.score, 'none');
  assert.equal(calls, 1);
  assert.equal(JSON.stringify({ project, draft }), before);
});

test('no synthesis on malformed images, stale source, cancellation, selected short voice or exhausted local shelf', async () => {
  let calls = 0;
  const executeMusic = musicFixture(() => calls++);
  await assert.rejects(prepareCreativeMontage(project, draft, [], options(), { executeMusic, decodeImage: async () => { throw Error('bad image'); } }), /bad image/);
  let current = true;
  await assert.rejects(prepareCreativeMontage(project, draft, [], { ...options(), isCurrent: () => current }, { executeMusic, decodeImage: async () => { current = false; return decode(); } }), /geändert/);
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(prepareCreativeMontage(project, draft, [], { ...options(), signal: cancelled.signal }, { executeMusic, decodeImage: decode }), { name: 'AbortError' });
  const short = await localScore(fixtureBlob(4), 4);
  await assert.rejects(prepareCreativeMontage(project, { ...draft, soundtrackId: short.id }, [short], options(), { executeMusic, decodeImage: decode }), /kürzer/);
  const full = Array.from({ length: 8 }, (_, i) => ({ ...short, id: `local-fusion:other-${i}` }));
  await assert.rejects(prepareCreativeMontage(project, draft, full, options(), { executeMusic, decodeImage: decode }), /Medienplatz/);
  assert.equal(calls, 0);
});

test('late invalid and clipped/over-peak cached music never publishes a new montage', async () => {
  const abort = new AbortController();
  const generated: MontageLocalMedia[] = [];
  await assert.rejects(prepareCreativeMontage(project, draft, generated, { ...options(), signal: abort.signal }, {
    decodeImage: decode, executeMusic: musicFixture(() => abort.abort()),
  }), { name: 'AbortError' });
  assert.deepEqual(generated, []);
  const loud = await localScore(fixtureBlob(12, .95));
  await assert.rejects(prepareCreativeMontage(project, draft, [loud], options(), { decodeImage: decode, executeMusic: async () => assert.fail('cached invalid score must not regenerate') }), /Pegelgrenze/);
  const wrong = await localScore(fixtureBlob(4));
  await assert.rejects(prepareCreativeMontage(project, draft, [wrong], options(), { decodeImage: decode, executeMusic: async () => assert.fail('wrong duration must not regenerate') }), /Zeitvertrag/);
  await assert.rejects(prepareCreativeMontage(project, draft, [], options(), {
    decodeImage: decode, executeMusic: async () => ({ summary:'invalid',files:[{fileName:'x.wav',blob:fixtureBlob(4)}],completed:[] }),
  }), /WAV-Vertrag/);
});

test('all five moods produce editable supported body tracks, preserve foot offsets and refuse protected actions', () => {
  const scene: FilmScene = { id:'one',index:0,title:'Dialog',location:'Zimmer',timeOfDay:'Nacht',durationSec:4,cameraMovement:'Statisch',characterIds:['elias'],narrationText:'',dialogueText:'Hallo',subtitleText:'Hallo',soundCue:'',imagePrompt:'',videoPrompt:'Renderstil: Raum 3D. Elias spricht.',status:'Entwurf' };
  const owner = { ...project, directorMode:'storyboard', assets:[] } as unknown as StudioProject;
  const before = JSON.stringify(scene);
  const drafts = CREATIVE_MOODS.map(mood => suggestBodyKeyframes(scene,owner,mood));
  assert.equal(new Set(drafts.map(d=>JSON.stringify(d))).size, 5);
  for(const d of drafts) {
    assert.ok(validKeyframes(d.keys,BODY_RANGES));
    assert.ok(d.keys.every(row=>row.slice(9).every(v=>v===0)));
    const prompt = compileAuthoredBodyPrompt(scene,owner,d);
    assert.deepEqual(authoredBodySource(prompt)?.draft,d);
    assert.notEqual(prompt,scene.videoPrompt);
  }
  assert.equal(JSON.stringify(scene),before);
  assert.throws(()=>suggestBodyKeyframes({...scene,videoUrl:'https://example.invalid/clip.mp4'},owner,'action'),/nicht für/);
  assert.throws(()=>suggestBodyKeyframes({...scene,videoPrompt:'Renderstil: Raum 3D. Elias öffnet die Tür.'},owner,'action'),/nicht für/);
  assert.throws(()=>suggestBodyKeyframes(scene,owner,'__proto__' as never),/Unbekannte/);
});
