import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRoleJobJournal } from '../src/zero/memory/roleJobJournal.ts';
import { assertPersistedSceneMedia, samePreparedScene, sameSceneVoice } from '../src/zero/compiler/persistedSceneContract.ts';
import type { FilmScene } from '../src/types/zero.ts';

function fixtureStore() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
}
test('role journal survives remount and blocks unknown submission, retaining accepted ID until archive confirmation', async () => {
  const storage = fixtureStore();
  const open = () => createRoleJobJournal('episode', 'mara', 'Wer ist da?', 'Vivian', storage);
  const a = await open();
  assert.equal(a.read(), undefined);
  a.begin();
  const b = await open();
  assert.deepEqual(b.read(), {});
  assert.throws(() => b.begin(), /bereits vorgemerkt/);
  assert.throws(() => b.archived(), /Auftrags-ID/);
  b.accepted('job-42');
  const c = await open();
  assert.deepEqual(c.read(), { eventId: 'job-42' });
  assert.throws(() => c.accepted('job-other'));
  c.archived();
  c.clear();
  assert.deepEqual((await open()).read(), { archived: true });
  assert.throws(() => c.begin());
  assert.ok(!JSON.stringify([...storage.values]).includes('Wer ist da?'));
  assert.ok(!JSON.stringify([...storage.values]).includes('job-42'));
});
test('role journal isolates project, speaker, text and voice and fails closed on corrupt state', async () => {
  const storage = fixtureStore();
  const a = await createRoleJobJournal('p', 'mara', 'Hallo', 'Vivian', storage);
  a.begin();
  for (const [p, speaker, text, voice] of [
    ['other', 'mara', 'Hallo', 'Vivian'], ['p', 'elias', 'Hallo', 'Vivian'],
    ['p', 'mara', 'Anders', 'Vivian'], ['p', 'mara', 'Hallo', 'Ryan'],
  ]) assert.equal((await createRoleJobJournal(p, speaker, text, voice, storage)).read(), undefined);
  for (const value of ['broken', '{"version":2}', '{"version":1,"eventId":"../bad"}', '{"version":1,"archived":true,"eventId":"job"}']) {
    storage.setItem(a.key, value);
    assert.throws(() => a.read());
    assert.throws(() => a.begin());
  }
  storage.setItem(a.key, '{"version":1}');
  a.clear();
  assert.equal(a.read(), undefined);
});
const scene: FilmScene = {
  id: 'a', index: 1, title: 'Flur', location: 'Haus', timeOfDay: 'Nacht',
  durationSec: 8, cameraMovement: 'Statisch', characterIds: ['mara'], narrationText: 'Hallo',
  dialogueText: '', subtitleText: 'Hallo', soundCue: 'Regen', imagePrompt: 'Flur',
  videoPrompt: 'Mara läuft', imageUrl: 'image-a', audioDataUrl: 'data:audio/wav;base64,YQ==',
  voiceover: { modelId: 'Thorsten', sourceText: 'Hallo' }, status: 'Szenenbereit',
};
test('unchanged prepared cut ignores transient status and video URL, not changed voice or direction', () => {
  assert.equal(samePreparedScene(scene, { ...scene, status: 'Entwurf', videoUrl: 'blob:temp' }), true);
  for (const change of [{ durationSec: 7 }, { imageUrl: 'image-b' }, { subtitleText: 'Neu' },
    { videoPrompt: 'Andere Bewegung' }, { voiceover: { modelId: 'Andere Stimme', sourceText: 'Hallo' } }]) {
    assert.equal(samePreparedScene(scene, { ...scene, ...change }), false);
  }
  assert.equal(sameSceneVoice(scene, { ...scene, voiceover: undefined }), false);
  assert.equal(sameSceneVoice(scene, { ...scene, voiceover: { ...scene.voiceover! } }), true);
});
test('strict persisted media contract rejects altered visual direction, image and voice identity', () => {
  assert.doesNotThrow(() => assertPersistedSceneMedia(scene, { ...scene }, true));
  for (const change of [{ characterIds: ['elias'] }, { videoPrompt: 'Statisch' }, { soundCue: 'Wind' }]) {
    assert.throws(() => assertPersistedSceneMedia(scene, { ...scene, ...change }, true), /Regie|regie/);
  }
  assert.throws(() => assertPersistedSceneMedia(scene, { ...scene, imageUrl: undefined }, true), /Bildreferenz/);
  assert.doesNotThrow(() => assertPersistedSceneMedia(scene, { ...scene, imageUrl: undefined }, false));
  assert.throws(() => assertPersistedSceneMedia(scene, { ...scene, imageUrl: 'image-b' }, false), /Bildreferenz/);
  assert.throws(() => assertPersistedSceneMedia(scene, { ...scene, voiceover: undefined }, true), /Stimmenidentität/);
});
