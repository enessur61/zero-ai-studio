import { describe, expect, it } from 'vitest';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft';
import { clampScenesToMaxDuration } from '../server/filmLimits';
import { prepareDirectorTimeline, splitDirectorShotTiming } from '../server/filmDirectorProduction';

describe('extended LTX production timeline', () => {
  it.each([20, 39, 40, 80, 301, 600, 1199, 1200])('preserves %i seconds through draft and normalization', duration => {
    const draft = buildOfflineFilmDraft({ idea: 'Ein geheimnisvolles Signal', genre: 'Mystery', targetDurationSec: duration, fullClipMode: true });
    const scenes = clampScenesToMaxDuration(prepareDirectorTimeline(draft.scenes, duration, 10));
    expect(scenes.length).toBe(Math.max(4, Math.ceil(duration / 10)));
    expect(scenes.reduce((sum, scene) => sum + scene.durationSec, 0)).toBe(duration);
    expect(scenes.every(scene => scene.durationSec >= 5 && scene.durationSec <= 10)).toBe(true);
  });
  it('splits uneven durations without losing seconds', () => {
    expect(splitDirectorShotTiming(25)).toEqual([9, 8, 8]);
    expect(splitDirectorShotTiming(1200)).toEqual(Array(120).fill(10));
  });
});
