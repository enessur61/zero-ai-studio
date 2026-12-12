import assert from 'node:assert/strict';
import { test } from 'node:test';
import { narratorDirectionForLine, narratorDirectionForScene, narratorSceneGain } from '../lib/narratorDirection.ts';

test('individual narrator lines vary inside an urgent mystery scene', () => {
  const scene = { title: 'Alarm im Flur', soundCue: 'Regen', speechTurns: [
    { speakerId: 'narrator', text: 'Der Alarm begann.' },
    { speakerId: 'narrator', text: 'Ganz leise hörte er zu.' },
  ] };
  assert.equal(narratorDirectionForLine('Mystery', scene, scene.speechTurns[0].text), 'urgent');
  assert.equal(narratorDirectionForLine('Mystery', scene, scene.speechTurns[1].text), 'quiet');
  assert.equal(narratorDirectionForLine('Mystery', scene, 'Es tut mir leid.'), 'narrator-sad');
  assert.equal(narratorDirectionForLine('Mystery', scene, 'Wir haben es geschafft.'), 'narrator-joyful');
  assert.equal(narratorDirectionForLine('Mystery', scene, 'Er ging weiter.'), 'urgent');
  assert.equal(narratorDirectionForScene('Mystery', scene), 'urgent');
  assert.equal(narratorSceneGain('Mystery', scene), 1);
});

test('neutral narration does not inherit explicit cues from other turns', () => {
  const scene = { title: 'Flur', soundCue: '', speechTurns: [
    { speakerId: 'narrator', text: 'Plötzlich begann die Panik.' },
    { speakerId: 'narrator', text: 'Die Uhr zeigte zwei.' },
  ] };
  assert.equal(narratorDirectionForLine('Thriller', scene, scene.speechTurns[1].text), 'restrained');
  assert.equal(narratorDirectionForLine('Dokumentarfilm', scene, 'Die Uhr zeigte zwei.'), undefined);
  assert.equal(narratorDirectionForLine('Dokumentarfilm', scene, 'Ein trauriger Abschied.'), 'narrator-sad');
});

test('non-thriller narration keeps its voice identity while responding to quiet and urgent line cues', () => {
  const scene = { title: 'Alarm in der Stadt', soundCue: 'Verkehr', narrationText: 'Der Alarm begann.' };
  for (const genre of ['Dokumentarfilm', 'Drama', 'Komödie', undefined]) {
    assert.equal(narratorDirectionForLine(genre, scene, 'Ganz leise sprach sie weiter.'), 'narrator-soft');
    assert.equal(narratorDirectionForLine(genre, scene, 'Wir brauchen dringend Hilfe.'), 'narrator-urgent');
    assert.equal(narratorDirectionForScene(genre, scene), 'narrator-urgent');
  }
  assert.equal(narratorDirectionForLine('Thriller', scene, 'Ganz leise sprach sie weiter.'), 'quiet');
  assert.equal(narratorDirectionForLine('Thriller', scene, 'Wir brauchen dringend Hilfe.'), 'urgent');
});

test('new narrator cues use the existing typed server allowlist and do not attenuate mixed cast audio', async () => {
  const { NARRATOR_DIRECTIONS, isNarratorDirection } = await import('../lib/narratorDirection.ts');
  for (const direction of ['narrator-soft', 'narrator-urgent'] as const) {
    assert.ok(isNarratorDirection(direction));
    assert.match(NARRATOR_DIRECTIONS[direction].style, /Behalte die natürliche deutsche Erzählerstimme/);
    assert.doesNotMatch(NARRATOR_DIRECTIONS[direction].style, /dunkle|tiefe/i);
  }
  const scene = { title: 'Gespräch', soundCue: '', narrationText: 'Ganz leise sprach sie.' };
  assert.equal(narratorSceneGain('Drama', scene), 0.86);
  assert.equal(narratorSceneGain('Drama', { ...scene, dialogueText: 'Hallo!' }), 1);
  assert.equal(narratorSceneGain('Drama', { ...scene, speechTurns: [{ speakerId: 'narrator', text: scene.narrationText }, { speakerId: 'mara', text: 'Hallo!' }] }), 1);
});

