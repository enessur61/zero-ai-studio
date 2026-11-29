import assert from 'node:assert/strict';
import { clampScenesToMaxDuration, normalizeSceneDurationsForRender } from '../server/filmLimits.ts';

function totalDuration(scenes: Array<{ durationSec: number }>): number {
  return scenes.reduce((sum, scene) => sum + scene.durationSec, 0);
}

const ordinary = clampScenesToMaxDuration([
  { id: 'a', durationSec: 8 },
  { id: 'b', durationSec: 12 },
  { id: 'c', durationSec: 10 },
]);
assert.deepEqual(ordinary.map((scene) => scene.durationSec), [8, 12, 10]);
assert.equal(totalDuration(ordinary), 30);

const oneLongScene = clampScenesToMaxDuration([{ id: 'long', durationSec: 95 }]);
assert.equal(totalDuration(oneLongScene), 95);

const sixteenScenes = clampScenesToMaxDuration(
  Array.from({ length: 16 }, (_, index) => ({ id: String(index), durationSec: 4 }))
);
assert.equal(sixteenScenes.length, 16);
assert.equal(totalDuration(sixteenScenes), 64);
assert.ok(sixteenScenes.every((scene) => scene.durationSec >= 2));

const tooManyScenes = clampScenesToMaxDuration(
  Array.from({ length: 100 }, (_, index) => ({ id: String(index), durationSec: 50 }))
);
assert.equal(tooManyScenes.length, 30);
assert.equal(totalDuration(tooManyScenes), 1200);

const invalidDurations = clampScenesToMaxDuration([
  { id: 'nan', durationSec: Number.NaN },
  { id: 'negative', durationSec: -10 },
]);
assert.deepEqual(invalidDurations.map((scene) => scene.durationSec), [2, 2]);
assert.ok(totalDuration(invalidDurations) <= 1200);

console.log('Film timeline tests passed: all generated timelines are <= 1200 seconds.');

const renderSafe = normalizeSceneDurationsForRender([
  { id: 'nan', durationSec: Number.NaN },
  { id: 'negative', durationSec: -5 },
  { id: 'fraction', durationSec: 3.6 },
  { id: 'normal', durationSec: 8 },
]);
assert.deepEqual(renderSafe.map((scene) => scene.durationSec), [2, 2, 4, 8]);
assert.equal(totalDuration(renderSafe), 16);

console.log('Render normalization tests passed: invalid durations cannot corrupt frame timing.');
