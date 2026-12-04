import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cinematicCamera, hasActorDialogue, mouthAtFrame, speechMouthFrames, sceneTransitionAlphas } from '../lib/cinematicMotion.ts';

const pcm = (values: Float32Array[], rate = 2400) => ({ sampleRate: rate, length: values[0].length, numberOfChannels: values.length, getChannelData: (i: number) => values[i] });

test('mouth follows decoded speech energy and closes during actual silence', () => {
  const samples = new Float32Array(2400);
  samples.fill(0.3, 600, 1200);
  const cues = speechMouthFrames(pcm([samples]), 1, 1, 24);
  assert.equal(cues.length, 24);
  assert.equal(mouthAtFrame(cues, 0), 0);
  assert.ok(mouthAtFrame(cues, 8) > 0.9);
  assert.equal(mouthAtFrame(cues, 18), 0);
  assert.equal(mouthAtFrame(cues, 24), 0);
});
test('accelerated source uses playback clock and never animates beyond cut', () => {
  const samples = new Float32Array(2400);
  samples.fill(0.3, 1200);
  const cues = speechMouthFrames(pcm([samples]), 0.5, 1.15, 24);
  assert.equal(cues.length, 12);
  assert.equal(mouthAtFrame(cues, 0), 0);
  assert.ok(mouthAtFrame(cues, 11) > 0);
  assert.equal(mouthAtFrame(cues, 12), 0);
});
test('opposite stereo phases are not mistaken for silence', () => {
  const a = new Float32Array(100).fill(0.3), b = new Float32Array(100).fill(-0.3);
  assert.ok(speechMouthFrames(pcm([a,b]), 1/24, 1, 24)[0] > 0.9);
});
test('invalid timing is bounded and missing speech remains silent', () => {
  const buffer = pcm([new Float32Array(100)]);
  for (const duration of [0, NaN, Infinity, 1201]) assert.equal(speechMouthFrames(buffer, duration, 1, 24).length, 0);
  assert.equal(mouthAtFrame(undefined, 0), 0);
  assert.equal(mouthAtFrame(new Float32Array([1]), -1), 0);
  assert.equal(speechMouthFrames(buffer, 1200, 1, 24).length, 28800);
});
test('narration must not animate the mouth of an unrelated character', () => {
  assert.equal(hasActorDialogue({ narrationText: 'Elias wartet.', dialogueText: 'Hallo' }), false);
  assert.equal(hasActorDialogue({ dialogueText: 'Hallo' }), true);
  assert.equal(hasActorDialogue({ narrationText: ' ', dialogueText: ' ' }), false);
});
test('camera moves smoothly with overscan and static camera remains static', () => {
  for (const movement of ['Langsamer Zoom-In', 'Sanfter Zoom-Out', 'Schwenk Links', 'Schwenk Rechts', 'Vertikaler Tilt', 'Statisch']) {
    for (let i = 0; i <= 100; i++) {
      const c = cinematicCamera(movement, i / 100);
      assert.ok(Math.abs(c.x) <= (c.zoom - 1) / 2 + 1e-12);
      assert.ok(Math.abs(c.y) <= (c.zoom - 1) / 2 + 1e-12);
    }
  }
  assert.deepEqual(cinematicCamera('Statisch', .5), { zoom: 1, x: 0, y: 0 });
  assert.ok(cinematicCamera('Langsamer Zoom-In', 1).zoom > cinematicCamera('Langsamer Zoom-In', 0).zoom);
  assert.ok(cinematicCamera('Schwenk Rechts', 1).x > cinematicCamera('Schwenk Rechts', 0).x);
});

test('source-over transition keeps opaque outgoing scene until incoming replaces it', () => {
  for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
    const { previous, current } = sceneTransitionAlphas(progress);
    assert.equal(previous, 1);
    assert.equal(current, progress);
    const coverage = current + previous * (1 - current);
    assert.equal(coverage, 1);
  }
  assert.deepEqual(sceneTransitionAlphas(NaN), { previous: 1, current: 0 });
  assert.deepEqual(sceneTransitionAlphas(2), { previous: 1, current: 1 });
});

test('explicit role dialogue animates only the sole visible speaking character', () => {
  const turn = { speakerId: 'mara', text: 'Wer ist da?' };
  const scene = { characterIds: ['mara'], narrationText: 'Stale summary', speechTurns: [turn] };
  assert.equal(hasActorDialogue(scene), true);
  assert.equal(hasActorDialogue({ ...scene, speechTurns: [turn, { speakerId: 'mara', text: 'Hallo?' }] }), true);
  assert.equal(hasActorDialogue({ ...scene, speechTurns: [{ speakerId: 'narrator', text: 'Es regnet.' }, turn] }), false);
  assert.equal(hasActorDialogue({ ...scene, characterIds: ['mara', 'elias'] }), false);
  assert.equal(hasActorDialogue({ ...scene, characterIds: ['elias'] }), false);
  assert.equal(hasActorDialogue({ ...scene, speechTurns: [{ ...turn, text: ' ' }] }), false);
});
