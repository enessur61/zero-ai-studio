import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderSceneSound, renderSceneSoundBed, planSceneSound, resolveSceneSound, resolveSceneSounds, SCENE_SOUND_GAIN, SCENE_SOUND_SAMPLE_RATE, SCENE_SOUND_DURATION_SEC } from '../lib/sceneSound.ts';

test('only supported explicit sound cues create effects', () => {
  assert.equal(resolveSceneSound('Leiser Regen am Fenster'), 'rain');
  assert.equal(resolveSceneSound('Handy vibriert'), 'buzz');
  assert.equal(resolveSceneSound('Zweimal klopfen'), 'knock');
  assert.equal(resolveSceneSound('Wind im Flur'), 'wind');
  assert.equal(resolveSceneSound('Kein Regen'), null);
  assert.equal(resolveSceneSound('Stille'), null);
  assert.equal(resolveSceneSound('Mysteriöse Atmosphäre'), null);
});
test('short local accents are deterministic, non-silent, bounded and fade at edges', () => {
  for (const kind of ['rain', 'wind', 'knock', 'buzz', 'latch', 'steps'] as const) {
    const pcm = renderSceneSound(kind);
    assert.equal(pcm.length, SCENE_SOUND_SAMPLE_RATE * SCENE_SOUND_DURATION_SEC);
    assert.ok(pcm.some(x => Math.abs(x) > 0.02));
    assert.ok(pcm.every(x => Number.isFinite(x) && Math.abs(x) <= 1));
    assert.equal(Math.abs(pcm[0]), 0);
    assert.equal(Math.abs(pcm.at(-1)!), 0);
    assert.deepEqual(renderSceneSound(kind), pcm);
  }
  assert.notDeepEqual(renderSceneSound('rain'), renderSceneSound('buzz'));
  assert.ok(0.72 + 0.22 + SCENE_SOUND_GAIN < 1);
});

test('ambience loops across a whole scene but never crosses its boundary', () => {
  for (const kind of ['rain', 'wind'] as const) {
    const pcm = renderSceneSoundBed(kind);
    assert.equal(pcm.length, SCENE_SOUND_SAMPLE_RATE * 4);
    assert.deepEqual(pcm, renderSceneSoundBed(kind));
    assert.ok(pcm.every(x => Number.isFinite(x) && Math.abs(x) <= 1));
    const { timing, points } = planSceneSound(kind, 4, 80, 10, 10);
    assert.deepEqual(timing, { offsetSec: 10, durationSec: 10, loop: true });
    assert.deepEqual(points, [{timeSec:10,gain:0},{timeSec:10.25,gain:SCENE_SOUND_GAIN},{timeSec:19.6,gain:SCENE_SOUND_GAIN},{timeSec:20,gain:0}]);
    assert.deepEqual(planSceneSound(kind, 4, 80, 79, 10).timing, {offsetSec:79,durationSec:1,loop:false});
  }
});
test('knocks and phone vibration remain short single effects', () => {
  for (const kind of ['knock', 'buzz'] as const) {
    assert.deepEqual(renderSceneSoundBed(kind), renderSceneSound(kind));
    const {timing,points} = planSceneSound(kind, 1.6, 80, 20, 10);
    assert.deepEqual(timing, {offsetSec:20.2,durationSec:1.6,loop:false});
    assert.equal(points.at(-1)?.timeSec, timing.offsetSec + timing.durationSec);
    const short = planSceneSound(kind, 1.6, 80, 79.9, 0.2);
    assert.ok(short.timing.offsetSec + short.timing.durationSec <= 80 + 1e-9);
    assert.ok(short.points.every((p,i) => i===0 || p.timeSec>short.points[i-1].timeSec));
  }
});
test('ambience timeline rejects invalid input and keeps the existing headroom', () => {
  assert.throws(() => planSceneSound('rain',4,1201,0,10), RangeError);
  assert.throws(() => planSceneSound('rain',4,80,80,10), RangeError);
  assert.throws(() => planSceneSound('rain',0,80,0,10), RangeError);
  assert.ok(0.72+0.22+SCENE_SOUND_GAIN<1);
});

