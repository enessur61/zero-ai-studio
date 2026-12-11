import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateDirectorDraftInBatches } from '../server/filmDirectorBatch.ts';
import { Easing } from '../src/zero/vendor/tween/easing.ts';
import { cameraMotionProgress, resolveCameraTiming } from '../lib/animationTiming.ts';
import { cinematicCamera, sceneTransitionAlphas } from '../lib/cinematicMotion.ts';
import { narrativePose, narrativeDoorStage, narrativeReaction, narrativeDoorOpening } from '../lib/narrativeActionMotion.ts';

test('pinned upstream cubic and sinusoidal functions execute with expected endpoints and curve values', () => {
  assert.equal(Easing.Cubic.Out(0.5), 0.875);
  assert.equal(Easing.Cubic.InOut(0.25), 0.0625);
  assert.ok(Math.abs(Easing.Sinusoidal.InOut(0.25) - (1 - Math.SQRT1_2) / 2) < 1e-12);
  for (const group of [Easing.Cubic, Easing.Sinusoidal]) {
    assert.equal(group.InOut(0), 0); assert.equal(group.InOut(1), 1);
  }
});
test('explicit camera instructions are scoped, conflicting profiles fall back, zoom automatically chooses soft timing', () => {
  assert.equal(resolveCameraTiming('Langsamer Zoom-In'), 'sanft');
  assert.equal(resolveCameraTiming('Schwenk Rechts'), 'standard');
  assert.equal(resolveCameraTiming('Schwenk Rechts', 'Flur. Kameratempo: dramatisch.'), 'dramatisch');
  assert.equal(resolveCameraTiming('Schwenk Rechts', 'Kameratempo: linear. Kameratempo: sanft.'), 'standard');
  assert.equal(resolveCameraTiming('Schwenk Rechts', 'Kein Kameratempo: dramatisch.'), 'standard');
});
test('dramatic camera holds both endpoint compositions and traverses the middle without extending the shot', () => {
  for (const p of [0, 0.1, 0.15]) assert.equal(cameraMotionProgress(p, 'dramatisch'), 0);
  assert.equal(cameraMotionProgress(0.5, 'dramatisch'), 0.5);
  for (const p of [0.85, 0.95, 1]) assert.equal(cameraMotionProgress(p, 'dramatisch'), 1);
  const pose = (p: number) => cinematicCamera('Schwenk Rechts', p, 'Kameratempo: dramatisch.');
  assert.deepEqual(pose(0), pose(0.1)); assert.deepEqual(pose(0.85), pose(1)); assert.ok(pose(0.5).x > pose(0).x);
});
test('real camera function keeps monotonic bounded movement and full canvas coverage for every profile', () => {
  for (const movement of ['Langsamer Zoom-In','Sanfter Zoom-Out','Schwenk Links','Schwenk Rechts','Vertikaler Tilt','Statisch']) {
    for (const profile of ['', 'linear', 'sanft', 'dramatisch']) {
      let previous = -1;
      for (let i = 0; i <= 240; i++) {
        const p = i/240, camera = cinematicCamera(movement,p,profile ? 'Kameratempo: ' + profile + '.' : '');
        const timing = cameraMotionProgress(p, resolveCameraTiming(movement, profile ? 'Kameratempo: ' + profile + '.' : ''));
        assert.ok(timing >= previous && timing >= 0 && timing <= 1); previous = timing;
        assert.ok(Math.abs(camera.x) <= (camera.zoom - 1)/2+1e-12);
        assert.ok(Math.abs(camera.y) <= (camera.zoom - 1)/2+1e-12);
        if (movement === 'Statisch') assert.deepEqual(camera,{zoom:1,x:0,y:0});
      }
    }
  }
});
test('automatic and explicit timing alter camera geometry without altering endpoints or dissolve coverage', () => {
  assert.notDeepEqual(cinematicCamera('Langsamer Zoom-In',0.25), cinematicCamera('Langsamer Zoom-In',0.25,'Kameratempo: linear.'));
  for(const p of [0,1]) assert.deepEqual(cinematicCamera('Langsamer Zoom-In',p), cinematicCamera('Langsamer Zoom-In',p,'Kameratempo: linear.'));
  assert.deepEqual(cinematicCamera('Schwenk Links',NaN),cinematicCamera('Schwenk Links',0));
  assert.deepEqual(sceneTransitionAlphas(0.25), {previous:1,current:0.25});
});
test('actor phone reach follows upstream fast-settle motion in elapsed time and keeps gait and blink behavior', () => {
  assert.equal(narrativePose('phone',0.4,2).reach,0.875);
  assert.equal(narrativePose('phone',0.04,20).reach,0.875);
  assert.equal(narrativePose('phone',0.08,20).reach,1);
  assert.equal(narrativePose('reaction',1.32/20,20).blink,true);
  assert.equal(narrativePose('walk',0.125,2).stride,narrativePose('walk',0.0125,20).stride);
});
test('door retains contact-before-opening and short-shot completion, with new phase curves', () => {
  assert.deepEqual(narrativeDoorStage(0,10),{contact:0,opening:0});
  assert.ok(Math.abs(narrativeDoorStage(0.045,10).contact-0.5)<1e-12);
  assert.equal(narrativeDoorStage(0.045,10).opening,0);
  assert.equal(narrativeDoorStage(0.12,10).contact,1);
  assert.ok(narrativeDoorStage(0.12,10).opening>0);
  assert.deepEqual(narrativeDoorStage(1,0.3),{contact:1,opening:1});
  assert.equal(narrativeDoorOpening('reaction',0,'Elias starrt. Tür bleibt offen.'),1);
});
test('recoil uses fast onset and soft recovery without changing duration or substituting other actions', () => {
  const first=narrativeReaction('Elias erschrickt',0.011,10);
  assert.ok(Math.abs(first.alert-0.875)<1e-12);
  const shock=narrativeReaction('Elias erschrickt',0.03,10);
  assert.ok(shock.lift>0.15 && shock.lean< -0.05);
  assert.ok(narrativeReaction('Elias erschrickt',0.5,10).lift<shock.lift/4);
  assert.equal(narrativeReaction('Elias schaut angespannt',0.03,10).lift,0);
  assert.deepEqual(shock,narrativeReaction('Elias erschrickt',0.015,20));
});

test('storyboard director guides camera pacing through the existing batch and hands the prompt to the actual camera function', async () => {
  for (const max of [10, 1200]) {
    let calls = 0;
    const result = await generateDirectorDraftInBatches(4, 20, max, async batch => {
      calls++;
      if (max === 1200) assert.match(batch.context, /Kameratempo: dramatisch/);
      else assert.doesNotMatch(batch.context, /Kameratempo:/);
      return { title: 'Film', logline: 'Prämisse', concept: 'Filmstil', story: 'Handlung', screenplay: '',
        scenes: Array.from({ length: batch.count }, () => ({ title: 'Flur', location: 'Ort', timeOfDay: 'Nacht', durationSec: 5,
          narrationText: 'Text', imagePrompt: 'Flur', cameraMovement: 'Schwenk Rechts', videoPrompt: 'Schwenk. Kameratempo: dramatisch.' })) };
    });
    assert.equal(calls, 1);
    const shot = result.scenes[0];
    assert.equal(shot.durationSec, 5);
    assert.deepEqual(cinematicCamera(shot.cameraMovement, 0.1, shot.videoPrompt), cinematicCamera(shot.cameraMovement, 0, shot.videoPrompt));
  }
});
