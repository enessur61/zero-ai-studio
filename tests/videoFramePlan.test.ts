import assert from 'node:assert/strict';
import { createVideoFramePlan } from '../lib/videoFramePlan.ts';

const fractional = createVideoFramePlan([0.1, 0.1, 0.1], 24);
assert.deepEqual(fractional.map((entry) => entry.frameCount), [2, 2, 3]);
assert.equal(fractional.reduce((sum, entry) => sum + entry.frameCount, 0), 7);
assert.equal(fractional.reduce((sum, entry) => sum + entry.durationSec, 0), 7 / 24);
assert.deepEqual(fractional.map((entry) => entry.startSec), [0, 2 / 24, 4 / 24]);

const mixed = createVideoFramePlan([1.01, 2.03, 0.07, 3.11], 24);
const totalSeconds = 1.01 + 2.03 + 0.07 + 3.11;
assert.equal(
  mixed.reduce((sum, entry) => sum + entry.frameCount, 0),
  Math.floor(totalSeconds * 24 + 1e-9),
  'cumulative boundaries must preserve the exact global CFR frame budget'
);

const twentyMinutes = createVideoFramePlan([300, 300, 300, 300], 24);
assert.equal(twentyMinutes.reduce((sum, entry) => sum + entry.frameCount, 0), 28_800);
assert.equal(twentyMinutes.reduce((sum, entry) => sum + entry.durationSec, 0), 1_200);

assert.throws(() => createVideoFramePlan([1], 0), /Bildrate/);
assert.throws(() => createVideoFramePlan([Number.NaN], 24), /Szenendauern/);
assert.throws(() => createVideoFramePlan([-1], 24), /Szenendauern/);

console.log('videoFramePlan: cumulative fractional boundaries, audio alignment budget and 20-minute CFR limit passed');
