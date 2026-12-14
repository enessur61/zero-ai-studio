import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkZeroGpuAvailability } from '../lib/zeroGpuVideo.ts';
import { ZeroGpuProductionPausedError } from '../lib/zeroGpuDiagnostics.ts';
import { buildDirectorModelPrompt, directorLipSyncIntent, directorSceneLipSyncIntents, newDirectorFilmLipSyncIntents, mayUseSeparateDialogueTrack, resolveDirectorAudioContract, routeDirectorClip, DIRECTOR_CLIP_CAPABILITIES } from '../lib/directorModelRouter.ts';
import { applyFilmStyle, detectFilmStyleIntent, FILM_STYLES, sceneFilmStyles, sameSceneFilmStyle } from '../lib/filmStyleIntent.ts';
import { applyDirectorCameraDirection } from '../lib/directorMotionPrompt.ts';

const base = { scene: { title: 'Shot', imagePrompt: 'detective', videoPrompt: 'runs' }, durationSec: 8,
  sendClipReferences: false, sendAudioReferences: false, useVoice: true, singleActorDialogue: false,
  hasCharacterDialogue: false, hasImage: false, hasVoiceAudio: false };

test('new strict drafts store camera direction in the signed motion sent to the neural adapter', () => {
  const action = 'The detective closes the door.';
  const directions = [
    ['Statisch', /holds its framing/], ['Langsamer Zoom-In', /slowly zooms in/],
    ['Sanfter Zoom-Out', /gently zooms out/], ['Schwenk Links', /pans smoothly left/],
    ['Schwenk Rechts', /pans smoothly right/], ['Vertikaler Tilt', /tilts smoothly/],
  ] as const;
  for (const [camera, expected] of directions) {
    const videoPrompt = applyDirectorCameraDirection(action, camera);
    assert.ok(videoPrompt.startsWith(action));
    assert.match(buildDirectorModelPrompt({ ...base.scene, videoPrompt, location: 'station' }, true, true).prompt, expected);
    assert.equal(applyDirectorCameraDirection(videoPrompt, camera), videoPrompt);
  }
  const authored = 'The detective closes the door. The camera pans left.';
  assert.equal(applyDirectorCameraDirection(authored, 'Schwenk Rechts'), authored);
  const long = 'The detective closes the door. '.repeat(62).trimEnd();
  assert.equal(applyDirectorCameraDirection(long, 'Schwenk Links'), long);
  const styleOnly = FILM_STYLES.find(style => style.id === 'cartoon')!.direction;
  assert.equal(applyDirectorCameraDirection(styleOnly, 'Statisch'), styleOnly);
  assert.throws(() => buildDirectorModelPrompt({ ...base.scene, videoPrompt: styleOnly, location: '' }, false, false), /Bewegungsanweisung/);
});
for (const style of FILM_STYLES) test(`routes ${style.id} aesthetic without claiming native workflow or live availability`, () => {
  const scene = applyFilmStyle(base.scene, { version: 1, styles: [style.id], direction: style.direction });
  assert.deepEqual(routeDirectorClip({ ...base, scene }), { model: 'ltx23', styles: [style.id] });
  assert.equal(DIRECTOR_CLIP_CAPABILITIES.ltx23.availability, 'runtime-check-required');
});
test('one authorized visible speaker uses the audio adapter without a silent fallback', () => {
  const shot = { ...base, sendClipReferences: true, sendAudioReferences: true, singleActorDialogue: true,
    hasCharacterDialogue: true, hasImage: true, hasVoiceAudio: true };
  assert.equal(routeDirectorClip(shot).model, 'ltx25audio');
  assert.throws(() => routeDirectorClip({ ...shot, hasImage: false }), /Bildreferenz/);
  assert.throws(() => routeDirectorClip({ ...shot, hasVoiceAudio: false }), /Sprecheraufnahme/);
  for (const consent of [{ sendClipReferences: false }, { sendAudioReferences: false }, { useVoice: false }]) {
    assert.equal(routeDirectorClip({ ...shot, ...consent }).model, 'ltx23');
  }
  const mixed = routeDirectorClip({ ...shot, singleActorDialogue: false });
  assert.equal(mixed.model, 'ltx23');
  assert.match(mixed.warning ?? '', /Lippensynchronisation ist unbestätigt/);
});
test('invalid clip timing is rejected before any external work', () => {
  for (const durationSec of [NaN, Infinity, 0, 0.99, 10.01, 1200]) assert.throws(() => routeDirectorClip({ ...base, durationSec }), /Produktionsdauer/);
  assert.equal(routeDirectorClip({ ...base, durationSec: 10 }).model, 'ltx23');
});
test('canonical directions are not confused with other styles inside their own wording', () => {
  for (const style of FILM_STYLES) {
    const scene = { imagePrompt: style.direction + ' detective', videoPrompt: style.direction + ' walks' };
    assert.deepEqual(sceneFilmStyles(scene), [style.id]);
  }
});
test('style change blocks a continuation reference while legacy shots remain compatible', () => {
  const anime = applyFilmStyle(base.scene, detectFilmStyleIntent('Anime'));
  const real = applyFilmStyle(base.scene, detectFilmStyleIntent('Realfilm'));
  assert.equal(sameSceneFilmStyle(anime, real), false);
  assert.equal(sameSceneFilmStyle(anime, base.scene), false);
  assert.equal(sameSceneFilmStyle(anime, anime), true);
  assert.equal(sameSceneFilmStyle({}, {}), true);
});
test('short prompts preserve existing provider request ordering and remove legacy render hint', () => {
  const scene = { videoPrompt: 'runs. Renderstil: Figur 2D.', imagePrompt: 'detective', location: 'street' };
  assert.deepEqual(buildDirectorModelPrompt(scene, false, false), { prompt: 'runs. . detective. street' });
  assert.match(buildDirectorModelPrompt(scene, true, true).prompt, /^Continue the reference frame naturally/);
});
test('quality preflight preserves motion and flags truncated supplementary context', () => {
  const scene = { videoPrompt: 'run '.repeat(400), imagePrompt: 'image '.repeat(600), location: 'street' };
  const built = buildDirectorModelPrompt(scene, true, false);
  assert.ok(built.prompt.includes(scene.videoPrompt.trim()));
  assert.ok(built.prompt.length <= 2000);
  assert.match(built.warning ?? '', /gekürzt/);
  assert.throws(() => buildDirectorModelPrompt({ ...scene, videoPrompt: 'x'.repeat(2001) }, false, false), /Keine automatische Kürzung/);
  assert.throws(() => buildDirectorModelPrompt({ ...scene, videoPrompt: 'Renderstil: Figur 2D.' }, false, false), /Bewegungsanweisung/);
});

