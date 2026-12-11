import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareDirectorTimeline, generateDirectorSceneImages } from '../server/filmDirectorProduction.ts';

const pilot = ['02:13 Uhr', 'Der Absender', 'Die Erinnerung', 'Im Flur', 'Die Tür', 'Niemand', 'Der zweite Impuls', '02:14 Uhr'].map(title => ({ title, durationSec: 10 }));
test('all eight authored 80-second shots survive API timeline preparation', () => {
  const timeline = prepareDirectorTimeline(pilot, 80);
  assert.deepEqual(timeline, pilot);
  assert.equal(timeline.length, 8);
  assert.equal(timeline.at(-1)?.title, '02:14 Uhr');
  assert.notEqual(timeline[0], pilot[0]);
});
test('preserve valid unequal model durations', () => {
  const scenes = [5, 15, 25, 35].map(durationSec => ({ durationSec }));
  assert.deepEqual(prepareDirectorTimeline(scenes, 80), scenes);
});
test('repair incorrect model durations while retaining all scene content', () => {
  const scenes = pilot.map((scene, i) => ({ ...scene, durationSec: i === 0 ? NaN : 1 }));
  const timeline = prepareDirectorTimeline(scenes, 83);
  assert.deepEqual(timeline.map(s => s.title), pilot.map(s => s.title));
  assert.deepEqual(timeline.map(s => s.durationSec), [11,11,11,10,10,10,10,10]);
  assert.equal(scenes[1].durationSec, 1);
});
test('timeline respects duration and scene boundaries', () => {
  for (const target of [20,39,40,75,80,90,120,600,1200]) {
    const count = target < 40 ? 4 : target <= 120 ? 8 : 30;
    const scenes = Array.from({ length: count }, () => ({ durationSec: 1 }));
    const result = prepareDirectorTimeline(scenes, target);
    assert.equal(result.reduce((sum, s) => sum + s.durationSec, 0), target);
    assert.ok(result.every(s => s.durationSec >= 5));
  }
  assert.throws(() => prepareDirectorTimeline(pilot, 20));
  assert.throws(() => prepareDirectorTimeline(pilot, 1201));
  assert.throws(() => prepareDirectorTimeline([], 80));
  assert.throws(() => prepareDirectorTimeline(Array(59).fill({durationSec: 10}), 600, 10));
});
const scene = (imagePrompt: string, imageUrl?: string) => ({ imagePrompt, imageUrl, status: 'Entwurf' });
test('all available images are used without duplicate calls', async () => {
  const scenes = [scene('a', 'existing'), scene('b'), scene('c')];
  const calls: string[] = [];
  const warnings = await generateDirectorSceneImages(scenes, async prompt => { calls.push(prompt); return { imageDataUrl: `image-${prompt}` }; });
  assert.deepEqual(calls, ['b', 'c']);
  assert.deepEqual(scenes.map(s => s.imageUrl), ['existing','image-b','image-c']);
  assert.deepEqual(warnings, []);
});
test('429 or provider outage stops further requests but preserves completed shots', async () => {
  for (const message of ['HTTP 429', 'HTTP 503', 'Timeout']) {
    const scenes = [scene('a'), scene('b'), scene('c'), scene('d', 'existing')];
    const calls: string[] = [];
    const warnings = await generateDirectorSceneImages(scenes, async prompt => {
      calls.push(prompt);
      if (prompt === 'b') throw Error(message);
      return { imageDataUrl: 'image-a' };
    });
    assert.deepEqual(calls, ['a','b']);
    assert.deepEqual(scenes.map(s => s.imageUrl), ['image-a',undefined,undefined,'existing']);
    assert.equal(scenes[2].status, 'Bildgenerierung nicht verfügbar');
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes(message));
  }
});
test('invalid prompt skips only that shot and allows the next image', async () => {
  const scenes = [scene(' '), scene('x'.repeat(2049)), scene(' valid ')];
  const calls: string[] = [];
  const warnings = await generateDirectorSceneImages(scenes, async prompt => { calls.push(prompt); return { imageDataUrl: 'image' }; });
  assert.deepEqual(calls, ['valid']);
  assert.equal(warnings.length, 2);
  assert.equal(scenes[2].imageUrl, 'image');
});

// A reverse shot must not automatically contain the protagonist.
test('shot cast preserves explicit on-screen character, off-screen narrator and cutaways', async () => {
  const { resolveDirectorShotCast } = await import('../server/filmDirectorProduction.ts');
  const allowed = new Set(['narrator', 'elias', 'mara']);
  assert.deepEqual(resolveDirectorShotCast(['mara'], 'elias', ['mara'], allowed), ['mara']);
  assert.deepEqual(resolveDirectorShotCast([], 'elias', ['narrator'], allowed), []);
  assert.deepEqual(resolveDirectorShotCast(undefined, 'elias', ['narrator', 'mara'], allowed), ['elias', 'mara']);
  assert.deepEqual(resolveDirectorShotCast(['unknown'], 'elias', ['mara'], allowed), ['elias', 'mara']);
  assert.deepEqual(resolveDirectorShotCast(['narrator'], 'elias', ['mara'], allowed), ['elias', 'mara']);
});