test('rain overlaps timed props while per-cue silence leaves other instructions intact', () => {
  assert.deepEqual(resolveSceneSounds('Regen; ohne Wind; bei 3s Türklinke; bei 5,5s Schritte; bei 7s Türklinke'), [
    { kind: 'rain' }, { kind: 'latch', atSec: 3 }, { kind: 'steps', atSec: 5.5 }, { kind: 'latch', atSec: 7 },
  ]);
  assert.deepEqual(planSceneSound('latch', 1.6, 80, 20, 10, 3).timing, { offsetSec: 23, durationSec: 1.6, loop: false });
  assert.deepEqual(planSceneSound('rain', 4, 80, 20, 10, 3).timing, { offsetSec: 23, durationSec: 7, loop: true });
  assert.throws(() => planSceneSound('steps', 1.6, 80, 20, 10, 10), RangeError);
});

test('intentional silence and ordered effects preserve separately authored onsets', () => {
  assert.deepEqual(resolveSceneSounds('Stille, dann bei 3s Schritte und bei 5s Donner'), [
    { kind: 'steps', atSec: 3 }, { kind: 'thunder', atSec: 5 },
  ]);
  assert.deepEqual(resolveSceneSounds('No rain; at 2 seconds footsteps and at 4 seconds thunder'), [
    { kind: 'steps', atSec: 2 }, { kind: 'thunder', atSec: 4 },
  ]);
});


test('silence and exclusions apply to their own clauses in written sound direction', () => {
  assert.deepEqual(resolveSceneSounds('Regen ohne Wind und bei 3,5s Schritte. Kein Donner, dann bei 6s Türklinke'), [
    { kind: 'rain' }, { kind: 'steps', atSec: 3.5 }, { kind: 'latch', atSec: 6 },
  ]);
  assert.deepEqual(resolveSceneSounds('Without rain, wind and at 2 seconds footsteps'), [
    { kind: 'wind' }, { kind: 'steps', atSec: 2 },
  ]);
  assert.deepEqual(resolveSceneSounds('Without rain and wind but at 2 seconds footsteps'), [
    { kind: 'steps', atSec: 2 },
  ]);
  assert.deepEqual(resolveSceneSounds('Bei 2,5s Schritte und Türklinke. Regen und kein Wind'), [
    { kind: 'steps', atSec: 2.5 }, { kind: 'latch', atSec: 2.5 }, { kind: 'rain' },
  ]);
});

test('authored ambience ends at its explicit scene timestamp and never loops across the cut', () => {
  const cue = resolveSceneSounds('Regen ab 2,5 s bis 5 s; dann Klopfen bei 6 s');
  assert.deepEqual(cue, [{ kind: 'rain', atSec: 2.5, untilSec: 5 }, { kind: 'knock', atSec: 6 }]);
  const bed = planSceneSound(cue[0].kind, 1.6, 25, 10, 8, cue[0].atSec, cue[0].untilSec);
  assert.deepEqual(bed.timing, { offsetSec: 12.5, durationSec: 2.5, loop: true });
  assert.deepEqual(bed.points.at(-1), { timeSec: 15, gain: 0 });
  assert.throws(() => planSceneSound('wind', 1.6, 25, 10, 8, 6, 5), /Geräuschende/);
});

test('atmosphere can return after an authored quiet interval without extending across it', () => {
  const cues = resolveSceneSounds('Regen ab 0 s bis 2 s; Stille; Regen ab 5 s bis 8 s; Donner bei 6 s');
  assert.deepEqual(cues, [{ kind: 'rain', atSec: 0, untilSec: 2 }, { kind: 'rain', atSec: 5, untilSec: 8 }, { kind: 'thunder', atSec: 6 }]);
  const rain = cues.filter(cue => cue.kind === 'rain').map(cue => planSceneSound(cue.kind, 4, 80, 20, 10, cue.atSec, cue.untilSec).timing);
  assert.deepEqual(rain, [{ offsetSec: 20, durationSec: 2, loop: false }, { offsetSec: 25, durationSec: 3, loop: false }]);
});
test('overlapping ambience windows merge without double volume, even with a bridging interval', () => {
  assert.deepEqual(resolveSceneSounds('Wind ab 0 s bis 2 s; Wind ab 5 s bis 8 s; Wind ab 1 s bis 6 s'), [{ kind: 'wind', atSec: 0, untilSec: 8 }]);
  assert.deepEqual(resolveSceneSounds('Regen; Regen ab 2 s bis 4 s'), [{ kind: 'rain' }]);
  assert.deepEqual(resolveSceneSounds('Wind ab 2 s bis 4 s; Wind ab 3 s'), [{ kind: 'wind', atSec: 2 }]);
});

