import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOfflineFilmDraft } from '../server/offlineFilmDraft.ts';
import { runAutonomousFilmProduction } from '../lib/filmProductionPipeline.ts';
import type { FilmScene, StudioProject } from '../src/types/zero.ts';

// Exercise the real director and coordinator. Audio URLs are identity fixtures;
// persistence is injected and the encoder is deliberately not simulated.
const draft = buildOfflineFilmDraft({ idea: 'PROJECT ZERO – DIE NACHRICHT', genre: 'Mystery', targetDurationSec: 80 });
const project: StudioProject = {
  ...draft, id: 'pilot-handoff', genre: 'Mystery', targetDurationSec: 80,
  characterIds: [], assets: [], snapshots: [], status: 'Konzept', version: 1,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  scenes: draft.scenes.map((scene, index): FilmScene => ({
    ...scene, cameraMovement: scene.cameraMovement as FilmScene['cameraMovement'],
    id: `scene-${index}`, index: index + 1, characterIds: [], dialogueText: '', status: 'Entwurf',
  })),
};
const audio = (index: number) => `data:audio/wav;base64,${Buffer.from(`fixture-${index}`).toString('base64')}`;
const reached = new Error('test boundary: encoder not executed');

function services(transform: (scenes: FilmScene[]) => FilmScene[] = scenes => scenes) {
  let renders = 0;
  return {
    calls: () => renders,
    createDraft: async () => ({ project }),
    requireVoiceover: true,
    preferredVoice: 'piper' as const,
    generateVoiceover: async (scene: FilmScene) => ({ audioDataUrl: audio(scene.index) }),
    measureVoiceDuration: async (url: string) => url === audio(1) ? 12 : 4,
    saveProject: async (_id: string, scenes: FilmScene[]) => ({ ...project, scenes: transform(scenes.map(scene => ({ ...scene }))) }),
    renderVideo: async () => { renders++; throw reached; },
  };
}

test('pilot reaches the real encoder handoff only after speech fitting and persistence', async () => {
  const base = services();
  let checked = false;
  await assert.rejects(runAutonomousFilmProduction({ ...base, renderVideo: async saved => {
    assert.equal(saved.scenes.length, 8);
    assert.equal(saved.scenes.reduce((n, s) => n + s.durationSec, 0), 80);
    assert.equal(saved.scenes[0].durationSec, 12);
    assert.deepEqual(saved.scenes.map(s => s.audioDataUrl), saved.scenes.map(s => audio(s.index)));
    checked = true;
    throw reached;
  } }), error => error === reached);
  assert.ok(checked);
});
test('swapped required recordings cannot reach the encoder', async () => {
  const base = services(scenes => scenes.map((s, i) => i === 0 ? { ...s, audioDataUrl: audio(2) } : i === 1 ? { ...s, audioDataUrl: audio(1) } : s));
  await assert.rejects(runAutonomousFilmProduction(base), /Sprecheraufnahme.*verändert/);
  assert.equal(base.calls(), 0);
});
test('a changed script or subtitle cannot reach the encoder with stale audio', async () => {
  for (const change of [{ narrationText: 'Anderer Text.' }, { subtitleText: 'Anderer Untertitel.' }]) {
    const base = services(scenes => scenes.map((s, i) => i === 0 ? { ...s, ...change } : s));
    await assert.rejects(runAutonomousFilmProduction(base), /Sprechertext oder Untertitel.*verändert/);
    assert.equal(base.calls(), 0);
  }
});
test('a missing required recording still blocks production', async () => {
  const base = services(scenes => scenes.map((s, i) => i === 0 ? { ...s, audioDataUrl: undefined } : s));
  await assert.rejects(runAutonomousFilmProduction(base), /nicht vollständig gespeichert/);
  assert.equal(base.calls(), 0);
});
test('optional missing audio remains allowed, but a substituted recording is rejected', async () => {
  const missing = services(scenes => scenes.map((s, i) => i === 0 ? { ...s, audioDataUrl: undefined } : s));
  await assert.rejects(runAutonomousFilmProduction({ ...missing, requireVoiceover: false }), error => error === reached);
  assert.equal(missing.calls(), 1);
  const changed = services(scenes => scenes.map((s, i) => i === 0 ? { ...s, audioDataUrl: audio(99) } : s));
  await assert.rejects(runAutonomousFilmProduction({ ...changed, requireVoiceover: false }), /Sprecheraufnahme.*verändert/);
  assert.equal(changed.calls(), 0);
});
