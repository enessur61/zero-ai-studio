import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enhanceMotionPrompt, prepareDirectorPerformancePrompt, prepareMotionPrompt } from '../lib/clipQuality.ts';
import { productionSignature } from '../lib/productionSignature.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } from '../lib/sceneSpeech.ts';
import { resolvePendingClipPrompt } from '../src/zero/memory/clipPromptIdentity.ts';
import { cinematicCamera, hasActorDialogue, legacyActorDialogueForArchive, mouthAtFrame, speechMouthFrames, sceneTransitionAlphas } from '../lib/cinematicMotion.ts';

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
  assert.equal(hasActorDialogue({ dialogueText: 'Hallo' }), false);
  assert.equal(hasActorDialogue({ characterIds: ['mara'], dialogueText: 'Hallo' }), true);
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

test('legacy dialogue does not attribute speech to an absent, ambiguous or narrator character', () => {
  for (const ids of [undefined, [], ['mara', 'elias'], ['narrator'], [''], ['  ']]) {
    assert.equal(hasActorDialogue({ characterIds: ids, dialogueText: 'Wer ist da?' }), false);
  }
  assert.equal(hasActorDialogue({ characterIds: ['mara'], dialogueText: 'Wer ist da?' }), true);
  assert.equal(hasActorDialogue({ characterIds: ['mara'], narrationText: 'Ein Geräusch.', dialogueText: 'Wer ist da?' }), false);
});

test('explicit turns override summaries only when every line belongs to the single visible actor', () => {
  const scene = { characterIds: ['mara'], narrationText: 'Alte Zusammenfassung', speechTurns: [{speakerId:'mara',text:'Hallo.'}] };
  assert.equal(hasActorDialogue(scene), true);
  assert.equal(hasActorDialogue({...scene, speechTurns:[...scene.speechTurns,{speakerId:'narrator',text:'Es regnet.'}]}), false);
  assert.equal(hasActorDialogue({...scene, characterIds:[' '], speechTurns:[{speakerId:' ',text:'Hallo.'}]}), false);
});

test('former actor classification remains available only for exact archive prompt lookup', () => {
  const scene = { characterIds: ['mara', 'elias'], dialogueText: 'Hallo.' };
  assert.equal(legacyActorDialogueForArchive(scene), true);
  assert.equal(hasActorDialogue(scene), false);
  const valid = { characterIds: ['mara'], dialogueText: 'Hallo.' };
  assert.equal(legacyActorDialogueForArchive(valid), hasActorDialogue(valid));
});

test('new clip prompt never borrows ambiguous actor instructions, but the exact historical job can resume', async () => {
  const base = 'Two figures stand in a hallway.';
  const scene = { characterIds: ['mara', 'elias'], dialogueText: 'Hallo.' };
  const old = enhanceMotionPrompt(base, false, true);
  const plan = prepareMotionPrompt(base, false, scene);
  assert.equal(plan.prompt, enhanceMotionPrompt(base, false, false));
  assert.notEqual(plan.prompt, old);
  const signatureFor = (prompt: string) => productionSignature({model:'ltx23',prompt,durationSec:4,seed:42});
  const signature = await signatureFor(old);
  assert.equal(await resolvePendingClipPrompt([...plan.historicalPrompts], signature, signatureFor), old);
  assert.equal(await resolvePendingClipPrompt([...plan.historicalPrompts], await signatureFor('unrelated'), signatureFor), undefined);
});
test('valid actor and original prompt identity remain unchanged', () => {
  const base = 'Mara answers.';
  const scene = { characterIds: ['mara'], dialogueText: 'Hallo.' };
  for (const audioDriven of [true,false]) {
    const facial = 'Look worried.';
    const plan = prepareMotionPrompt(base,audioDriven,scene,facial);
    const current = enhanceMotionPrompt(base,audioDriven,true,facial);
    assert.equal(plan.prompt,current);
    assert.deepEqual([...plan.historicalPrompts],[...new Set([current,enhanceMotionPrompt(base,audioDriven,true),base])]);
  }
});

