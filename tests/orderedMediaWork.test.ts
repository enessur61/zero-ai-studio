import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeOrderedMediaWork } from '../src/zero/core/orderedMediaWork.ts';
import { completeFilmVoiceovers, prepareProductionVoiceovers, narratorWorkIdentity } from '../lib/filmVoicePreparation.ts';
import { generateDirectorSceneImages } from '../server/filmDirectorProduction.ts';
import { applyVoiceCheckpoint, createVoiceCheckpoint } from '../lib/voiceCheckpoint.ts';
import { CAST_VOICE_MODEL } from '../lib/sceneSpeech.ts';
import type { FilmScene } from '../src/types/zero.ts';

const audio = (value: string) => 'data:audio/wav;base64,' + Buffer.from(value).toString('base64');
const take = (value: string) => ({ audioDataUrl: audio(value), modelUsed: 'free narrator' });
function scene(index: number, text: string, patch: Partial<FilmScene> = {}): FilmScene {
  return { id: 's' + index, index, title: 'Flur', location: 'Haus', timeOfDay: 'Nacht', durationSec: 8,
    cameraMovement: 'Statisch', characterIds: [], narrationText: text, dialogueText: '', subtitleText: text,
    soundCue: '', imagePrompt: 'Flur', videoPrompt: 'Ruhige Einstellung', status: 'Entwurf', ...patch };
}

test('executive work coordinates requests, per-slot acceptance and completed reuse even after quota stops', async () => {
  const events: string[] = [];
  const result = await executeOrderedMediaWork(['a', 'b', 'a', 'c'], {
    key: item => item,
    execute: async item => { events.push('request:' + item); if (item === 'b') throw Error('quota'); return 'result:' + item; },
    accept: (item, value, reused) => { events.push('accept:' + item + ':' + value + ':' + reused); },
    onFailure: (item, error) => { assert.match(String(error), /quota/); events.push('fail:' + item); return true; },
    onStopped: item => { events.push('skip:' + item); },
  });
  assert.deepEqual(result, { requested: 2, accepted: 2, reused: 1, stopped: true });
  assert.deepEqual(events, ['request:a', 'accept:a:result:a:false', 'request:b', 'fail:b', 'accept:a:result:a:true', 'skip:c']);
});

test('acceptance and cancellation are terminal, never converted into provider failure or another request', async () => {
  let requests = 0;
  await assert.rejects(executeOrderedMediaWork(['a', 'a', 'b'], {
    key: item => item,
    execute: async item => { requests++; return item; },
    accept: () => { throw Error('persistence failed'); },
    onFailure: () => assert.fail('not a provider failure'),
  }), /persistence failed/);
  assert.equal(requests, 1);
  const controller = new AbortController();
  await assert.rejects(executeOrderedMediaWork(['a', 'b'], {
    check: () => controller.signal.throwIfAborted(),
    execute: async item => { requests++; controller.abort(); return item; },
    accept: () => assert.fail('cancelled output cannot be accepted'),
    onFailure: () => assert.fail('cancelled'),
  }), { name: 'AbortError' });
  assert.equal(requests, 2);
});

test('existing image and voice directors execute one combined media preparation without duplicate equivalent work', async () => {
  const scenes = Array.from({ length: 8 }, (_, i) => scene(i + 1, i < 4 ? 'Hier.' : 'Dort.'));
  let images = 0, voices = 0, reviews = 0;
  const persisted = [...scenes];
  await generateDirectorSceneImages(scenes, async () => ({ imageDataUrl: 'fixture-image-' + ++images }));
  const project = { id: 'episode', status: 'Konzept' as const, scenes };
  const result = await prepareProductionVoiceovers(project, scenes, {
    requireVoiceover: true,
    voiceWorkKey: () => 'piper:restrained',
    validate: async () => { reviews++; return true; },
    generate: async current => { voices++; return take(current.narrationText); },
    saveCheckpoint: async (id, current) => {
      assert.equal(id, project.id);
      const index = persisted.findIndex(s => s.id === current.id);
      persisted[index] = applyVoiceCheckpoint(persisted[index], createVoiceCheckpoint(current));
      return true;
    },
  });
  assert.equal(images, 1); assert.equal(voices, 2); assert.equal(reviews, 2);
  assert.deepEqual(result.work, { requested: 2, accepted: 8, reused: 6, stopped: false });
  assert.equal(result.voiceoversReady, 8);
  assert.deepEqual(result.scenes.map(s => s.id), scenes.map(s => s.id));
  assert.deepEqual(persisted.map(s => s.audioDataUrl), result.scenes.map(s => s.audioDataUrl));
  assert.ok(result.scenes.every(s => s.durationSec === 8 && s.imageUrl === 'fixture-image-1'));
});

