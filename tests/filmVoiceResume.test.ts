import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completeFilmVoiceovers, prepareProductionVoiceovers } from '../lib/filmVoicePreparation.ts';
import { applyVoiceCheckpoint, createVoiceCheckpoint } from '../lib/voiceCheckpoint.ts';
import { CAST_VOICE_MODEL } from '../lib/sceneSpeech.ts';
import type { CastTimeline } from '../lib/castTimeline.mjs';
import type { FilmScene } from '../src/types/zero.ts';
const wav = 'data:audio/wav;base64,YQ==';
const bad = 'data:audio/wav;base64,AA==';
function scene(index: number, url?: string, provenance = true): FilmScene {
  return { id: `s${index}`, index, title: `Scene ${index}`, location: 'Ort', timeOfDay: 'Tag', durationSec: 8,
    cameraMovement: 'Statisch', characterIds: [], narrationText: `Text ${index}`, dialogueText: '', subtitleText: `Text ${index}`,
    soundCue: '', imagePrompt: '', videoPrompt: '', status: 'Entwurf', audioDataUrl: url,
    voiceover: url && provenance ? { modelId: 'free voice', sourceText: `Text ${index}` } : undefined };
}

test('newly assigned verified archive takes are saved before synthesis and survive a later abort', async () => {
  const saved = [scene(1), scene(2, wav), scene(3), scene(4)];
  const input = [scene(1, wav), saved[1], scene(3, wav), saved[3]];
  const empty = new Set(saved.filter(s => !s.audioDataUrl).map(s => s.id));
  const controller = new AbortController();
  const calls: string[] = [];
  await assert.rejects(completeFilmVoiceovers(input, {
    signal: controller.signal,
    validate: async () => { calls.push('validate'); return true; },
    checkpointExisting: s => empty.has(s.id),
    checkpoint: async s => { calls.push(`save:${s.id}`); const i = saved.findIndex(p => p.id === s.id); saved[i] = applyVoiceCheckpoint(saved[i], createVoiceCheckpoint(s)); },
    generate: async s => { calls.push(`generate:${s.id}`); controller.abort(); return { audioDataUrl: wav, modelUsed: 'free voice' }; },
  }), { name: 'AbortError' });
  assert.deepEqual(calls, ['validate', 'validate', 'validate', 'save:s1', 'save:s3', 'generate:s4']);
  assert.equal(saved[0].audioDataUrl, wav); assert.equal(saved[2].audioDataUrl, wav);
  const missing: string[] = [];
  const result = await completeFilmVoiceovers(saved, { generate: async s => { missing.push(s.id); return { audioDataUrl: wav, modelUsed: 'free voice' }; } });
  assert.deepEqual(missing, ['s4']); assert.equal(result.voiceoversReady, 4);
});

test('unconfirmed checkpoint is terminal before any synthesis', async () => {
  await assert.rejects(completeFilmVoiceovers([scene(1, wav), scene(2)], {
    validate: async () => true, checkpointExisting: () => true,
    checkpoint: async () => { throw Error('version conflict'); },
    generate: async () => assert.fail('no provider calls after persistence error'),
  }), /version conflict/);
});

test('archive access failure is terminal before any checkpoint or provider call', async () => {
  let validations = 0;
  await assert.rejects(completeFilmVoiceovers([scene(1, wav), scene(2, wav), scene(3)], {
    validate: async () => { if (++validations === 2) throw Error('archive unavailable'); return true; },
    checkpointExisting: () => true, checkpoint: async () => assert.fail('all existing validation must finish first'),
    generate: async () => assert.fail('no provider call'),
  }), /archive unavailable/);
});

test('legacy, damaged and non-inline takes do not receive early checkpoints', async () => {
  const saved: string[] = [];
  const result = await completeFilmVoiceovers([scene(1, wav, false), scene(2, bad), scene(3, '/api/projects/a/audio'), scene(4, wav)], {
    validate: async url => url !== bad,
    checkpointExisting: () => true, checkpoint: async s => { saved.push(s.id); },
  });
  assert.deepEqual(saved, ['s4']); assert.equal(result.voiceoversReady, 3);
  assert.equal(result.scenes[1].audioDataUrl, undefined);
});

test('no validation or no explicit eligibility means no early checkpoint', async () => {
  for (const options of [{ checkpointExisting: () => true }, { validate: async () => true }]) {
    const result = await completeFilmVoiceovers([scene(1, wav)], { ...options, checkpoint: async () => assert.fail('no early checkpoint') });
    assert.equal(result.voiceoversReady, 1);
  }
});


