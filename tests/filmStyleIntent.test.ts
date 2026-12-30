import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectFilmStyleIntent, applyFilmStyle, filmStyleDraftPolicy, FILM_STYLES, sceneFilmStyles } from '../lib/filmStyleIntent.ts';
import { resolveFilmCameraMovement } from '../server/filmDirection.ts';
const cases = [
  ['Realfilm', 'live-action'], ['Fotorealistisches CGI', 'photoreal-cgi'], ['Anime-Serie', 'anime'],
  ['Zeichentrick', 'cartoon'], ['3D-Animation / CGI', '3d-cgi'], ['2D/3D-Hybrid-Animation', 'hybrid-2d-3d'],
  ['Stop-Motion', 'stop-motion'], ['Claymation', 'claymation'], ['Puppentrick', 'puppet'],
  ['Live-Action-Animation-Hybrid', 'live-action-animation'], ['Rotoskopie', 'rotoscope'],
  ['Motion Capture', 'motion-capture'], ['Dokumentarfilm', 'documentary'], ['Machinima', 'machinima'], ['Experimentalfilm', 'experimental'],
] as const;
for (const [prompt, id] of cases) test(prompt, () => assert.deepEqual(detectFilmStyleIntent('Erstelle einen ' + prompt).styles, [id]));
test('all 15 profiles are unique', () => assert.equal(new Set(FILM_STYLES.map(style => style.id)).size, 15));
test('mixed styles preserve requested order', () => assert.deepEqual(detectFilmStyleIntent('Anime, später Realfilm').styles, ['anime', 'live-action']));
test('Japanese anime inflections remain separate from rejected cartoon and 3D styles',()=>{
  for(const prompt of [
    'Hochwertige selbstgemachte japanische Animes', 'Animefilme', 'Anime-Staffeln', 'Animeserien',
    'Japanische Zeichentrickfilme','Ein eigener Anime, ohne billige 3D-Animation',
    'Kein westlicher Cartoon, sondern ein japanischer Anime',
  ])assert.deepEqual(detectFilmStyleIntent(prompt).styles,['anime'],prompt);
  assert.deepEqual(detectFilmStyleIntent('Keine hochwertigen japanischen Animes, nur Realfilm').styles,['live-action']);
  assert.deepEqual(detectFilmStyleIntent('Nicht nur Anime, auch Claymation').styles,['anime','claymation']);
  assert.deepEqual(detectFilmStyleIntent('Animeshop und Animetour').styles,[]);
});
test('simple negation and unspecified styles', () => {
  assert.deepEqual(detectFilmStyleIntent('Kein Anime, sondern Realfilm').styles, ['live-action']);
  assert.deepEqual(detectFilmStyleIntent('Eine Geschichte über einen Detektiv').styles, []);
  assert.deepEqual(detectFilmStyleIntent('Ohne fotorealistisches CGI').styles, []);
});
test('style reaches both media prompts without replacing action', () => {
  const scene = { imagePrompt: 'detective at a door', videoPrompt: 'opens door. Renderstil: Figur 2D.', durationSec: 8 };
  const intent = detectFilmStyleIntent('Anime');
  const result = applyFilmStyle(scene, intent);
  assert.match(result.imagePrompt, /anime.*detective at a door/i);
  assert.match(result.videoPrompt, /anime.*opens door/i);
  assert.doesNotMatch(result.videoPrompt, /Figur 2D/);
  assert.equal(result.durationSec, 8);
  assert.deepEqual(applyFilmStyle(result, intent), result);
  assert.equal(applyFilmStyle(scene, detectFilmStyleIntent('Anime, später Realfilm')), scene);
  assert.equal(applyFilmStyle(scene, detectFilmStyleIntent('Mystery')), scene);
});

test('recognizes indirect explicit aesthetics and German negation', () => {
  assert.deepEqual(detectFilmStyleIntent('Wie ein echter Spielfilm').styles, ['live-action']);
  assert.deepEqual(detectFilmStyleIntent('Japanischer Zeichentrickfilm').styles, ['anime']);
  assert.deepEqual(detectFilmStyleIntent('Handgezeichnete Animation').styles, ['cartoon']);
  assert.deepEqual(detectFilmStyleIntent('Animierte Knetmasse').styles, ['claymation']);
  assert.deepEqual(detectFilmStyleIntent('Nicht als Anime, sondern Realfilm').styles, ['live-action']);
});
test('mixed film assigns only a clearly recognized scene style', () => {
  const intent = detectFilmStyleIntent('Anime, später Realfilm');
  const shot = { imagePrompt: 'Anime detective', videoPrompt: 'Anime detective runs' };
  const result = applyFilmStyle(shot, intent);
  assert.ok(result.imagePrompt.startsWith(FILM_STYLES.find(s => s.id === 'anime')!.direction));
  assert.deepEqual(applyFilmStyle(result, intent), result);
  const ambiguous = { imagePrompt: 'Anime detective', videoPrompt: 'Realfilm detective runs' };
  assert.equal(applyFilmStyle(ambiguous, intent), ambiguous);
});