test('style direction alone is not a movement instruction', () => {
  const styled = applyFilmStyle({ videoPrompt: '', imagePrompt: 'detective', location: 'street' }, detectFilmStyleIntent('Anime'));
  assert.deepEqual(applyFilmStyle(styled, detectFilmStyleIntent('Anime')), styled);
  assert.throws(() => buildDirectorModelPrompt(styled, false, false), /Bewegungsanweisung/);
});
test('style decoration does not silently truncate authored scene direction', () => {
  const scene = { videoPrompt: 'run '.repeat(600) + 'jump', imagePrompt: 'detective', location: 'street' };
  const styled = applyFilmStyle(scene, detectFilmStyleIntent('Anime'));
  assert.ok(styled.videoPrompt.endsWith(scene.videoPrompt));
  assert.throws(() => buildDirectorModelPrompt(styled, false, false), /Keine automatische Kürzung/);
});

test('optional audio may use separate dialogue only on a known metadata incompatibility', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    calls.push(String(init?.method ?? 'GET'));
    assert.match(String(url), /\/runtime$/);
    return Response.json({ stage: 'SLEEPING' });
  };
  const check = () => checkZeroGpuAvailability('ltx25audio', undefined, fetcher);
  assert.equal(await resolveDirectorAudioContract(check, mayUseSeparateDialogueTrack('Dialog mit warmer Stimme')), 'separate-track');
  await assert.rejects(resolveDirectorAudioContract(check, mayUseSeparateDialogueTrack('mit präziser Lippensynchronisation')), /Kein Auftrag gestartet/);
  assert.deepEqual(calls, ['GET', 'GET']);
  assert.equal(mayUseSeparateDialogueTrack('Dialog ohne automatische Lippensynchronisation'), true);
  assert.equal(await resolveDirectorAudioContract(async () => {}, true), 'audio');
});

test('quota, uncertain network status and aborted preflight do not select a replacement', async () => {
  const quota = new ZeroGpuProductionPausedError('Kontingent erschöpft', 'quota');
  const network = new Error('Zugriff unklar');
  for (const error of [quota, network]) {
    await assert.rejects(resolveDirectorAudioContract(async () => { throw error; }, true), candidate => candidate === error);
  }
  await assert.rejects(resolveDirectorAudioContract(
    () => checkZeroGpuAvailability('ltx25audio', undefined, async () => new Response(null, { status: 429 })), true,
  ), /429/);
  const controller = new AbortController();
  controller.abort();
  let called = false;
  await assert.rejects(resolveDirectorAudioContract(async () => { called = true; }, true, controller.signal), { name: 'AbortError' });
  assert.equal(called, false);
});

test('explicit mouth-to-dialogue synchronization locks the audio route', () => {
  for (const prompt of [
    'Synchronisiere die Lippen mit dem Dialog.',
    'Synchronize mouth movements with the dialogue.',
    'Die Mundbewegungen müssen zum gesprochenen Dialog passen.',
    'Ohne Verzögerung lippensynchron animieren.',
    'Without latency lip-sync the shot.',
  ]) assert.equal(mayUseSeparateDialogueTrack(prompt), false, prompt);
});

