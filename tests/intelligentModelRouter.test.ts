import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DevicePiperPreparationError } from '../lib/devicePiperContract.ts';
import { classifyZeroTextTask, rankZeroTextCandidates, chooseAutomaticFilmVoice, canRouteDevicePiperToWorker, synthesizeAutomaticThorsten, synthesizeLocalFirstThorsten } from '../lib/intelligentModelRouter.ts';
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
  assert.equal(chooseAutomaticFilmVoice('cached', true), 'piper');
  assert.equal(chooseAutomaticFilmVoice('cached', false), 'piper');
  assert.equal(chooseAutomaticFilmVoice('unloaded', true), 'device');
  assert.equal(chooseAutomaticFilmVoice('unreachable', true), 'device');
  assert.equal(chooseAutomaticFilmVoice('unloaded', false), null);
  for (const status of [undefined, 'unconfigured', 'unreachable', 'incompatible', 'paid', 'cache-unavailable', 'cache-unverified']) assert.equal(chooseAutomaticFilmVoice(status, false), null);
});

test('same-voice worker replacement requires known local pre-inference failure and a verified worker', () => {
  const localFailure = new DevicePiperPreparationError('Modell konnte nicht vorbereitet werden.');
  for (const status of ['loaded', 'cached']) assert.equal(canRouteDevicePiperToWorker(localFailure, status), true);
  for (const status of [undefined, 'incompatible', 'unreachable', 'paid', 'unloaded', 'cache-unverified', 'cache-unavailable']) assert.equal(canRouteDevicePiperToWorker(localFailure, status), false);
  for (const error of [new Error('Inferenz fehlgeschlagen'), new DOMException('Abbruch', 'AbortError')]) {
    assert.equal(canRouteDevicePiperToWorker(error, 'loaded'), false);
  }
});

test('Audio AUTO uses the verified cold worker before attempting device preparation and never sends to legacy unverified worker', async () => {
  const calls: string[] = [];
  const adapters = {
    device: async (text: string) => { calls.push('device:' + text); throw new DevicePiperPreparationError('runtime unavailable'); },
    piper: async (text: string) => { calls.push('piper:' + text); return 'audio'; },
  };
  const result = await synthesizeAutomaticThorsten('cached', true, 'Hallo', adapters);
  assert.deepEqual(result, { recording: 'audio', engine: 'piper', switched: false });
  assert.deepEqual(calls, ['piper:Hallo']);
  calls.length = 0;
  await assert.rejects(() => synthesizeAutomaticThorsten('unloaded', true, 'Hallo', adapters), DevicePiperPreparationError);
  assert.deepEqual(calls, ['device:Hallo']);
});

test('Audio AUTO never retries ambiguous, aborted or remote failures or uses unavailable providers', async () => {
  for (const [status, runtime, failure] of [
    ['unloaded', true, new Error('inference failed')],
    ['unloaded', true, new DOMException('Abbruch', 'AbortError')],
    ['loaded', true, new DevicePiperPreparationError('remote failure')],
    ['cached', true, new DevicePiperPreparationError('remote failure')],
    ['paid', true, new DevicePiperPreparationError('device failure')],
    ['paid', false, new Error('unavailable')],
  ] as const) {
    let calls = 0;
    await assert.rejects(() => synthesizeAutomaticThorsten(status, runtime, 'Hallo', {
      device: async () => { calls++; throw failure; },
      piper: async () => { calls++; throw failure; },
    }));
    assert.equal(calls, runtime ? 1 : 0);
  }
});

test('German compound coding terms and explicit Git operations route to coding', () => {
  for (const prompt of ['Prüfe meinen Quellcode', 'Erstelle Codeänderungen', 'Refaktoriere das Modul', 'Erstelle einen Git-Commit', 'Prüfe den Pull-Request']) {
    assert.equal(classifyZeroTextTask(prompt), 'coding', prompt);
  }
  assert.equal(classifyZeroTextTask('Schreibe ein Drehbuch über Morsecode'), 'creative');
  assert.equal(classifyZeroTextTask('Prüfe Quellcode', true), 'web');
});
test('candidate ranking removes duplicate eligible IDs without changing priority or adding providers', () => {
  const ids = ['gemini-3.8-flash', 'custom-eligible', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'custom-eligible', 'gemini-3.5-flash-lite'];
  assert.deepEqual(rankZeroTextCandidates(ids, 'quick'), ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'custom-eligible']);
  assert.deepEqual(rankZeroTextCandidates(ids, 'web'), ['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
  assert.equal(ids.length, 6);
});

test('Audio AUTO uses local cache preparation first and probes only a permitted equivalent fallback', async () => {
  const calls: string[] = [];
  const adapters = {
    deviceAvailable: () => true,
    device: async () => { calls.push('device'); return 'local'; },
    workerStatus: async () => { calls.push('status'); return 'cached'; },
    piper: async () => { calls.push('worker'); return 'worker'; },
  };
  assert.deepEqual(await synthesizeLocalFirstThorsten('Hallo', adapters), { recording: 'local', engine: 'device', switched: false });
  assert.deepEqual(calls.splice(0), ['device']);
  const unavailable = async () => { calls.push('device'); throw new DevicePiperPreparationError('cache missing'); };
  assert.deepEqual(await synthesizeLocalFirstThorsten('Hallo', { ...adapters, device: unavailable }), { recording: 'worker', engine: 'piper', switched: true });
  assert.deepEqual(calls.splice(0), ['device', 'status', 'worker']);
  await synthesizeLocalFirstThorsten('x'.repeat(1601), adapters);
  assert.deepEqual(calls.splice(0), ['status', 'worker']);
  await assert.rejects(synthesizeLocalFirstThorsten('x'.repeat(5001), adapters), /5\.000/);
  await assert.rejects(synthesizeLocalFirstThorsten('Hallo', { ...adapters, device: async () => { throw new Error('inference failed'); } }), /inference failed/);
  const controller = new AbortController();
  await assert.rejects(synthesizeLocalFirstThorsten('Hallo', { ...adapters, device: async () => { controller.abort(); return unavailable(); } }, controller.signal), { name: 'AbortError' });
  assert.deepEqual(calls.splice(0), ['device']);
  await assert.rejects(synthesizeLocalFirstThorsten('Hallo', { ...adapters, device: unavailable, workerStatus: async () => 'unloaded' }), /Keine bestätigte/);
  assert.deepEqual(calls, ['device']);
});

test('AUTO discards worker results after cancellation and never treats an aborted probe as a fallback signal', async () => {
  const { resolveCachedThorstenRuntime } = await import('../lib/intelligentModelRouter.ts');
  const controller = new AbortController();
  await assert.rejects(synthesizeLocalFirstThorsten('Hallo', {
    deviceAvailable: () => false, device: async () => assert.fail('no device'),
    workerStatus: async () => 'cached', piper: async () => { controller.abort(); return 'late'; },
  }, controller.signal), { name: 'AbortError' });
  await assert.rejects(resolveCachedThorstenRuntime({
    worker: async () => { throw new DOMException('cancelled', 'AbortError'); },
    device: async () => assert.fail('cancelled probe must not select another route'),
  }), { name: 'AbortError' });
  await assert.rejects(resolveCachedThorstenRuntime({
    worker: async () => 'unloaded', device: async () => { throw new DOMException('cancelled', 'AbortError'); },
  }), { name: 'AbortError' });
});
