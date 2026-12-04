import assert from 'node:assert/strict';
import { clampScenesToMaxDuration, normalizeSceneDurationsForRender } from '../server/filmLimits.ts';
import { createVideoFramePlan } from '../lib/videoFramePlan.ts';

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
assert.equal(tooManyScenes.length, 100);
assert.equal(totalDuration(tooManyScenes), 1200);

const extreme = clampScenesToMaxDuration([
  { durationSec: Number.MAX_VALUE }, { durationSec: Number.MAX_VALUE / 2 },
]);
assert.deepEqual(extreme.map((scene) => scene.durationSec), [800, 400]);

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

const archivedTimeline = [{ durationSec: 3.6 }, { durationSec: 2.6 }];
const strictTimeline = normalizeSceneDurationsForRender(archivedTimeline, true);
assert.deepEqual(strictTimeline.map(scene => scene.durationSec), [3.6, 2.6]);
const strictFrames = createVideoFramePlan(strictTimeline.map(scene => scene.durationSec), 24);
assert.deepEqual(strictFrames.map(scene => scene.frameCount), [86, 62]);
assert.throws(() => normalizeSceneDurationsForRender([{ durationSec: Number.NaN }], true), /ungültige Szenendauern/);

console.log('Render normalization tests passed: invalid durations cannot corrupt frame timing.');

const source = [{id:'long',durationSec:1200},...Array.from({length:29},(_,i)=>({id:String(i),durationSec:2}))];
const result = clampScenesToMaxDuration(source);
assert.equal(totalDuration(result),1200);
assert.equal(totalDuration(normalizeSceneDurationsForRender(result)),1200,'renderer must not expand the clamped timeline');
assert.ok(result.every(s=>s.durationSec>=2));
assert.deepEqual(result.map(s=>s.id),source.map(s=>s.id));
console.log('Uneven timeline stays at 1200 seconds after render normalization');
for (let n=1;n<=30;n++) {
  for (const duration of [80,1199,1200,1201,5000]) {
    const scenes=Array.from({length:n},(_,i)=>({id:String(i),durationSec:i===0?duration:2}));
    const clamped=clampScenesToMaxDuration(scenes);
    assert.ok(totalDuration(clamped)<=1200);
    assert.equal(totalDuration(normalizeSceneDurationsForRender(clamped)),totalDuration(clamped));
    assert.deepEqual(clamped.map(s=>s.id),scenes.map(s=>s.id));
    assert.ok(clamped.every(s=>s.durationSec>=2));
  }
}
console.log('150 additional duration combinations passed');
