import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOfflineFilmDraft, resolveFilmDirectorDraft } from '../server/offlineFilmDraft.ts';
import { resolveNarrativeAction } from '../lib/narrativeActionMotion.ts';
import { resolveSceneSound } from '../lib/sceneSound.ts';
import { spokenGermanText } from '../lib/sceneSpeech.ts';

const input = { idea: 'PROJECT ZERO – DIE NACHRICHT', genre: 'Mystery', targetDurationSec: 80, characterDescription: 'Elias, schwarzer Hoodie' };

test('pilot produces eight distinct, actionable shots at exactly 80 seconds', () => {
  const draft = buildOfflineFilmDraft(input);
  assert.equal(draft.scenes.length, 8);
  assert.equal(draft.scenes.reduce((n, s) => n + s.durationSec, 0), 80);
  assert.deepEqual(draft.scenes.map(s => resolveNarrativeAction(s.videoPrompt)), ['phone','reaction','reaction','walk','door','reaction','phone','reaction']);
  assert.equal(new Set(draft.scenes.map(s => s.narrationText)).size, 8);
  assert.ok(draft.scenes.every(s => s.timeOfDay === 'Nacht' && s.imagePrompt.includes('schwarzen Hoodie') && s.subtitleText === s.narrationText));
  assert.ok(draft.scenes[0].narrationText.includes('Du hast mich gestern getötet.'));
  assert.ok(draft.scenes[1].narrationText.includes('seine eigene'));
  assert.ok(spokenGermanText(draft.scenes[0].narrationText).startsWith('zwei Uhr dreizehn'));
  assert.deepEqual(draft.scenes.map(s => resolveSceneSound(s.soundCue)), ['buzz','rain','wind','knock','knock','wind','buzz',null]);
});
test('pilot respects requested duration and does not change unrelated authored scripts', () => {
  for (const duration of [20, 39, 40, 75, 90, 120]) {
    const draft = buildOfflineFilmDraft({...input, targetDurationSec: duration});
    assert.equal(draft.scenes.reduce((n, s) => n + s.durationSec, 0), duration);
    assert.ok(draft.scenes.every(s => s.durationSec >= 5));
    assert.ok(draft.scenes[0].narrationText.startsWith('02:13 Uhr'));
  }
  for (const idea of ['Eine Nachricht aus dem Weltall', 'PROJECT ZERO – DIE NACHRICHT. Eine andere Geschichte beginnt im Wald.']) {
    const draft = buildOfflineFilmDraft({...input, idea});
    assert.equal(draft.scenes.length, 4);
    assert.ok(!draft.scenes[0].narrationText.startsWith('02:13 Uhr'));
  }
  const long = buildOfflineFilmDraft({...input, targetDurationSec: 1200});
  assert.equal(long.scenes.reduce((n, s) => n + s.durationSec, 0), 1200);
});
test('actual offline resolver uses no model and preserves authored pilot after model failure', async () => {
  let calls = 0;
  const generate = async () => { calls++; throw Error('provider unavailable'); };
  const offline = await resolveFilmDirectorDraft(input, true, generate);
  assert.equal(calls, 0);
  const fallback = await resolveFilmDirectorDraft(input, false, generate);
  assert.equal(calls, 1);
  assert.deepEqual(offline.draft, fallback.draft);
});


test('pilot authors explicit open-door continuity after scene five, also in the shortened pilot', () => {
  for (const duration of [20, 80]) {
    const scenes = buildOfflineFilmDraft({...input, targetDurationSec: duration}).scenes;
    const door = scenes.findIndex(s => resolveNarrativeAction(s.videoPrompt) === 'door');
    assert.ok(door >= 0);
    assert.ok(scenes.slice(0, door + 1).every(s => !s.videoPrompt.endsWith('Tür bleibt offen.')));
    assert.ok(scenes.slice(door + 1).every(s => s.videoPrompt.endsWith('Tür bleibt offen.')));
    assert.ok(scenes.every(s => !s.narrationText.includes('Tür bleibt offen.')));
  }
});
