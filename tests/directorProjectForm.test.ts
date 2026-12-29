import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restoreDirectorProjectForm, findDirectorSeries, directorPilotReference } from '../lib/directorProjectForm.ts';

const legacy = { id: 'a', title: 'Episode A', logline: 'Saved premise A', genre: 'Mystery', targetDurationSec: 80, characterIds: ['elias'], directorMode: 'ltx-full' as const, directorVoice: 'device' as const, scenes: [{ speechTurns: [{ speakerId: 'elias' }] }] };
const saved = { ...legacy, directorInput: { idea: 'Original prompt A', characterId: 'elias', offlineOnly: false, generateImages: true, roleDialogue: true, mixProjectMusic: true, sendClipReferences: true, sendAudioReferences: true, allowOwnServerCpuMp4: true } };
test('a series pilot pins the visible edition and omits the saved prompt, media and provider settings', () => {
  const ready={...saved,version:4,updatedAt:'2026-12-29T11:00:00.001Z',status:'Schnittbereit'};
  assert.deepEqual(directorPilotReference(ready),{id:'a',version:4,updatedAt:ready.updatedAt});
  assert.deepEqual(directorPilotReference({...ready,status:'Exportiert'}),directorPilotReference(ready));
  for (const change of [{version:0},{version:1.2},{updatedAt:'unknown'},{id:''},{status:'In Produktion'},{scenes:[]}]) {
    assert.equal(directorPilotReference({...ready,...change}),undefined);
  }
});

test('original prompt and actual project settings restore instead of defaults', () => {
  const form = restoreDirectorProjectForm(saved);
  assert.equal(form.idea, 'Original prompt A'); assert.equal(form.exactPrompt, true);
  assert.equal(form.genre, 'Mystery'); assert.equal(form.targetDurationSec, 80);
  assert.equal(form.characterId, 'elias'); assert.equal(form.offlineOnly, false);
  assert.equal(form.generateImages, true); assert.equal(form.fullClipMode, true);
  assert.equal(form.voiceMode, 'device'); assert.equal(form.roleDialogue, true);
  assert.equal(form.mixProjectMusic, true);
  assert.equal(form.previousClipReferences, true); assert.equal(form.previousAudioReferences, true); assert.equal(form.previousCpuMp4, true);
});
test('legacy project uses own premise without claiming original input or granting Qwen permission', () => {
  const form = restoreDirectorProjectForm(legacy);
  assert.equal(form.idea, 'Saved premise A'); assert.equal(form.exactPrompt, false);
  assert.equal(form.roleDialogue, false); assert.equal(form.previousClipReferences, false);
  assert.equal(form.offlineOnly, true); assert.equal(form.generateImages, false);
});
test('A to B to A restores only the respective project', () => {
  const b = { ...legacy, id: 'b', logline: 'Premise B', genre: 'Comedy', targetDurationSec: 120, characterIds: ['other'], directorMode: 'storyboard' as const, directorVoice: 'none' as const };
  const first = restoreDirectorProjectForm(saved), second = restoreDirectorProjectForm(b), third = restoreDirectorProjectForm(saved);
  assert.equal(second.idea, 'Premise B'); assert.equal(second.characterId, 'other'); assert.equal(second.genre, 'Comedy');
  assert.equal(second.fullClipMode, false); assert.equal(second.voiceMode, 'none'); assert.equal(second.targetDurationSec, 120);
  assert.deepEqual(first, third);
});
test('series selection follows membership, not last selected series', () => {
  const series = [{ id: 'archived', projectIds: ['a'], archivedAt: '2026-01-01' }, { id: 's1', projectIds: ['a'] }, { id: 's2', projectIds: ['b'] }];
  assert.equal(findDirectorSeries('a', series), 's1'); assert.equal(findDirectorSeries('b', series), 's2'); assert.equal(findDirectorSeries('missing', series), '');
});
test('audio reference history requires image-reference history', () => {
  const form = restoreDirectorProjectForm({ ...saved, directorInput: { ...saved.directorInput, sendClipReferences: false, sendAudioReferences: true } });
  assert.equal(form.previousClipReferences, false); assert.equal(form.previousAudioReferences, false);
});
test('current saved voice wins after authorized voice switch', () => {
  const form = restoreDirectorProjectForm({ ...saved, directorVoice: 'piper' });
  assert.equal(form.voiceMode, 'piper'); assert.equal(form.autoVoice, false);
});