test('direct lip sync exclusions permit a separate dialogue track', () => {
  for (const prompt of [
    'Dialog ohne automatische Lippensynchronisation',
    'Dialog ohne Lippensynchronisation.',
    'No precise lip-sync.',
  ]) assert.equal(mayUseSeparateDialogueTrack(prompt), true, prompt);
  assert.equal(mayUseSeparateDialogueTrack('Ohne Lippensynchronisation im Intro. Im Finale mit Lip-Sync.'), false);
});

test('natural language lip-to-voice requirements prevent an optional separate-track downgrade', async () => {
  for (const prompt of [
    'Die Lippen sollen zur Stimme passen.',
    'Lippenbewegungen müssen mit dem Audio übereinstimmen.',
    'Die Mundbewegungen sollen mit der Stimme synchron sein.',
    'Make the lips match the speech.',
    'Mouth movements must align with the spoken dialogue.',
    'Lip movements should exactly follow the voice.',
  ]) {
    assert.equal(mayUseSeparateDialogueTrack(prompt), false, prompt);
    await assert.rejects(resolveDirectorAudioContract(
      () => checkZeroGpuAvailability('ltx25audio', undefined, async () => Response.json({ stage: 'SLEEPING' })),
      mayUseSeparateDialogueTrack(prompt),
    ), /Kein Auftrag gestartet/);
  }
  assert.equal(mayUseSeparateDialogueTrack('Die Lippen müssen nicht zur Stimme passen.'), true);
  assert.equal(mayUseSeparateDialogueTrack('No lips should match the speech.'), true);
  assert.equal(mayUseSeparateDialogueTrack('Eine warme Erzählerstimme, ruhige Kamerabewegung.'), true);
});
test('contradictory speaker classification cannot enable an audio-driven clip', () => {
  assert.throws(() => routeDirectorClip({ ...base, sendClipReferences: true, sendAudioReferences: true,
    singleActorDialogue: true, hasCharacterDialogue: false, hasImage: true, hasVoiceAudio: true }), /Sprecherzuordnung/);
});

test('an explicit audio animation exclusion routes a consented single-speaker shot without sending voice', () => {
  const shot = { ...base, sendClipReferences: true, sendAudioReferences: true,
    singleActorDialogue: true, hasCharacterDialogue: true, hasImage: true, hasVoiceAudio: true };
  const lipSync = directorLipSyncIntent('Dialog ohne automatische Lippensynchronisation');
  assert.equal(lipSync, 'excluded');
  assert.equal(routeDirectorClip({ ...shot, audioAnimationExcluded: lipSync === 'excluded' }).model, 'ltx23');
  assert.equal(directorLipSyncIntent('Ohne Lippensynchronisation im Intro. Im Finale mit Lip-Sync.'), 'required');
  assert.equal(routeDirectorClip(shot).model, 'ltx25audio');
});

test('negative animation controls avoid sending dialogue to the audio adapter', () => {
  for (const idea of ['Lippensynchronisation bitte deaktivieren', 'Lippen nicht synchronisieren', 'Disable lip sync', 'Lip-Sync aus']) {
    const intent = directorLipSyncIntent(idea);
    assert.equal(intent, 'excluded');
    assert.equal(routeDirectorClip({...base, sendAudioReferences:true, sendClipReferences:true, hasImage:true,
      hasVoiceAudio:true, singleActorDialogue:true, hasCharacterDialogue:true, audioAnimationExcluded:intent==='excluded'}).model,'ltx23');
  }
  assert.equal(directorLipSyncIntent('Lip-Sync aus im Intro. Lippen synchron zur Stimme im Finale.'),'required');
});


test('new numbered direction overrides film default per scene without changing historical projects', () => {
  const idea = 'Film mit Lip-Sync.\nSzene 1: ohne Lip-Sync.\nSzene 2: Dialog.';
  assert.deepEqual(directorSceneLipSyncIntents(idea, 2, 1), ['excluded','required']);
  assert.deepEqual(directorSceneLipSyncIntents(idea, 2), ['required','required']);
  assert.deepEqual(newDirectorFilmLipSyncIntents('Szene 1: keine Lippenanimation.\nSzene 2: Dialog.'), ['excluded','optional']);
  assert.deepEqual(newDirectorFilmLipSyncIntents('Szene 1: Elias sagt: "Kein Lip-Sync."\nSzene 2: Dialog.\nMit Lip-Sync.'), ['required','required']);
});
test('conflicting unscoped instructions and mismatched numbered plans fail closed', () => {
  const conflict = 'Ohne Lippensynchronisation im Intro. Im Finale mit Lip-Sync.';
  assert.equal(directorLipSyncIntent(conflict), 'required');
  assert.throws(() => directorSceneLipSyncIntents(conflict, 2, 1));
  assert.throws(() => directorSceneLipSyncIntents('Szene 1: keine Lippenanimation.\nSzene 2: Dialog.', 3, 1));
  assert.throws(() => directorSceneLipSyncIntents(undefined, 2, 1));
  assert.throws(() => directorSceneLipSyncIntents('Dialog', 2, 2 as 1));
});