test('recorded sole speaker performance steers facial motion and keeps the exact historical signature', async () => {
  const prompt = 'Mara answers.';
  const speechTurns = [{ speakerId: 'mara', text: 'Schnell weg!', performance: 'actor-sad' as const }];
  const shot = { title: 'Der Bahnsteig', characterIds: ['mara'], speechTurns };
  const scene = { ...shot, voiceover: {
    modelId: CAST_VOICE_MODEL, sourceText: sceneSpeechText(shot), castSignature: castSpeechSignature(speechTurns),
  } };
  const historical = prepareDirectorPerformancePrompt(prompt, true, shot);
  const planned = prepareDirectorPerformancePrompt(prompt, true, scene);
  assert.match(historical.prompt, /controlled urgency/);
  assert.match(planned.prompt, /lowered glance/);
  assert.doesNotMatch(planned.prompt, /Schnell/);
  const signature = (candidate: string) => productionSignature({ model: 'ltx25audio', prompt: candidate, seed: 42 });
  assert.equal(await resolvePendingClipPrompt([...planned.historicalPrompts], await signature(historical.prompt), signature), historical.prompt);
  assert.equal(await resolvePendingClipPrompt([...planned.historicalPrompts], await signature('wrong clip'), signature), undefined);
  assert.equal(prepareDirectorPerformancePrompt(prompt, true, { ...scene, voiceover: { ...scene.voiceover, castSignature: 'stale' } }).prompt, historical.prompt);
  assert.equal(prepareDirectorPerformancePrompt(prompt, true, { ...scene, characterIds: ['innocent'] }).prompt, historical.prompt);
});

test('48 kHz dialogue does not vanish because the frame sampling stride aliases a tone', () => {
  const rate = 48000;
  const samples = Float32Array.from({ length: 2000 }, (_, i) => Math.sin(i * 2 * Math.PI / 20) * 0.3);
  assert.ok(speechMouthFrames(pcm([samples], rate), 1 / 24, 1, 24)[0] > 0.9);
});

test('silent channels do not attenuate mouth cues or hide speech on another decoded channel', () => {
  const speech = new Float32Array(100).fill(0.12);
  const silence = new Float32Array(100);
  const mono = speechMouthFrames(pcm([speech]), 1 / 24, 1, 24);
  for (const channels of [[speech, silence], [silence, silence, speech]]) {
    assert.deepEqual(speechMouthFrames(pcm(channels), 1 / 24, 1, 24), mono);
  }
});

test('frame energy uses the selected playback window and leaves trailing silence closed', () => {
  const samples = new Float32Array(4800);
  samples.fill(0.3, 2400, 3000);
  const cues = speechMouthFrames(pcm([samples], 2400), 0.5, 1, 24, 1);
  assert.equal(cues.length, 12);
  assert.ok(cues[0] > 0.9);
  assert.equal(cues[6], 0);
  assert.equal(cues[11], 0);
});

test('verified recorded turn order guides only the visible actor and preserves historical prompt lookup',()=>{
  const speechTurns=[{speakerId:'mara',text:'Warte.',performance:'actor-sad' as const},{speakerId:'narrator',text:'OFFSCREEN SECRET',performance:'narrator-soft' as const},{speakerId:'mara',text:'Jetzt!',performance:'actor-urgent' as const}];
  const clock={version:1 as const,sampleRate:8000,totalSamples:8000,audioDigest:'a'.repeat(64),spans:[{speakerId:'mara',startSample:0,endSample:2400},{speakerId:'narrator',startSample:2800,endSample:4800},{speakerId:'mara',startSample:5200,endSample:8000}]};
  const scene={title:'Mara',characterIds:['mara'],speechTurns,voiceover:{modelId:CAST_VOICE_MODEL,sourceText:sceneSpeechText({speechTurns}),castSignature:castSpeechSignature(speechTurns),castTimeline:clock}};
  const base='Close shot.';
  const old=prepareDirectorPerformancePrompt(base,true,scene,'mara');
  const current=prepareDirectorPerformancePrompt(base,true,scene,'mara',clock);
  assert.ok(current.prompt.indexOf('lowered glance')>0);
  assert.ok(current.prompt.indexOf('controlled urgency')>current.prompt.indexOf('lowered glance'));
  assert.ok(!current.prompt.includes('OFFSCREEN SECRET'));
  assert.ok(current.historicalPrompts.has(old.prompt));
  assert.equal(prepareDirectorPerformancePrompt(base,true,scene,'mara',{...clock,audioDigest:'b'.repeat(64)}).prompt,old.prompt);
  assert.ok(prepareDirectorPerformancePrompt('x'.repeat(1900),true,scene,'mara',clock).prompt.length<=2000);
});