// Real coordinator shared by the production pipeline; audio and persistence
// are controlled fixtures, not a live provider or MP4 encoder.
const project = (scenes: FilmScene[]) => ({ id: 'episode', status: 'Konzept' as const, scenes });
test('confirmed early checkpoints avoid a redundant full partial-project save', async () => {
  const original = project([scene(1), scene(2), scene(3)]);
  const durable = [...original.scenes];
  const events: string[] = [];
  await assert.rejects(prepareProductionVoiceovers(original, [scene(1, wav), original.scenes[1], original.scenes[2]], {
    requireVoiceover: true, validate: async () => true,
    saveCheckpoint: async (id, current) => {
      assert.equal(id, original.id); events.push(`save:${current.id}`);
      const i = durable.findIndex(s => s.id === current.id);
      durable[i] = applyVoiceCheckpoint(durable[i], createVoiceCheckpoint(current)); return true;
    },
    generate: async current => {
      events.push(`generate:${current.id}`);
      if (current.index === 3) throw Error('provider offline');
      return { audioDataUrl: wav, modelUsed: 'free voice' };
    },
    savePartialVoiceovers: async () => assert.fail('already confirmed, no whole-project write'),
  }), /Fertige Aufnahmen sind gespeichert/);
  assert.deepEqual(events, ['save:s1', 'generate:s2', 'save:s2', 'generate:s3']);
  assert.equal(durable[0].audioDataUrl, wav); assert.equal(durable[1].audioDataUrl, wav);
  const requested: string[] = [];
  const resumed = await prepareProductionVoiceovers(project(durable), durable, {
    requireVoiceover: true, validate: async () => true,
    generate: async current => { requested.push(current.id); return { audioDataUrl: wav, modelUsed: 'free voice' }; },
  });
  assert.deepEqual(requested, ['s3']); assert.equal(resumed.voiceoversReady, 3);
});

test('legacy or skipped checkpoint requires the existing whole-project save', async () => {
  for (const confirmation of [undefined, false]) {
    const original = project([scene(1), scene(2, bad), scene(3)]);
    let writes = 0;
    await assert.rejects(prepareProductionVoiceovers(original, [scene(1, wav), original.scenes[1], original.scenes[2]], {
      requireVoiceover: true, validate: async url => url !== bad,
      saveCheckpoint: async () => confirmation,
      generate: async current => { if (current.index === 3) throw Error('offline'); return { audioDataUrl: wav, modelUsed: 'free voice' }; },
      savePartialVoiceovers: async (id, scenes) => { writes++; assert.equal(id, original.id); assert.deepEqual(scenes.map(s => s.audioDataUrl), [wav, wav, undefined]); },
    }), /Fertige Aufnahmen sind gespeichert/);
    assert.equal(writes, 1);
  }
});

test('no false persistence claim if fallback unavailable or unsuccessful', async () => {
  const original = project([scene(1), scene(2)]);
  const base = { requireVoiceover: true, validate: async () => true,
    saveCheckpoint: async () => undefined, generate: async () => { throw Error('offline'); } };
  await assert.rejects(prepareProductionVoiceovers(original, [scene(1, wav), scene(2)], base), error => error instanceof Error && !error.message.includes('sind gespeichert'));
  await assert.rejects(prepareProductionVoiceovers(original, [scene(1, wav), scene(2)], { ...base, savePartialVoiceovers: async () => { throw Error('conflict'); } }), /konnten nicht im Projekt gesichert werden/);
});

test('read-only alternative cut does not persist or claim saved audio', async () => {
  const original = project([scene(1), scene(2)]);
  await assert.rejects(prepareProductionVoiceovers(original, [scene(1, wav), scene(2)], {
    preserveProject: true, requireVoiceover: true, validate: async () => true,
    saveCheckpoint: async () => assert.fail('read only'), savePartialVoiceovers: async () => assert.fail('read only'),
    generate: async () => { throw Error('offline'); },
  }), error => error instanceof Error && !error.message.includes('sind gespeichert'));
});

test('saved exported cut and occupied slots never receive early checkpoint', async () => {
  const original = { ...project([scene(1), scene(2, bad)]), status: 'Exportiert' as const };
  const result = await prepareProductionVoiceovers(original, [scene(1, wav), scene(2, wav)], {
    validate: async () => true, saveCheckpoint: async () => assert.fail('not an empty writable slot'),
  });
  assert.equal(result.voiceoversReady, 2);
});

const castTurns = [{ speakerId: 'narrator', text: 'Es regnet.' }, { speakerId: 'mara', text: 'Wer ist da?' }];
const castTiming: CastTimeline = { version: 1, sampleRate: 8000, totalSamples: 2880, audioDigest: 'a'.repeat(64),
  spans: [{ speakerId: 'narrator', startSample: 0, endSample: 800 }, { speakerId: 'mara', startSample: 2080, endSample: 2880 }] };
const castScene = (index: number): FilmScene => ({ ...scene(index), narrationText: '', dialogueText: 'Es regnet. Wer ist da?',
  speechTurns: castTurns, characterIds: ['mara'] });

