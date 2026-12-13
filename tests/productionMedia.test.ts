import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignMatchingProjectMedia, suggestProjectMusic, summarizeProductionMedia, prepareEditorProduction } from '../lib/productionMedia.ts';

const scene = (id: string, durationSec = 10) => ({ id, durationSec, imagePrompt: 'Bild ' + id, narrationText: 'Stimme ' + id, subtitleText: 'Untertitel ' + id, status: 'Entwurf' });
const asset = (type: string, sourceText: string, url: string) => ({ type, sourceText, url });
const image = asset('image', 'Bild a', 'data:image/png;base64,YQ==');
const voice = asset('audio', 'Stimme a', 'data:audio/wav;base64,YQ==');
const signal = () => new AbortController().signal;

test('exact full prompts and voice text assign both types in one pass', () => {
  const input = [scene('a'), scene('b')];
  const result = assignMatchingProjectMedia(input, [{ ...image, sourceText: ' Bild  a ' }, voice]);
  assert.equal(result.imagesAssigned, 1);
  assert.equal(result.voicesAssigned, 1);
  assert.deepEqual(result.scenes[0], { ...input[0], imageUrl: image.url, audioDataUrl: voice.url, status: 'Szenenbereit' });
  assert.equal(result.scenes[1], input[1]);
  assert.equal(Object.hasOwn(input[0], 'imageUrl'), false);
});
test('short titles, partial prompts, wrong types and ambiguous images are not guessed', () => {
  const input = [scene('a'), scene('b')];
  const result = assignMatchingProjectMedia(input, [image, { ...image, url: 'second-image' }, asset('image', 'Bild', 'prefix'), asset('audio', 'Bild b', 'voice'), { type: 'image', url: 'old-image', title: 'Bild b' } as typeof image]);
  assert.equal(result.imagesAssigned, 0);
  assert.deepEqual(result.scenes, input);
});
test('existing media remain intact; duplicate asset entries are harmless; blob assets ignored', () => {
  const input = [{ ...scene('a'), imageUrl: 'existing', audioDataUrl: 'voice-existing' }, scene('b'), scene('c')];
  const result = assignMatchingProjectMedia(input, [image, voice, asset('image', 'Bild b', 'b'), asset('image', 'Bild b', 'b'), asset('image', 'Bild c', 'blob:ephemeral')]);
  assert.equal(result.imagesAssigned, 1);
  assert.equal(result.voicesAssigned, 0);
  assert.equal(result.scenes[0], input[0]);
  assert.equal(Object.hasOwn(result.scenes[2], 'imageUrl'), false);
});
test('unique music is proposed only in the absence of an explicit choice', () => {
  const music = asset('music', '', 'music-a');
  assert.equal(suggestProjectMusic([music], '', false), 'music-a');
  assert.equal(suggestProjectMusic([music], '', true), undefined);
  assert.equal(suggestProjectMusic([music], 'handoff', false), undefined);
  assert.equal(suggestProjectMusic([music, { ...music, url: 'music-b' }], '', false), undefined);
  assert.equal(suggestProjectMusic([voice, { ...music, url: 'blob:temp' }], '', false), undefined);
});
test('overview distinguishes storyboard fallback and media references', () => {
  const input = [{ ...scene('a'), imageUrl: 'image', audioDataUrl: 'voice' }, { ...scene('b'), videoUrl: 'blob:clip' }, { ...scene('c'), narrationText: '', subtitleText: '' }];
  assert.deepEqual(summarizeProductionMedia(input), { scenes: 3, images: 1, clips: 1, storyboard: 1, voices: 1, subtitles: 2, durationSec: 30 });
});
test('one operation assigns media before measuring voice and preserves scene order', async () => {
  const input = [scene('a'), scene('b')];
  const calls: string[] = [];
  const result = await prepareEditorProduction(input, [image, voice], async url => { calls.push(url); return 14; }, () => true, signal());
  assert.deepEqual(calls, [voice.url]);
  assert.deepEqual(result.scenes.map(s => s.durationSec), [14, 6]);
  assert.deepEqual(result.scenes.map(s => s.id), ['a', 'b']);
  assert.equal(result.summary.durationSec, 20);
  assert.equal(result.summary.images, 1);
  assert.equal(result.summary.voices, 1);
});
test('silent production assigns assets without changing the timeline or decoding', async () => {
  const result = await prepareEditorProduction([scene('a')], [image, voice], undefined, () => true, signal());
  assert.equal(result.summary.durationSec, 10);
  assert.equal(result.voicesAssigned, 1);
});
test('late measurement cannot publish to changed project or input', async () => {
  let current = true;
  let resolve!: (value: number) => void;
  const deferred = new Promise<number>(done => { resolve = done; });
  const result = prepareEditorProduction([scene('a')], [voice], () => deferred, () => current, signal());
  current = false;
  resolve(14);
  await assert.rejects(result, { name: 'AbortError' });
});
test('decoder failure retains assigned assets and reports warning', async () => {
  const result = await prepareEditorProduction([scene('a')], [voice], async () => { throw Error('decode failed'); }, () => true, signal());
  assert.equal(result.voicesAssigned, 1);
  assert.equal(result.summary.durationSec, 10);
  assert.ok(result.warnings.some(w => w.includes('nicht ermittelbar')));
});
test('20 minute limit applies to preparation and measured voice lengths', async () => {
  const result = await prepareEditorProduction([scene('a', 600), scene('b', 600)], [voice], async () => 1300, () => true, signal());
  assert.equal(result.summary.durationSec, 1200);
  assert.equal(result.scenes.length, 2);
  await assert.rejects(prepareEditorProduction([scene('a', 1201)], [], undefined, () => true, signal()), RangeError);
});

