import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as film from '../lib/filmStyleIntent.ts';
import { speechMouthFrames } from '../lib/cinematicMotion.ts';
import { precedingClipForContinuity } from '../lib/sceneClipContinuity.ts';

const anime = film.FILM_STYLES.find(s => s.id === 'anime')!.direction;
const realistic = film.FILM_STYLES.find(s => s.id === 'live-action')!.direction;
const previous = { videoPrompt: anime + ' Detective walks.' };
const normal = { videoPrompt: anime + ' Detective looks around.' };

test('hard cuts override dissolves even after a persisted style prefix', () => {
  for (const command of ['Harter Schnitt: Nahaufnahme.', 'Neue Einstellung: Totale.', 'Cut to a wide shot.', 'New shot: close-up.']) {
    const scene = { videoPrompt: anime + ' ' + command };
    assert.equal(film.startsNewShot(scene), true);
    assert.deepEqual(film.planSceneEdit(previous, scene, 120, 24), { transitionFrames: 0, introFadeFrames: 0 });
  }
  assert.equal(film.startsNewShot({ videoPrompt: anime + ' Detective cuts paper.' }), false);
  assert.equal(film.startsNewShot({ videoPrompt: anime + ' Detective walks, then cut to a door.' }), false);
});
test('style boundaries use clean cuts, while compatible legacy shots keep the normal dissolve', () => {
  assert.equal(film.planSceneEdit(previous, { videoPrompt: realistic + ' Detective walks.' }, 120, 24).transitionFrames, 0);
  assert.equal(film.planSceneEdit(previous, normal, 120, 24).transitionFrames, 13);
  assert.equal(film.planSceneEdit({}, {}, 120, 24).transitionFrames, 13);
});
test('short shots retain at least half of their slots without a dissolve or intro fade', () => {
  for (const fps of [1, 24, 30, 60]) for (const count of [1, 2, 3, 5, 10, 24, 120]) {
    const edit = film.planSceneEdit(previous, normal, count, fps);
    const first = film.planSceneEdit(undefined, normal, count, fps);
    assert.ok(edit.transitionFrames <= Math.floor(count / 2));
    assert.equal(edit.introFadeFrames, 0);
    assert.ok(first.introFadeFrames <= Math.floor(count / 2));
    assert.equal(first.transitionFrames, 0);
  }
  assert.deepEqual(film.planSceneEdit(undefined, { videoPrompt: 'Harter Schnitt: Gesicht.' }, 120, 24), { transitionFrames: 0, introFadeFrames: 0 });
  assert.deepEqual(film.planSceneEdit(undefined, normal, 120, 24), { transitionFrames: 0, introFadeFrames: 10 });
  for (const count of [0, -1, NaN, Infinity, 1.5]) assert.deepEqual(film.planSceneEdit(previous, normal, count, 24), { transitionFrames: 0, introFadeFrames: 0 });
});
function samples(levels: number[], fps = 24) {
  const sampleRate = fps * 100;
  const channel = Float32Array.from(levels.flatMap(level => Array.from({ length: 100 }, (_, i) => i % 2 ? level : -level)));
  return { sampleRate, length: channel.length, numberOfChannels: 1, getChannelData: () => channel };
}
test('local speech animation smooths active-frame jitter without opening the mouth during silence', () => {
  const levels = [0, .04, .20, .04, .20, .04, 0, .2, 0];
  const frames = speechMouthFrames(samples(levels), levels.length / 24, 1, 24);
  assert.equal(frames.length, levels.length);
  for (const index of [0, 6, 8]) assert.equal(frames[index], 0);
  assert.ok(Math.abs(frames[1] - .14) < 1e-6);
  assert.ok(Math.abs(frames[5] - .14) < 1e-6);
  assert.ok(Math.abs(frames[7] - .94) < 1e-6);
  assert.ok(frames[2] < .85 && frames[2] > frames[3]);
  assert.ok(frames[3] > .25);
});
test('steady speech, source offsets, accelerated playback and low-rate cues retain their timing', () => {
  const steady = speechMouthFrames(samples([.12, .12, .12, .12]), 4 / 24, 1, 24);
  assert.ok(steady.every(value => Math.abs(value - .54) < 1e-6));
  const low = speechMouthFrames(samples([.04, .2, .04], 10), 3 / 10, 1, 10);
  assert.ok(Math.abs(low[1] - .94) < 1e-6);
  const offset = speechMouthFrames(samples([.2, 0, 0, .2, .2, 0]), 3 / 24, 1, 24, 2 / 24);
  assert.equal(offset[0], 0);
  assert.ok(offset[1] > .9 && offset[2] > .9);
  const accelerated = speechMouthFrames(samples([.2, .2, .2, .2, 0, 0]), 3 / 24, 1.15, 24);
  assert.equal(accelerated.length, 3);
  assert.ok(accelerated.every(v => v > .9));
});

test('reference selection and export agree on explicit new shots and style switches', () => {
  const a = { ...previous, id: 'a', characterIds: ['actor'], location: 'hall', timeOfDay: 'night', videoUrl: '/api/projects/p/videos/a' };
  const b = { ...a, ...normal, id: 'b', videoUrl: undefined };
  const clips = new Map([['a', a.videoUrl]]);
  assert.equal(precedingClipForContinuity([a, b], 'b', 'p', clips), a.videoUrl);
  assert.ok(film.planSceneEdit(a, b, 48, 24).transitionFrames > 0);
  for (const videoPrompt of [anime + ' New shot: face.', realistic + ' Detective walks.']) {
    const cut = { ...b, videoPrompt };
    assert.equal(precedingClipForContinuity([a, cut], 'b', 'p', clips), undefined);
    assert.equal(film.planSceneEdit(a, cut, 48, 24).transitionFrames, 0);
  }
  assert.equal(precedingClipForContinuity([a, { ...b, characterIds: ['other'] }], 'b', 'p', clips), undefined);
  assert.equal(precedingClipForContinuity([a, b], 'b', 'other-project', clips), undefined);
});