test('narration equivalence requires explicit key, validation and model provenance; directions and roles remain separate', async () => {
  const list = [scene(1, 'Hier.'), scene(2, 'Hier.'), scene(3, 'Hier.', { soundCue: 'Alarm' }),
    scene(4, 'Hier.', { dialogueText: 'Hier.' }), scene(5, 'Hier.', { speechTurns: [{ speakerId: 'narrator', text: 'Hier.' }] }),
    scene(6, 'Dort.')];
  const calls: string[] = [];
  const result = await completeFilmVoiceovers(list, {
    voiceWorkKey: s => s.soundCue || 'quiet', validate: async () => true,
    generate: async s => { calls.push(s.id); return { ...take(s.id), ...(s.speechTurns?.length && { modelUsed: CAST_VOICE_MODEL }) }; },
  });
  assert.deepEqual(calls, ['s1', 's3', 's4', 's5', 's6']);
  assert.equal(result.scenes[1].audioDataUrl, audio('s1'));
  assert.equal(result.scenes[2].audioDataUrl, audio('s3'));
  for (const options of [{}, { validate: async () => true }, { voiceWorkKey: () => 'quiet' }]) {
    let requests = 0;
    await completeFilmVoiceovers(list.slice(0, 2), { ...options, generate: async () => { requests++; return take('x'); } });
    assert.equal(requests, 2);
  }
  let legacy = 0;
  await completeFilmVoiceovers(list.slice(0, 2), { voiceWorkKey: () => 'quiet', validate: async () => true,
    generate: async () => { legacy++; return { audioDataUrl: audio('legacy') }; } });
  assert.equal(legacy, 2);
});

test('a quota error still permits a later completed take to be checkpointed, without another fresh request', async () => {
  const scenes = [scene(1, 'Hier.'), scene(2, 'Fehler.'), scene(3, 'Hier.'), scene(4, 'Neu.')];
  const saved = [...scenes], requested: string[] = [];
  await assert.rejects(prepareProductionVoiceovers({ id: 'p', status: 'Konzept', scenes }, scenes, {
    requireVoiceover: true, voiceWorkKey: () => 'piper', validate: async () => true, stopAfterError: () => true,
    generate: async current => { requested.push(current.id); if (current.id === 's2') throw Error('quota'); return take(current.narrationText); },
    saveCheckpoint: async (_id, current) => {
      const index = saved.findIndex(s => s.id === current.id);
      saved[index] = applyVoiceCheckpoint(saved[index], createVoiceCheckpoint(current));
      return true;
    },
    savePartialVoiceovers: async () => assert.fail('confirmed takes already saved'),
  }), /Fertige Aufnahmen sind gespeichert/);
  assert.deepEqual(requested, ['s1', 's2']);
  assert.deepEqual(saved.map(s => s.audioDataUrl), [audio('Hier.'), undefined, audio('Hier.'), undefined]);
});

test('a reused take needs its own successful scene checkpoint before any further work', async () => {
  const events: string[] = [];
  await assert.rejects(completeFilmVoiceovers([scene(1, 'Hier.'), scene(2, 'Hier.'), scene(3, 'Neu.')], {
    voiceWorkKey: () => 'piper', validate: async () => true,
    generate: async s => { events.push('generate:' + s.id); return take(s.narrationText); },
    checkpoint: async s => { events.push('save:' + s.id); if (s.id === 's2') throw Error('checkpoint conflict'); },
  }), /checkpoint conflict/);
  assert.deepEqual(events, ['generate:s1', 'save:s1', 'save:s2']);
});

test('failed voice validation cannot be reused and no result crosses production runs', async () => {
  let calls = 0, validations = 0;
  const options = { voiceWorkKey: () => 'quiet', validate: async () => ++validations > 1,
    generate: async () => take('call-' + ++calls) };
  const list = [scene(1, 'Hier.'), scene(2, 'Hier.'), scene(3, 'Hier.')];
  const result = await completeFilmVoiceovers(list, options);
  assert.equal(calls, 2);
  assert.deepEqual(result.scenes.map(s => s.audioDataUrl), [undefined, audio('call-2'), audio('call-2')]);
  const next = await completeFilmVoiceovers(list, options);
  assert.equal(calls, 3); assert.ok(next.scenes.every(s => s.audioDataUrl === audio('call-3')));
});

test('executive narrator selection only groups stable approved adapter and performance identity', () => {
  const stable = { automaticDevice: false, alternate: false, localRoleFallback: false };
  for (const voice of ['device', 'piper', 'local'] as const) {
    assert.equal(narratorWorkIdentity(voice, 'quiet', stable), JSON.stringify([voice, 'quiet']));
    assert.notEqual(narratorWorkIdentity(voice, 'quiet', stable), narratorWorkIdentity(voice, 'urgent', stable));
  }
  for (const voice of ['none', 'gemini', 'qwen', undefined] as const) assert.equal(narratorWorkIdentity(voice, 'quiet', stable), undefined);
  assert.equal(narratorWorkIdentity('device', 'quiet', { ...stable, automaticDevice: true }), undefined);
  assert.equal(narratorWorkIdentity('device', 'quiet', { ...stable, alternate: true }), undefined);
  assert.equal(narratorWorkIdentity('piper', 'quiet', { ...stable, localRoleFallback: true }), undefined);
});