test('all fifteen production styles reach both media prompts and have camera fallbacks', () => {
  const allStyles = FILM_STYLES.map(style => style.id);
  const all = { version: 1 as const, styles: allStyles, direction: '' };
  const draft = { imagePrompt: 'Night train', videoPrompt: 'Train passes the signal.' };
  for (const id of allStyles) {
    const policy = filmStyleDraftPolicy(id);
    const planned = applyFilmStyle(draft, all, id);
    assert.deepEqual(sceneFilmStyles(planned), [id]);
    assert.ok(planned.videoPrompt.endsWith(draft.videoPrompt), id);
    assert.ok(planned.imagePrompt.endsWith(draft.imagePrompt), id);
    assert.equal(resolveFilmCameraMovement('unsupported', 3, policy.camera), policy.camera, id);
    assert.equal(resolveFilmCameraMovement('Statisch', 3, policy.camera), 'Statisch', id);
    assert.ok(policy.blocking && policy.narration, id);
  }
  const pair = { ...all, styles: ['anime', 'live-action'] as typeof allStyles };
  assert.equal(applyFilmStyle(draft, pair, 'claymation'), draft);
  assert.equal(applyFilmStyle(draft, pair, ['anime']), draft);
  const contradicting = { ...draft, imagePrompt: 'Anime scene' };
  assert.deepEqual(sceneFilmStyles(applyFilmStyle(contradicting, pair, 'live-action')), ['anime']);
  const ambiguous = { imagePrompt: 'Anime scene', videoPrompt: 'Live-Action character walks.' };
  assert.equal(applyFilmStyle(ambiguous, pair, 'anime'), ambiguous);
});

test('all persisted style prefixes remain identifiable without inventing motion', async () => {
  const { sceneFilmStyles } = await import('../lib/filmStyleIntent.ts');
  const { buildDirectorModelPrompt } = await import('../lib/directorModelRouter.ts');
  const directions = [FILM_STYLES.find(s => s.id === 'anime')!.direction, FILM_STYLES.find(s => s.id === 'live-action')!.direction].join(' ');
  assert.deepEqual(sceneFilmStyles({ videoPrompt: directions }), ['anime', 'live-action']);
  assert.throws(() => buildDirectorModelPrompt({ videoPrompt: directions, imagePrompt: 'detective', location: 'street' }, false, false), /Bewegungsanweisung/);
  const action = directions + ' Detective opens the door.';
  assert.ok(buildDirectorModelPrompt({ videoPrompt: action, imagePrompt: 'detective', location: 'street' }, false, false).prompt.startsWith(action));
});
test('explicit negative animation intent disables the audio route without weakening positive requirements', async () => {
  const { directorLipSyncIntent, routeDirectorClip } = await import('../lib/directorModelRouter.ts');
  const shot = { scene: { title: 'Dialogue' }, durationSec: 8, sendClipReferences: true, sendAudioReferences: true, useVoice: true, singleActorDialogue: true, hasCharacterDialogue: true, hasImage: true, hasVoiceAudio: true };
  for (const prompt of ['Nicht lippensynchron animieren.', 'Do not lip-sync this shot.', "Don't synchronize the lips.", 'Die Lippen sollen nicht zur Stimme passen.', 'Mouth movements must not match the speech.']) {
    const intent = directorLipSyncIntent(prompt);
    assert.equal(intent, 'excluded', prompt);
    assert.equal(routeDirectorClip({ ...shot, audioAnimationExcluded: intent === 'excluded' }).model, 'ltx23');
  }
  for (const prompt of ['Nicht nur lippensynchron, sondern auch realistisch.', 'Ohne Verzögerung lippensynchron animieren.', 'Nicht lippensynchron im Intro. Im Finale mit Lip-Sync.']) assert.equal(directorLipSyncIntent(prompt), 'required', prompt);
  assert.equal(directorLipSyncIntent('Die Lippen müssen nicht zur Stimme passen.'), 'optional');
  assert.equal(routeDirectorClip(shot).model, 'ltx25audio');
});
