import assert from 'node:assert/strict';
import { buildOfflineFilmDraft, resolveFilmDirectorDraft, resolveFilmDirectorMode } from '../server/offlineFilmDraft.ts';

const input = { idea: 'Ein verschlüsseltes Signal verändert eine Stadt.', genre: 'Mystery', targetDurationSec: 80 };
assert.deepEqual(resolveFilmDirectorMode({ offlineOnly: true, generateImages: true }), { offlineOnly: true, generateImages: false });
assert.deepEqual(resolveFilmDirectorMode({ offlineOnly: false, generateImages: true }), { offlineOnly: false, generateImages: true });
assert.deepEqual(resolveFilmDirectorMode({ offlineOnly: 'true', generateImages: 'false' }), { offlineOnly: false, generateImages: false });
assert.deepEqual(resolveFilmDirectorMode(undefined), { offlineOnly: false, generateImages: false });
let calls = 0;
const quick = await resolveFilmDirectorDraft(input, true, async () => { calls++; throw Error('provider must never run'); });
assert.equal(calls, 0);
assert.equal(quick.draft.scenes.length, 4);
assert.equal(quick.draft.scenes.reduce((sum, scene) => sum + scene.durationSec, 0), 80);
// Dialogue-only scenes are intentional: do not read a second narrator line over the dialogue.
assert.ok(quick.draft.scenes.every(scene => scene.narrationText.trim() || scene.dialogueText?.trim()));
assert.ok(quick.draft.scenes.some(scene => scene.narrationText.trim()));
assert.ok(quick.draft.scenes.some(scene => !scene.narrationText.trim() && scene.dialogueText?.trim()));
for (const scene of quick.draft.scenes) {
  assert.equal(scene.subtitleText, scene.dialogueText || scene.narrationText);
}
assert.match(quick.warning, /Schnellstart/);
const modelDraft = buildOfflineFilmDraft({ ...input, idea: 'Modellantwort' });
const model = await resolveFilmDirectorDraft(input, false, async () => { calls++; return modelDraft; });
assert.equal(model.draft, modelDraft);
assert.equal(model.warning, '');
assert.equal(calls, 1);
const fallback = await resolveFilmDirectorDraft(input, false, async () => { calls++; throw Error('provider unavailable'); });
assert.equal(fallback.draft.scenes.reduce((sum, scene) => sum + scene.durationSec, 0), 80);
assert.match(fallback.warning, /provider unavailable/);
assert.equal(calls, 2);
await assert.rejects(() => resolveFilmDirectorDraft({ ...input, idea: ' ' }, true, async () => { calls++; return modelDraft; }), /Filmidee/);
assert.equal(calls, 2);
for (const seconds of [20, 95, 600, 1200]) {
  const result = await resolveFilmDirectorDraft({ ...input, targetDurationSec: seconds }, true, async () => { throw Error('unexpected provider'); });
  assert.equal(result.draft.scenes.reduce((sum, scene) => sum + scene.durationSec, 0), seconds);
}
console.log('filmDirectorMode: offline 80s, provider bypass, optional images, free-model fallback and duration limits passed');
