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