test('contradictory prompts on the same archived image URL are not inferred as matching pictures', () => {
  const input = [scene('a'), scene('b')];
  const aliases = [image, { ...image, sourceText: 'Bild b' }];
  assert.equal(assignMatchingProjectMedia(input, aliases).imagesAssigned, 0);
  const replacement = { ...image, url: 'confirmed-image' };
  const resolved = assignMatchingProjectMedia(input, [...aliases, replacement]);
  assert.equal(resolved.imagesAssigned, 1);
  assert.equal((resolved.scenes[0] as { imageUrl?: string }).imageUrl, replacement.url);
  assert.equal((resolved.scenes[1] as { imageUrl?: string }).imageUrl, undefined);
});

test('existing explicit image links survive conflicting archive aliases; normalized duplicates remain usable', () => {
  const explicit = { ...scene('a'), imageUrl: image.url };
  assert.equal(assignMatchingProjectMedia([explicit], [image, { ...image, sourceText: 'Bild b' }]).scenes[0], explicit);
  assert.equal(assignMatchingProjectMedia([scene('a')], [image, { ...image, sourceText: ' Bild  a ' }]).imagesAssigned, 1);
});

test('invalid editor scene identities fail before archive assignment or audio measurement', async () => {
  let calls = 0;
  const measure = async () => { calls++; return 3; };
  for (const input of [[scene('a'), scene('a')], [scene('')], [scene(' ')], [scene('a'), , scene('b')]]) {
    await assert.rejects(prepareEditorProduction(input as ReturnType<typeof scene>[], [voice], measure, () => true, signal()), RangeError);
  }
  assert.equal(calls, 0);
});

test('cross-media aliases cannot automatically fill image or music slots', () => {
  const conflicting = [image, { ...image, type: 'audio' }];
  assert.equal(assignMatchingProjectMedia([scene('a')], conflicting).imagesAssigned, 0);
  assert.equal(suggestProjectMusic([{ type: 'music', url: 'shared' }, { type: 'audio', url: 'shared' }], '', false), undefined);
  assert.equal(suggestProjectMusic([{ type: 'music', url: 'shared' }, { type: 'image', url: 'shared' }, { type: 'music', url: 'clean' }], '', false), 'clean');
});


test('quality preparation preserves archived cut boundaries and never reassigns protected scene media', async () => {
  const input = [scene('a'), {...scene('b'), videoUrl:'clip'}];
  const result = await prepareEditorProduction(input,[image,voice,asset('audio','Stimme b','voice-b')],async()=>14,()=>true,signal());
  assert.deepEqual(result.scenes.map(s=>s.durationSec),[10,10]);
  assert.equal(result.scenes[1],input[1]);
  assert.equal(result.voicesAssigned,1);
  assert.ok(result.warnings.some(w=>w.includes('Framegrenzen')));
  assert.ok(result.warnings.some(w=>w.includes('ausdrückliche Schnitt- oder Sprachkorrektur')));
});

test('hidden archive and pending scene IDs protect media and fractional cut timing',async()=>{
  const input=[{...scene('a',0.5),audioDataUrl:voice.url},scene('b',1.25)];
  const result=await prepareEditorProduction(input,[image,voice,asset('image','Bild b','image-b')],async()=>0.55,()=>true,signal(),new Set(['a','b']));
  assert.deepEqual(result.scenes,input);
  assert.equal(result.imagesAssigned,0);assert.equal(result.voicesAssigned,0);
  assert.ok(result.warnings.some(w=>w.includes('beschleunigte Wiedergabe')));
});


test('protected voice provenance still blocks contradictory archive assignment to another scene',async()=>{
  const input=[scene('a'),{...scene('b'),videoUrl:'clip',audioDataUrl:voice.url,voiceover:{modelId:'gemini',sourceText:'Stimme b'}}];
  const result=await prepareEditorProduction(input,[{...voice,modelId:'gemini'}],undefined,()=>true,signal());
  assert.equal(result.voicesAssigned,0);assert.deepEqual(result.scenes,input);
});
