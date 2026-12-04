import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { clampScenesToMaxDuration } from '../server/filmLimits.ts';
import { prepareDirectorTimeline, splitDirectorShotTiming } from '../server/filmDirectorProduction.ts';

describe('extended LTX production timeline', () => {
  for (const duration of [20, 39, 40, 80, 301, 600, 1199, 1200]) it(`preserves ${duration} seconds through draft and normalization`, () => {
    const draft = buildOfflineFilmDraft({ idea: 'Ein geheimnisvolles Signal', genre: 'Mystery', targetDurationSec: duration, fullClipMode: true });
    const scenes = clampScenesToMaxDuration(prepareDirectorTimeline(draft.scenes, duration, 10));
    assert.equal(scenes.length, Math.max(4, Math.ceil(duration / 10)));
    assert.equal(scenes.reduce((sum, scene) => sum + scene.durationSec, 0), duration);
    assert.ok(scenes.every(scene => scene.durationSec >= 5 && scene.durationSec <= 10));
  });
  it('splits uneven durations without losing seconds', () => {
    assert.deepEqual(splitDirectorShotTiming(25), [9, 8, 8]);
    assert.deepEqual(splitDirectorShotTiming(1200), Array(120).fill(10));
  });
});
