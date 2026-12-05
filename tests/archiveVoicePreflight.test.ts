import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completeFilmVoiceovers } from '../lib/filmVoicePreparation.ts';
import type { FilmScene } from '../src/types/zero.ts';
const wav = 'data:audio/wav;base64,YQ==';
const scene = (index: number, audioDataUrl?: string): FilmScene => ({
  id: `s${index}`, index, title: `Szene ${index}`, location: 'Ort', timeOfDay: 'Tag', durationSec: 20,
  cameraMovement: 'Statisch', characterIds: [], narrationText: `Text ${index}`, dialogueText: '', subtitleText: `Text ${index}`,
  soundCue: '', imagePrompt: `Bild ${index}`, videoPrompt: '', status: 'Entwurf', audioDataUrl,
});
test('unreachable later archived take blocks all new synthesis before any quota is spent', async () => {
  const calls: string[] = [];
  await assert.rejects(completeFilmVoiceovers([scene(1), scene(2, wav), scene(3, '/api/projects/voice.wav')], {
    validate: async url => { calls.push(url); if (url !== wav) throw Error('Archiv nicht erreichbar'); return true; },
    generate: async () => assert.fail('No synthesis before archive validation is complete'),
  }), /Archiv nicht erreichbar/);
  assert.deepEqual(calls, [wav, '/api/projects/voice.wav']);
});

test('early provider failure cannot mark a later invalid recording ready', async () => {
  const damaged = 'data:audio/wav;base64,AA==';
  const input = [scene(1), scene(2, damaged), scene(3, wav)];
  const result = await completeFilmVoiceovers(input, {
    validate: async url => url === wav,
    generate: async () => { throw Error('offline'); },
    stopAfterError: () => true,
  });
  assert.equal(result.voiceoversReady, 1);
  assert.equal(result.scenes[1].audioDataUrl, undefined);
  assert.equal(result.scenes[2].audioDataUrl, wav);
  assert.equal(input[1].audioDataUrl, damaged);
});

test('read-only archive validation does not return a silent take as ready', async () => {
  const result = await completeFilmVoiceovers([scene(1, wav)], { validate: async () => false });
  assert.equal(result.voiceoversReady, 0);
  assert.equal(result.scenes[0].audioDataUrl, undefined);
});
