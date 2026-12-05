import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completeFilmVoiceovers } from '../lib/filmVoicePreparation.ts';
import { assignMatchingProjectMedia } from '../lib/productionMedia.ts';
import type { FilmScene } from '../src/types/zero.ts';
const wav = 'data:audio/wav;base64,YQ==';
const scene = (index: number, audioDataUrl?: string): FilmScene => ({
  id: `s${index}`, index, title: `Szene ${index}`, location: 'Ort', timeOfDay: 'Tag', durationSec: 20,
  cameraMovement: 'Statisch', characterIds: [], narrationText: `Text ${index}`, dialogueText: '', subtitleText: `Text ${index}`,
  soundCue: '', imagePrompt: `Bild ${index}`, videoPrompt: '', status: 'Entwurf', audioDataUrl,
});
test('existing and uniquely matched recordings avoid redundant synthesis', async () => {
  const input = [scene(1, wav), scene(2), scene(3)];
  const assigned = assignMatchingProjectMedia(input, [{ type: 'audio', sourceText: 'Text 2', url: wav }, { type: 'image', sourceText: 'Bild 2', url: 'data:image/png;base64,YQ==' }]);
  const called: number[] = [];
  const result = await completeFilmVoiceovers(assigned.scenes, { generate: async s => { called.push(s.index); return { audioDataUrl: wav }; } });
  assert.deepEqual(called, [3]);
  assert.equal(result.voiceoversReady, 3);
  assert.equal(result.scenes[1].imageUrl, 'data:image/png;base64,YQ==');
  assert.equal(input[1].audioDataUrl, undefined);
  assert.deepEqual(result.scenes.map(s => s.id), input.map(s => s.id));
});
test('all pre-existing audio and no-provider mode retain recordings', async () => {
  const input = [scene(1, wav), scene(2, wav)];
  const a = await completeFilmVoiceovers(input, { generate: async () => { throw Error('unexpected synthesis'); } });
  assert.equal(a.voiceoversReady, 2);
  assert.deepEqual(a.warnings, []);
  const b = await completeFilmVoiceovers(input, {});
  assert.equal(b.voiceoversReady, 2);
  assert.ok(b.warnings[0].includes('Vorhandene Aufnahmen'));
});
test('provider failure preserves later existing recordings and stops further calls', async () => {
  const called: number[] = [];
  const result = await completeFilmVoiceovers([scene(1), scene(2, wav), scene(3)], {
    generate: async s => { called.push(s.index); throw Error('offline'); }, stopAfterError: () => true,
  });
  assert.deepEqual(called, [1]);
  assert.equal(result.voiceoversReady, 1);
  assert.equal(result.scenes[1].audioDataUrl, wav);
  assert.ok(result.warnings.some(w => w.includes('offline')));
});
test('bad response and missing text leave optional scenes silent', async () => {
  const result = await completeFilmVoiceovers([{ ...scene(1), narrationText: '' }, scene(2)], { generate: async () => ({ audioDataUrl: 'https://invalid.example' }) });
  assert.equal(result.voiceoversReady, 0);
  assert.ok(result.warnings.some(w => w.includes('kein Sprechertext')));
  assert.ok(result.warnings.some(w => w.includes('gültige Audio-Data-URL')));
});
test('abort during synthesis never produces a completed preparation', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(completeFilmVoiceovers([scene(1), scene(2)], { signal: controller.signal, generate: async (_s, signal) => {
    assert.equal(signal, controller.signal); calls++; controller.abort(); return { audioDataUrl: wav };
  } }), { name: 'AbortError' });
  assert.equal(calls, 1);
});
test('provider AbortError is terminal even without an aborted external signal', async () => {
  await assert.rejects(completeFilmVoiceovers([scene(1)], { generate: async () => { throw new DOMException('cancelled', 'AbortError'); } }), { name: 'AbortError' });
});

test('only bad archived audio is replaced, and a silent replacement is rejected', async () => {
  const damaged = 'data:audio/wav;base64,AA==';
  const checked: string[] = [];
  const generated: number[] = [];
  const input = [scene(1, wav), scene(2, damaged), scene(3)];
  const result = await completeFilmVoiceovers(input, {
    validate: async url => { checked.push(url); return url === wav; },
    generate: async current => {
      generated.push(current.index);
      return { audioDataUrl: current.index === 2 ? wav : damaged };
    },
  });
  assert.deepEqual(generated, [2, 3]);
  assert.deepEqual(checked, [wav, damaged, wav, damaged]);
  assert.equal(result.voiceoversReady, 2);
  assert.equal(result.scenes[1].audioDataUrl, wav);
  assert.equal(result.scenes[2].audioDataUrl, undefined);
  assert.equal(input[1].audioDataUrl, damaged);
});

test('temporary archive access failure never triggers another provider call', async () => {
  await assert.rejects(completeFilmVoiceovers([scene(1, '/api/projects/voice.wav')], {
    validate: async () => { throw Error('Archiv nicht erreichbar'); },
    generate: async () => assert.fail('Ein Erreichbarkeitsfehler ist kein beschädigter Take.'),
  }), /Archiv nicht erreichbar/);
});

test('rejected voice is removed from the scene passed to the generator', async () => {
  const damaged = { ...scene(1, wav), voiceover: { modelId: 'old', sourceText: 'Text 1' } };
  let validations = 0;
  const result = await completeFilmVoiceovers([damaged], {
    validate: async () => ++validations > 1,
    generate: async current => {
      assert.equal(current.audioDataUrl, undefined);
      assert.equal(current.voiceover, undefined);
      return { audioDataUrl: wav, modelUsed: 'new' };
    },
  });
  assert.equal(result.scenes[0].voiceover?.modelId, 'new');
  assert.equal(damaged.voiceover.modelId, 'old');
});

test('malformed provider audio is never sent to validation or stored in a checkpoint', async () => {
  const malformed = ['data:audio/wav;base64,', 'data:audio/wav;base64,==AA',
    'data:audio/wav;base64,AAA', 'data:audio/wav;base64,AA==\n', 'data:audio/wav,plain text'];
  const recordings = [...malformed, wav];
  const checked: string[] = [];
  const saved: number[] = [];
  const result = await completeFilmVoiceovers(recordings.map((_, index) => scene(index + 1)), {
    generate: async current => ({ audioDataUrl: recordings[current.index - 1], modelUsed: 'free voice' }),
    validate: async url => { checked.push(url); return true; },
    checkpoint: async current => { saved.push(current.index); },
  });
  assert.deepEqual(checked, [wav]);
  assert.deepEqual(saved, [recordings.length]);
  assert.equal(result.voiceoversReady, 1);
  assert.equal(result.warnings.filter(warning => warning.includes('gültige Audio-Data-URL')).length, malformed.length);
});
