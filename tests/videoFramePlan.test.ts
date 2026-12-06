import assert from 'node:assert/strict';
import { createVideoFramePlan, createVideoRecordingBitrates } from '../lib/videoFramePlan.ts';

const fractional = createVideoFramePlan([0.1, 0.1, 0.1], 24);
assert.deepEqual(fractional.map((entry) => entry.frameCount), [2, 2, 3]);
assert.equal(fractional.reduce((sum, entry) => sum + entry.frameCount, 0), 7);
assert.ok(Math.abs(fractional.reduce((sum, entry) => sum + entry.durationSec, 0) - 7 / 24) < 1e-12);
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

const maxBytes = 220 * 1024 * 1024;
for (const mobile of [false, true]) {
  for (const withAudio of [false, true]) {
    for (let seconds = 1; seconds <= 1200; seconds++) {
      const rates = createVideoRecordingBitrates(seconds, mobile, withAudio, maxBytes);
      assert.ok(rates.videoBitsPerSecond > 0);
      assert.equal(rates.audioBitsPerSecond !== undefined, withAudio);
      const estimatedBytes = (rates.videoBitsPerSecond + (rates.audioBitsPerSecond ?? 0)) * seconds / 8;
      assert.ok(estimatedBytes <= maxBytes * 0.8, `target exceeds budget at ${seconds}s`);
    }
  }
}
assert.deepEqual(createVideoRecordingBitrates(80, true, true, maxBytes), {
  videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 128_000,
});
assert.ok(createVideoRecordingBitrates(599.5, true, true, maxBytes).videoBitsPerSecond < 4_000_000);
assert.ok(createVideoRecordingBitrates(1200, false, true, maxBytes).videoBitsPerSecond < 2_000_000);
assert.throws(() => createVideoRecordingBitrates(0, true, true, maxBytes), /Ungültiges/);
assert.throws(() => createVideoRecordingBitrates(NaN, true, true, maxBytes), /Ungültiges/);
assert.throws(() => createVideoRecordingBitrates(1200, true, true, 1), /Speicherbudget reicht nicht/);
console.log('videoRecordingBitrates: 4800 duration/profile combinations plus boundary and invalid-input cases passed');

// Invalid numeric ranges must fail before returning an unusable frame plan.
assert.throws(() => createVideoFramePlan([Number.MAX_VALUE, 0], 24), /Frameanzahl/);
assert.throws(() => createVideoFramePlan([Number.MAX_SAFE_INTEGER], 24), /Frameanzahl/);
assert.throws(() => createVideoFramePlan([1, 1], Number.MAX_SAFE_INTEGER), /Frameanzahl/);
assert.equal(createVideoFramePlan([1], Number.MAX_SAFE_INTEGER)[0].frameCount, Number.MAX_SAFE_INTEGER);
console.log('videoFramePlan: non-finite and unsafe cumulative frame counts rejected');
