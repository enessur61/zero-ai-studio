import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderSceneSound, resolveSceneSound, SCENE_SOUND_GAIN, SCENE_SOUND_SAMPLE_RATE, SCENE_SOUND_DURATION_SEC } from '../lib/sceneSound.ts';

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
  for (const kind of ['rain', 'wind', 'knock', 'buzz'] as const) {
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