test('one narrator passage gets a rising performance direction when tension changes explicitly', async () => {
  const { NARRATOR_DIRECTIONS, isNarratorDirection } = await import('../lib/narratorDirection.ts');
  const scene = { title: 'Flur', soundCue: '', narrationText: 'Ganz leise sprach er, doch plötzlich begann der Alarm.' };
  assert.equal(narratorDirectionForLine('Thriller', scene, scene.narrationText), 'dark-escalating');
  assert.equal(narratorDirectionForScene('Thriller', scene), 'dark-escalating');
  assert.equal(narratorDirectionForScene('Drama', scene), 'narrator-escalating');
  assert.ok(isNarratorDirection('dark-escalating'));
  assert.match(NARRATOR_DIRECTIONS['dark-escalating'].style, /Tiefe, dunkle/);
  assert.match(NARRATOR_DIRECTIONS['narrator-escalating'].style, /natürliche deutsche Erzählerstimme/);
});
test('tension release preserves quiet ending and mixed-role gain rules', () => {
  const scene = { title: 'Alarm', soundCue: '', narrationText: 'Der Alarm begann, dann sprach er ganz leise.' };
  assert.equal(narratorDirectionForScene('Mystery', scene), 'dark-release');
  assert.equal(narratorDirectionForLine('Drama', scene, scene.narrationText), 'narrator-release');
  assert.equal(narratorSceneGain('Mystery', { ...scene, dialogueText: 'Hallo' }), 1);
  assert.equal(narratorDirectionForLine('Mystery', scene, 'Der Alarm begann.'), 'urgent');
  assert.equal(narratorDirectionForLine('Mystery', scene, 'Ganz leise sprach er.'), 'quiet');
});

test('actor takes carry an explicit tension arc into voice and facial motion without changing role identity', async () => {
  const { actorDirectionForLine, actorMotionDirection, NARRATOR_DIRECTIONS, isNarratorDirection } = await import('../lib/narratorDirection.ts');
  const scene = { title: 'Alarm' };
  const rising = 'Erst ganz leise, dann laut und aufgeregt!';
  const falling = 'Zuerst dringend Hilfe rufen, anschließend ganz leise sprechen.';
  assert.equal(actorDirectionForLine(scene, rising), 'actor-escalating');
  assert.equal(actorDirectionForLine(scene, falling), 'actor-release');
  assert.equal(narratorDirectionForLine('Thriller', { ...scene, soundCue: '' }, rising), 'dark-escalating');
  assert.equal(narratorDirectionForLine('Drama', { ...scene, soundCue: '' }, falling), 'narrator-release');
  for (const direction of ['actor-escalating', 'actor-release'] as const) {
    assert.ok(isNarratorDirection(direction));
    assert.match(NARRATOR_DIRECTIONS[direction].style, /individuelle Rollenstimme/);
    assert.equal(NARRATOR_DIRECTIONS[direction].gain, 1);
    assert.ok(actorMotionDirection(direction));
  }
  assert.notEqual(actorMotionDirection('actor-escalating'), actorMotionDirection('actor-release'));
});
test('a sudden turn can be the explicit urgent cue without a second alarm keyword', () => {
  const scene = { title: 'Flur', soundCue: '' };
  assert.equal(narratorDirectionForLine('Thriller', scene, 'Ganz leise sprach sie. Plötzlich ging das Licht aus.'), 'dark-escalating');
  assert.equal(narratorDirectionForLine('Drama', scene, 'Ganz leise sprach sie. Plötzlich ging das Licht aus.'), 'narrator-escalating');
});
test('quiet sudden reactions stay quiet and reported facts do not become urgent actor cues', async () => {
  const { actorDirectionForLine } = await import('../lib/narratorDirection.ts');
  const scene = { title: 'Flur', soundCue: '' };
  assert.equal(actorDirectionForLine(scene, 'Laut Polizei war die Straße frei.'), undefined);
  assert.equal(actorDirectionForLine(scene, 'Erst laut rufen, plötzlich ganz leise sprechen.'), 'actor-release');
  assert.equal(narratorDirectionForScene('Drama', { ...scene, speechTurns: [{ speakerId: 'narrator', text: 'Der Alarm begann.' }, { speakerId: 'narrator', text: 'Dann sprach sie leise.' }] }), 'narrator-urgent');
});

import { roleSynthesisDirection } from '../lib/narratorDirection.ts';
test('new role performance contract honors authored direction; old draft and pending provider identities retain inferred direction', () => {
  assert.equal(roleSynthesisDirection(1, 'actor-quiet', 'actor-urgent'), 'actor-quiet');
  assert.equal(roleSynthesisDirection(1, undefined, 'actor-urgent'), 'actor-urgent');
  assert.equal(roleSynthesisDirection(undefined, 'actor-quiet', 'actor-urgent'), 'actor-urgent');
  assert.equal(roleSynthesisDirection(2, 'actor-quiet', undefined), undefined);
});