test('explicit timed silence ends active ambience and permits a later return', () => {
  const result = resolveSceneSounds('Regen und Wind; Stille ab 2 s; Regen ab 5 s; Donner bei 6 s');
  assert.deepEqual(result, [{ kind: 'rain', untilSec: 2 }, { kind: 'wind', untilSec: 2 }, { kind: 'rain', atSec: 5 }, { kind: 'thunder', atSec: 6 }]);
  assert.deepEqual(planSceneSound('rain', 4, 80, 20, 10, result[0].atSec, result[0].untilSec).timing, { offsetSec: 20, durationSec: 2, loop: false });
  assert.deepEqual(planSceneSound('rain', 4, 80, 20, 10, result[2].atSec, result[2].untilSec).timing, { offsetSec: 25, durationSec: 5, loop: true });
});

test('spatial directions bind to their own audible event and preserve the scene clock', () => {
  assert.deepEqual(resolveSceneSounds('Regen; bei 3s Türklinke [links] und Schritte [rechts]; kein Donner [rechts]'), [
    { kind: 'rain' }, { kind: 'latch', atSec: 3, pan: -0.65 }, { kind: 'steps', atSec: 3, pan: 0.65 },
  ]);
  assert.deepEqual(resolveSceneSounds('at 2s knock [LEFT], at 4s footsteps [right]'), [
    { kind: 'knock', atSec: 2, pan: -0.65 }, { kind: 'steps', atSec: 4, pan: 0.65 },
  ]);
  assert.deepEqual(resolveSceneSounds('Wind [links] [rechts]; Kamera links, Regen [mitte]'), [
    { kind: 'wind' }, { kind: 'rain' },
  ]);
});

test('separated spatial beds retain their direction and overlapping positions stay a single bed', () => {
  assert.deepEqual(resolveSceneSounds('Regen ab 0s bis 2s [links]; Regen ab 5s bis 8s [rechts]'), [
    { kind: 'rain', atSec: 0, untilSec: 2, pan: -0.65 }, { kind: 'rain', atSec: 5, untilSec: 8, pan: 0.65 },
  ]);
  assert.deepEqual(resolveSceneSounds('Regen [links]; Regen ab 2s bis 4s [links]'), [{ kind: 'rain', pan: -0.65 }]);
  assert.deepEqual(resolveSceneSounds('Regen [links]; Regen ab 2s bis 4s [rechts]'), [{ kind: 'rain' }]);
  assert.deepEqual(resolveSceneSounds('Wind [rechts]; ohne Wind ab 2s'), [{ kind: 'wind', untilSec: 2, pan: 0.65 }]);
});
test('timed exclusion ends only named active ambience, not accents or other authored windows', () => {
  assert.deepEqual(resolveSceneSounds('Regen und Wind; Klopfen bei 1 s; kein Regen ab 3 s; Regen ab 5 s bis 7 s'), [
    { kind: 'rain', untilSec: 3 }, { kind: 'wind' }, { kind: 'knock', atSec: 1 }, { kind: 'rain', atSec: 5, untilSec: 7 },
  ]);
  assert.deepEqual(resolveSceneSounds('Wind; Wind ab 0 s ohne Regen; kein Wind ab 0 s'), []);
  assert.deepEqual(resolveSceneSounds('Regen ab 5 s; Stille ab 2 s'), [{ kind: 'rain', atSec: 5 }]);
  assert.deepEqual(resolveSceneSounds('Wind ab 0 s bis 2 s; Stille ab 4 s'), [{ kind: 'wind', atSec: 0, untilSec: 2 }]);
  assert.deepEqual(resolveSceneSounds('Regen; kein Regen'), [{ kind: 'rain' }]);
});
test('later silence is respected even when the eight-effect cap has been reached', () => {
  const result = resolveSceneSounds('Regen; ' + Array.from({length: 9}, (_, i) => `Klopfen bei ${i + 1} s`).join('; ') + '; Stille ab 3 s');
  assert.equal(result.length, 8);
  assert.deepEqual(result[0], { kind: 'rain', untilSec: 3 });
  assert.equal(result.at(-1)?.atSec, 7);
});
