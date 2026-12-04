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
