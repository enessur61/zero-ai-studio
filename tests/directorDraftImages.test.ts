import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareDirectorDraftImages, prepareDirectorTimeline } from '../server/filmDirectorProduction.ts';
import { generateDirectorDraftInBatches } from '../server/filmDirectorBatch.ts';
import { applyFilmStyle, detectFilmStyleIntent } from '../lib/filmStyleIntent.ts';
import { compileProductionGraph, resolveProductionVisuals } from '../lib/productionGraph.ts';
import { prepareFullSceneClips } from '../lib/fullSceneProduction.ts';

const shot = (i: number) => ({ id: `s${i}`, title: `Shot ${i}`, location: 'Flur', timeOfDay: 'Nacht', durationSec: 10,
  cameraMovement: 'Statisch', characterIds: ['elias'], imagePrompt: 'Cold corridor', videoPrompt: 'Elias walks forward',
  narrationText: 'Ein Schritt.', status: 'Entwurf', imageUrl: undefined as string | undefined });
const opts = (overrides = {}) => ({ fullClipMode: true, generateImages: true,
  imageReady: () => assert.fail('readiness must not be checked'), generate: async () => assert.fail('no image request'), ...overrides });

test('last invalid normalized movement stops the complete 120-shot image stage before readiness and preserves the draft', async () => {
  const scenes = Array.from({ length: 120 }, (_, i) => shot(i));
  const style = detectFilmStyleIntent('Anime');
  scenes[119].videoPrompt = 'x'.repeat(2000);
  const normalized = prepareDirectorTimeline(scenes, 1200, 10).map(scene => applyFilmStyle(scene, style));
  const original = JSON.stringify(normalized);
  const warnings = await prepareDirectorDraftImages(normalized, opts());
  assert.match(warnings[0], /Promptlimit/);
  assert.match(warnings[0], /Entwurf bleibt erhalten/);
  assert.equal(JSON.stringify(normalized), original);
});

test('strict invalid identities, timeline or missing motion cannot authorize images, including image-free draft', async () => {
  for (const scenes of [[shot(1), shot(1)], [{ ...shot(1), durationSec: 11 }], [], [{ ...shot(1), videoPrompt: '...' }]]) {
    for (const generateImages of [true, false]) {
      const before = JSON.stringify(scenes);
      const warnings = await prepareDirectorDraftImages(scenes, opts({ generateImages }));
      assert.match(warnings[0], /KI-Produktionsplan muss korrigiert werden/);
      assert.equal(JSON.stringify(scenes), before);
    }
  }
});

test('storyboards do not inherit strict motion restrictions; provider failure keeps old behavior', async () => {
  const scenes = [{ ...shot(1), videoPrompt: '' }, shot(2)];
  let calls = 0;
  const warnings = await prepareDirectorDraftImages(scenes, opts({ fullClipMode: false, imageReady: () => true,
    generate: async () => { calls++; throw Error('HTTP 429'); } }));
  assert.equal(calls, 1);
  assert.match(warnings[0], /Storyboard/);
  assert.ok(scenes.every(scene => !scene.imageUrl));
});

test('strict image failure never advertises a storyboard substitute and retains completed images', async () => {
  const scenes = [{ ...shot(1), imageUrl: 'existing' }, shot(2), shot(3), shot(4)];
  scenes[3].imagePrompt = '';
  let calls = 0;
  const warnings = await prepareDirectorDraftImages(scenes, opts({ imageReady: () => true,
    generate: async () => { if (++calls === 2) throw Error('HTTP 429'); return { imageDataUrl: 'new-image' }; } }));
  assert.equal(calls, 2);
  assert.deepEqual(scenes.map(s => s.imageUrl), ['existing','new-image',undefined,undefined]);
  assert.match(warnings[0], /KI-Clips bleiben erforderlich/);
  assert.doesNotMatch(warnings.join(' '), /Storyboard/);
  const invalidImage = [{ ...shot(1), imagePrompt: '' }];
  assert.match((await prepareDirectorDraftImages(invalidImage, opts({ imageReady: () => true })))[0], /KI-Clip bleibt erforderlich/);
});

test('free readiness stays caller-owned and is skipped for complete or disabled image stages', async () => {
  const complete = [{ ...shot(1), imageUrl: 'existing' }];
  assert.deepEqual(await prepareDirectorDraftImages(complete, opts()), []);
  assert.deepEqual(await prepareDirectorDraftImages([shot(1)], opts({ generateImages: false })), []);
  const mixed = [...complete, shot(2)];
  let checks = 0;
  const warnings = await prepareDirectorDraftImages(mixed, opts({ imageReady: () => { checks++; return false; } }));
  assert.equal(checks, 1);
  assert.match(warnings[0], /Workers-Free-Plan/);
  assert.equal(mixed[0].status, 'Entwurf');
  assert.equal(mixed[1].status, 'Bildgenerierung nicht verfügbar');
});

test('actual planning, normalized image stage, strict clip executor and cut graph share one authored 80-second timeline', async () => {
  let textCalls = 0, imageCalls = 0, clipCalls = 0;
  const draft = await generateDirectorDraftInBatches(8, 80, 10, async batch => {
    textCalls++;
    return { title: 'Film', logline: 'Konflikt', concept: 'Filmstil', story: 'Ein Anfang und Ende', screenplay: '',
      scenes: Array.from({ length: batch.count }, (_, i) => shot(batch.start + i)) };
  });
  const scenes = prepareDirectorTimeline(draft.scenes, 80, 10).map(scene => applyFilmStyle(scene, detectFilmStyleIntent('Anime')));
  const warnings = await prepareDirectorDraftImages(scenes, opts({ imageReady: () => true,
    generate: async () => ({ imageDataUrl: `fixture-${++imageCalls}` }) }));
  assert.deepEqual(warnings, []);
  const archive = new Map<string,string>();
  const clips = await prepareFullSceneClips(scenes, {
    findArchived: async scene => archive.get(scene.id),
    generate: async scene => { clipCalls++; assert.ok(scene.imageUrl); return new Blob(['fixture'], {type:'video/mp4'}); },
    measure: async () => 10,
    archive: async scene => { const url = `/api/projects/p/videos/${scene.id}`; archive.set(scene.id, url); return url; },
  });
  const visual = resolveProductionVisuals(compileProductionGraph(scenes,'full-clips'), 'p', clips);
  assert.equal(textCalls, 2);
  assert.equal(imageCalls, 8);
  assert.equal(clipCalls, 8);
  assert.equal(visual.localCount, 0);
  assert.equal(visual.clips.size, 8);
  assert.equal(scenes.reduce((sum,s)=>sum+s.durationSec,0),80);
});
