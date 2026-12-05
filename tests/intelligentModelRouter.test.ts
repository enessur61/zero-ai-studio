import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DevicePiperPreparationError } from '../lib/devicePiperContract.ts';
import { classifyZeroTextTask, rankZeroTextCandidates, chooseAutomaticFilmVoice, canRouteDevicePiperToWorker } from '../lib/intelligentModelRouter.ts';
test('recognize chat, creative and coding intent without provider calls', () => {
  assert.equal(classifyZeroTextTask('Hallo!'), 'quick');
  assert.equal(classifyZeroTextTask('Hallo!', false, true), 'reasoning');
  assert.equal(classifyZeroTextTask('Schreibe ein Drehbuch'), 'creative');
  assert.equal(classifyZeroTextTask('Debugge den TypeScript Code'), 'coding');
  assert.equal(classifyZeroTextTask('Erkläre die Architektur'), 'reasoning');
  assert.equal(classifyZeroTextTask('Aktuelle Python-News', true), 'web');
});
test('task-aware ranking only uses eligible candidates and preserves input', () => {
  const ids = ['gemini-3.8-flash','cloudflare-glm-4.7-flash','gemini-3.5-flash-lite'];
  assert.deepEqual(rankZeroTextCandidates(ids, 'quick'), ['gemini-3.5-flash-lite','gemini-3.8-flash','cloudflare-glm-4.7-flash']);
  assert.deepEqual(rankZeroTextCandidates(ids, 'creative'), ids);
  assert.deepEqual(rankZeroTextCandidates(ids, 'web'), ['gemini-3.8-flash','gemini-3.5-flash-lite']);
  assert.deepEqual(rankZeroTextCandidates(['cloudflare-glm-4.7-flash'], 'web'), []);
  assert.deepEqual(rankZeroTextCandidates([], 'coding'), []);
  assert.deepEqual(ids, ['gemini-3.8-flash','cloudflare-glm-4.7-flash','gemini-3.5-flash-lite']);
});
test('voice auto prefers ready worker then device, never invents cloud or eSpeak fallback', () => {
  assert.equal(chooseAutomaticFilmVoice('loaded', true), 'piper');
  assert.equal(chooseAutomaticFilmVoice('unloaded', true), 'device');
  assert.equal(chooseAutomaticFilmVoice('unreachable', true), 'device');
  assert.equal(chooseAutomaticFilmVoice('unloaded', false), 'piper');
  for (const status of [undefined, 'unconfigured', 'unreachable', 'incompatible', 'paid']) assert.equal(chooseAutomaticFilmVoice(status, false), null);
});

test('same-voice worker replacement requires known local pre-inference failure and a verified worker', () => {
  const localFailure = new DevicePiperPreparationError('Modell konnte nicht vorbereitet werden.');
  for (const status of ['loaded', 'unloaded']) assert.equal(canRouteDevicePiperToWorker(localFailure, status), true);
  for (const status of [undefined, 'incompatible', 'unreachable', 'paid']) assert.equal(canRouteDevicePiperToWorker(localFailure, status), false);
  for (const error of [new Error('Inferenz fehlgeschlagen'), new DOMException('Abbruch', 'AbortError')]) {
    assert.equal(canRouteDevicePiperToWorker(error, 'loaded'), false);
  }
});
