import assert from 'node:assert/strict';
import { test } from 'node:test';
import { remainingFrameDelayMs, selectRealtimeFrame } from '../lib/sceneMediaPreload.ts';

test('normal frame clock never skips a frame before its next deadline', () => {
  for (let frame = 0; frame < 1920; frame++) {
    const now = 1000 + frame * 1000 / 24 + 2;
    assert.equal(selectRealtimeFrame(1000, frame, 1919, 24, now), frame);
  }
});
test('a 175ms stall selects the current visual slot rather than replaying expired frames', () => {
  const selected = selectRealtimeFrame(1000, 3, 239, 24, 1175 + 125);
  assert.equal(selected, 7);
  assert.ok(remainingFrameDelayMs(1000, selected + 1, 24, 1300) > 0);
});
test('skip is bounded to the current scene, including the final frame', () => {
  assert.equal(selectRealtimeFrame(1000, 8, 11, 24, 2000), 11);
  assert.equal(selectRealtimeFrame(1000, 11, 11, 24, 2000), 11);
  assert.equal(selectRealtimeFrame(1000, 12, 23, 24, 2000), 23);
  assert.equal(selectRealtimeFrame(1000, 7, 23, 24, 1000), 7);
  assert.equal(selectRealtimeFrame(1000, 7, 23, 24, NaN), 7);
});
test('80-second and 20-minute plans retain logical duration with sporadic stalls', () => {
  for (const duration of [80, 1200]) {
    const total = duration * 24;
    let next = 0, painted = 0, skipped = 0, now = 1000;
    while (next < total) {
      if (painted % 97 === 12) now += 175;
      const last = Math.min(total - 1, (Math.floor(next / 240) + 1) * 240 - 1);
      const selected = selectRealtimeFrame(1000, next, last, 24, now);
      skipped += selected - next;
      painted++;
      next = selected + 1;
      now += 3;
      now += remainingFrameDelayMs(1000, next, 24, now);
    }
    assert.equal(painted + skipped, total);
    assert.ok(skipped > 0);
    assert.ok(Math.abs(now - (1000 + duration * 1000)) < 250);
  }
});