test('new malformed cast timing is terminal before checkpoint or later synthesis', async () => {
  const original = project([castScene(1), castScene(2)]);
  const events: string[] = [];
  await assert.rejects(prepareProductionVoiceovers(original, original.scenes, {
    requireVoiceover: true, validate: async () => true,
    generate: async current => {
      events.push(`generate:${current.id}`);
      return { audioDataUrl: wav, modelUsed: CAST_VOICE_MODEL,
        castTimeline: current.index === 1 ? { ...castTiming, totalSamples: 2881 } : castTiming };
    },
    saveCheckpoint: async (_id, current) => {
      events.push(`save:${current.id}`);
      applyVoiceCheckpoint(original.scenes[current.index - 1], createVoiceCheckpoint(current));
      return true;
    },
    stopAfterError: () => { events.push('provider-failure'); return false; },
    savePartialVoiceovers: async () => { events.push('partial-save'); },
  }), /Ungültige Sprecher-Zeitdaten/);
  assert.deepEqual(events, ['generate:s1']);
  assert.ok(original.scenes.every(current => !current.audioDataUrl && !current.voiceover));
});

test('valid cast timing and legacy absence retain durable preparation and resume', async () => {
  const original = project([castScene(1), castScene(2)]);
  let durable = [...original.scenes];
  const result = await prepareProductionVoiceovers(original, original.scenes, {
    requireVoiceover: true, validate: async () => true,
    generate: async current => ({ audioDataUrl: wav, modelUsed: CAST_VOICE_MODEL,
      ...(current.index === 1 ? { castTimeline: castTiming } : {}) }),
    saveCheckpoint: async (_id, current) => {
      durable = durable.map(saved => saved.id === current.id ? applyVoiceCheckpoint(saved, createVoiceCheckpoint(current)) : saved);
      return true;
    },
  });
  assert.equal(result.voiceoversReady, 2);
  assert.deepEqual(durable[0].voiceover?.castTimeline, castTiming);
  assert.equal(durable[1].voiceover?.castTimeline, undefined);
  const resumed = await prepareProductionVoiceovers(project(durable), durable, {
    requireVoiceover: true, validate: async () => true,
    generate: async () => assert.fail('confirmed cast recordings must not be synthesized again'),
  });
  assert.equal(resumed.voiceoversReady, 2);
  assert.deepEqual(resumed.work, { requested: 0, accepted: 0, reused: 0, stopped: false });
});

test('verified snapshot-backed archive replacement is checkpointed before later synthesis aborts', async () => {
  const { applySnapshotBackedVoiceCheckpoint } = await import('../lib/voiceCheckpoint.ts');
  const old = scene(1, bad), missing = scene(2);
  const replacement = scene(1, wav);
  const snapshots = [{ id: 'prior', version: 1, state: { scenes: [old] } }] as import('../src/types/zero.ts').ProjectSnapshot[];
  const original = { ...project([old, missing]), version: 2, snapshots };
  let durable = [...original.scenes];
  const controller = new AbortController(), events: string[] = [];
  await assert.rejects(prepareProductionVoiceovers(original, [replacement, missing], {
    signal: controller.signal, validate: async () => true, requireVoiceover: true,
    saveCheckpoint: async (_id, current) => {
      events.push('save:' + current.id);
      durable = durable.map(saved => saved.id === current.id ? applySnapshotBackedVoiceCheckpoint(original, saved, createVoiceCheckpoint(current), 'prior') : saved);
      return true;
    },
    generate: async current => { events.push('generate:' + current.id); controller.abort(); return { audioDataUrl: wav, modelUsed: 'free voice' }; },
    savePartialVoiceovers: async () => assert.fail('no stale partial save after abort'),
  }), { name: 'AbortError' });
  assert.deepEqual(events, ['save:s1', 'generate:s2']);
  assert.equal(durable[0].audioDataUrl, wav);
  assert.equal(snapshots[0].state!.scenes[0].audioDataUrl, bad);
  const resumed = await prepareProductionVoiceovers({ ...original, scenes: durable, version: 3 }, durable, {
    validate: async () => true, requireVoiceover: true,
    generate: async current => { assert.equal(current.id, missing.id); return { audioDataUrl: wav, modelUsed: 'free voice' }; },
  });
  assert.equal(resumed.voiceoversReady, 2);
});

test('mismatched timeline or speaker identity is rejected before media reads or synthesis', async () => {
  const a = scene(1), b = scene(2), original = project([a, b]);
  for (const input of [[b, a], [a], [a, { ...b, narrationText: 'changed' }], [a, a]]) {
    await assert.rejects(prepareProductionVoiceovers(original, input, {
      validate: async () => assert.fail('no media read'), generate: async () => assert.fail('no synthesis'),
      saveCheckpoint: async () => assert.fail('no write'),
    }), /Szenen oder Sprecherzuordnung/);
  }
});

test('same bytes with changed voice provenance require confirmed partial save', async () => {
  const old = scene(1, wav), missing = scene(2), replacement = { ...old, voiceover: { ...old.voiceover!, modelId: 'new model' } };
  let writes = 0;
  await assert.rejects(prepareProductionVoiceovers(project([old, missing]), [replacement, missing], {
    requireVoiceover: true, validate: async () => true,
    generate: async () => { throw Error('provider offline'); },
    savePartialVoiceovers: async (_id, scenes) => { writes++; assert.equal(scenes[0].voiceover?.modelId, 'new model'); },
  }), /Fertige Aufnahmen sind gespeichert/);
  assert.equal(writes, 1);
});
