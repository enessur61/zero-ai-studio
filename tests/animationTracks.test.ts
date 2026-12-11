import assert from 'node:assert/strict';
import { test } from 'node:test';
import Interpolation from '../src/zero/vendor/tween/interpolation.ts';
import bezier from '../src/zero/vendor/bezier/easing.mjs';
import { actorWalkTrack, resolveWalkProfile, directedDissolve } from '../lib/animationTracks.ts';
import { narrativePose } from '../lib/narrativeActionMotion.ts';
import { sceneTransitionAlphas } from '../lib/cinematicMotion.ts';
import { generateDirectorDraftInBatches } from '../server/filmDirectorBatch.ts';

test('original interpolation and bezier solvers execute at keyframes and endpoints', () => {
  assert.equal(Interpolation.Linear([0, 0.4, 1], 0.5), 0.4);
  assert.equal(Interpolation.CatmullRom([0, 0.4, 1], 0.5), 0.4);
  const curve = bezier(0.42, 0, 0.58, 1);
  assert.equal(curve(0), 0); assert.equal(curve(1), 1);
  assert.ok(Math.abs(curve(0.5) - 0.5) < 1e-6);
  assert.throws(() => bezier(-1, 0, 1, 1), /range/);
});
test('five authored walk keyframes remain exact and bounded between samples', () => {
  for (const [profile, expected] of [['vorsichtig', [0, .1, .26, .56, 1]], ['zielstrebig', [0, .42, .72, .92, 1]]] as const) {
    expected.forEach((value, i) => assert.ok(Math.abs(actorWalkTrack(i / 4, profile).travel - value) < 1e-12));
    let last = 0;
    for (let i = 0; i <= 2400; i++) {
      const sample = actorWalkTrack(i / 2400, profile);
      assert.ok(sample.travel >= last - 1e-12 && sample.travel <= 1);
      assert.ok(sample.stride >= .65 - 1e-12 && sample.stride <= 1.3 + 1e-12);
      last = sample.travel;
    }
  }
});
test('different gait profiles alter the actual actor pose and retain shot endpoints', () => {
  const slow = 'Er schleicht. Gangart: vorsichtig.', fast = 'Er geht. Gangart: zielstrebig.';
  const first = narrativePose('walk', .25, 4, slow), second = narrativePose('walk', .25, 4, fast);
  assert.ok(first.x < second.x && first.size < second.size);
  assert.notEqual(first.stride, second.stride);
  for (const p of [0, 1]) {
    assert.equal(narrativePose('walk', p, 4, slow).x, narrativePose('walk', p, 4).x);
    assert.equal(narrativePose('walk', p, 4, fast).size, narrativePose('walk', p, 4).size);
  }
  assert.deepEqual(narrativePose('phone', .25, 4, slow), narrativePose('phone', .25, 4));
});
test('conflicting, negated and absent cues preserve the existing actor track', () => {
  for (const cue of ['', 'Keine Gangart: vorsichtig.', 'Gangart: vorsichtig. Gangart: zielstrebig.']) {
    assert.equal(resolveWalkProfile(cue), undefined);
    assert.deepEqual(narrativePose('walk', .25, 4, cue), narrativePose('walk', .25, 4));
  }
  assert.equal(resolveWalkProfile('Flur. Gangart: VORSICHTIG.'), 'vorsichtig');
});
test('directed opacity changes a real composition parameter without losing coverage or adding frames', () => {
  for (const cue of ['Überblendung: sanft.', 'Überblendung: dramatisch.']) {
    let last = 0;
    for (let i = 0; i <= 240; i++) {
      const { previous, current } = sceneTransitionAlphas(i / 240, cue);
      assert.equal(previous, 1);
      assert.ok(current >= last && current <= 1); last = current;
      assert.equal(current + previous * (1 - current), 1);
    }
    assert.equal(directedDissolve(0, cue), 0); assert.equal(directedDissolve(1, cue), 1);
  }
  assert.ok(directedDissolve(.25, 'Überblendung: dramatisch.') < directedDissolve(.25, 'Überblendung: sanft.'));
  for (const cue of ['', 'Keine Überblendung: sanft.', 'Überblendung: sanft. Überblendung: dramatisch.']) assert.equal(directedDissolve(.25, cue), .25);
});
test('actual storyboard text coordinator supplies supported renderer directives without extra requests', async () => {
  for (const max of [10, 1200]) {
    let calls = 0;
    const result = await generateDirectorDraftInBatches(4, 20, max, async batch => {
      calls++;
      if (max === 1200) { assert.match(batch.context, /Gangart: vorsichtig/); assert.match(batch.context, /Überblendung: dramatisch/); }
      else assert.doesNotMatch(batch.context, /Gangart:|Überblendung:/);
      return { title: 'Film', logline: 'Prämisse', concept: 'Filmstil', story: 'Handlung', screenplay: '',
        scenes: Array.from({ length: 4 }, () => ({ title: 'Flur', location: 'Ort', timeOfDay: 'Nacht', durationSec: 5,
          narrationText: 'Text', imagePrompt: 'Flur', videoPrompt: 'Er geht. Gangart: zielstrebig. Überblendung: sanft.' })) };
    });
    assert.equal(calls, 1); assert.equal(result.scenes.length, 4);
    const shot = result.scenes[0];
    assert.ok(narrativePose('walk', .25, shot.durationSec, shot.videoPrompt).x > narrativePose('walk', .25, shot.durationSec).x);
    assert.notEqual(sceneTransitionAlphas(.25, shot.videoPrompt).current, .25);
  }
});
