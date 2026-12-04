import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectFilmStyleIntent, applyFilmStyle, FILM_STYLES } from '../lib/filmStyleIntent.ts';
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