const shot = (overrides: Partial<{ imagePrompt: string; imageUrl: string; status: string; title: string; location: string; timeOfDay: string; cameraMovement: string; characterIds: string[]; videoPrompt: string }> = {}) => ({
  imagePrompt: 'Flur im kalten blauen Licht', status: 'Entwurf', title: 'Flur', location: 'Haus', timeOfDay: 'Nacht',
  cameraMovement: 'Statisch', characterIds: ['elias'], videoPrompt: 'Elias steht still', imageUrl: undefined as string | undefined, ...overrides,
});

test('120 identical fully specified shots need one image submission in the existing adapter', async () => {
  const scenes = Array.from({ length: 120 }, () => shot());
  let calls = 0;
  const warnings = await generateDirectorSceneImages(scenes, async () => ({ imageDataUrl: `fixture-${++calls}` }));
  assert.equal(calls, 1);
  assert.ok(scenes.every(scene => scene.imageUrl === 'fixture-1' && scene.status === 'Bild bereit'));
  assert.deepEqual(warnings, []);
});

test('all distinct scene directions are independent, including different characters, camera or movement', async () => {
  const scenes = [shot(), shot({ title: 'Rückblick' }), shot({ location: 'Straße' }), shot({ timeOfDay: 'Tag' }),
    shot({ cameraMovement: 'Zoom' }), shot({ characterIds: ['mara'] }), shot({ characterIds: [] }),
    shot({ videoPrompt: 'Elias rennt' }), shot({ imagePrompt: 'Eine andere Einstellung' })];
  let calls = 0;
  await generateDirectorSceneImages(scenes, async () => ({ imageDataUrl: `fixture-${++calls}` }));
  assert.equal(calls, scenes.length);
  assert.equal(new Set(scenes.map(scene => scene.imageUrl)).size, scenes.length);
});

test('provider failure blocks all new requests but later completed matching work is reused', async () => {
  const scenes = [shot(), shot({ imagePrompt: 'fail' }), shot({ imagePrompt: 'new' }), shot(), shot({ imageUrl: 'existing' })];
  const calls: string[] = [];
  const warnings = await generateDirectorSceneImages(scenes, async prompt => {
    calls.push(prompt);
    if (prompt === 'fail') throw Error('HTTP 429');
    return { imageDataUrl: 'fixture' };
  });
  assert.deepEqual(calls, [scenes[0].imagePrompt, 'fail']);
  assert.deepEqual(scenes.map(s => s.imageUrl), ['fixture', undefined, undefined, 'fixture', 'existing']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /HTTP 429/);
});

test('no reuse across runs or from unverified preattached images', async () => {
  const first = [shot({ imageUrl: 'unverified-existing' }), shot(), shot()];
  const second = [shot(), shot()];
  let calls = 0;
  const gen = async () => ({ imageDataUrl: `fixture-${++calls}` });
  await generateDirectorSceneImages(first, gen);
  await generateDirectorSceneImages(second, gen);
  assert.deepEqual(first.map(s => s.imageUrl), ['unverified-existing', 'fixture-1', 'fixture-1']);
  assert.deepEqual(second.map(s => s.imageUrl), ['fixture-2', 'fixture-2']);
  assert.equal(calls, 2);
});

test('incomplete metadata keeps legacy shots independent; empty responses never enter reuse', async () => {
  const legacy = Array.from({ length: 2 }, () => ({ imagePrompt: 'Flur', imageUrl: undefined as string | undefined, status: 'Entwurf' }));
  let calls = 0;
  await generateDirectorSceneImages(legacy, async () => ({ imageDataUrl: `fixture-${++calls}` }));
  assert.equal(calls, 2);
  const scenes = [shot(), shot()];
  const warnings = await generateDirectorSceneImages(scenes, async () => { calls++; return { imageDataUrl: '' }; });
  assert.equal(calls, 3);
  assert.ok(scenes.every(s => !s.imageUrl && s.status === 'Bildgenerierung nicht verfügbar'));
  assert.match(warnings[0], /kein Bild/);
});

test('scene director repairs only invalid durations when valid authored shots fit the budget', () => {
  const scenes = [8, NaN, 6, 11, 9].map((durationSec, index) => ({ durationSec, title: `Shot ${index}` }));
  const result = prepareDirectorTimeline(scenes, 40, 10);
  assert.deepEqual(result.map(s => s.durationSec), [8, 9, 6, 8, 9]);
  assert.deepEqual(result.map(s => s.title), scenes.map(s => s.title));
  assert.ok(Number.isNaN(scenes[1].durationSec));
  assert.equal(scenes[3].durationSec, 11);
});
test('scene director falls back to a complete balanced timeline only when partial repair cannot fit', () => {
  for (const [durations, target] of [[[10, 10, 10, NaN], 32], [[5, 5, 5, NaN], 38], [[10, 9, 8, 7], 40]] as const) {
    const result = prepareDirectorTimeline(durations.map(durationSec => ({ durationSec })), target, 10);
    assert.equal(result.reduce((sum, scene) => sum + scene.durationSec, 0), target);
    assert.ok(result.every(scene => scene.durationSec >= 5 && scene.durationSec <= 10));
    assert.ok(Math.max(...result.map(s => s.durationSec)) - Math.min(...result.map(s => s.durationSec)) <= 1);
  }
});
