import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertExportPrerequisites } from '../src/zero/evolution/exportReadiness.ts';
import { createRoleJobJournal, validRoleResultPath } from '../src/zero/memory/roleJobJournal.ts';
import { spokenQwenText } from '../lib/sceneSpeech.ts';
const storage = () => {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
};
test('confirmed result survives interruption before WAV download', async () => {
  const store = storage();
  const open = () => createRoleJobJournal('p', 'mara', 'Hallo', 'Vivian', store);
  const a = await open();
  a.begin();
  assert.throws(() => a.result('/file=take.wav'));
  a.accepted('job');
  a.result('/gradio_api/file=/tmp/voice.wav');
  const b = await open();
  assert.deepEqual(b.read(), { eventId: 'job', resultPath: '/gradio_api/file=/tmp/voice.wav' });
  assert.throws(() => b.result('/file=other.wav'));
  b.archived('asset-1');
  assert.deepEqual((await open()).read(), { archived: true, assetId: 'asset-1' });
  assert.throws(() => b.begin());
});
test('result paths cannot change provider origin or contain query credentials', async () => {
  for (const path of ['https://other.invalid/file=take.wav', '//other.invalid/file=a', '/file=a?token=secret', '/file=a#hash', '/file=a/../../other', '/file=a\\other', '/file=a b', '/other']) assert.equal(validRoleResultPath(path), false, path);
  assert.equal(validRoleResultPath('/file=/tmp/audio%20take.wav'), true);
  const store = storage();
  const a = await createRoleJobJournal('p', 'mara', 'Hallo', 'Vivian', store);
  for (const raw of ['{"version":1,"resultPath":"/file=a"}', '{"version":1,"assetId":"asset"}', '{"version":1,"archived":true,"assetId":"../bad"}']) {
    store.setItem(a.key, raw);
    assert.throws(() => a.read());
  }
});
test('manual take retries share a key but deliberate replacement and automatic roles do not', async () => {
  const store = storage();
  const open = (previousAssetId: string, turnIndex = 0) => createRoleJobJournal('p', 'mara', 'Hallo', 'Vivian', store, { sceneId: 's1', turnIndex, previousAssetId });
  const a = await open('');
  a.begin();
  a.accepted('job');
  a.archived('asset-1');
  assert.deepEqual((await open('')).read(), { archived: true, assetId: 'asset-1' });
  assert.equal((await open('asset-1')).read(), undefined);
  assert.equal((await open('', 1)).read(), undefined);
  assert.equal((await createRoleJobJournal('p', 'mara', 'Hallo', 'Vivian', store)).read(), undefined);
});
test('Qwen clock expansion preserves accepted 420-character lines without truncation', () => {
  assert.equal(spokenQwenText('Um 02:13 Uhr.'), 'Um zwei Uhr dreizehn.');
  const nearLimit = 'x'.repeat(410) + ' 02:13 Uhr';
  assert.equal(nearLimit.length, 420);
  assert.equal(spokenQwenText(nearLimit), nearLimit);
});

test('export preflight rejects only missing hard requirements, before provider work', () => {
  const available = { foreground: true, recorderAvailable: true, captureAvailable: true, canvas2dAvailable: true, frameCallbackAvailable: true, audioContextAvailable: true };
  assert.doesNotThrow(() => assertExportPrerequisites(available, true));
  for (const key of ['foreground', 'recorderAvailable', 'captureAvailable', 'canvas2dAvailable'] as const) {
    assert.throws(() => assertExportPrerequisites({ ...available, [key]: false }, false));
  }
  assert.throws(() => assertExportPrerequisites({ ...available, frameCallbackAvailable: false }, true), /Frameprüfung.*Kein neuer KI-Medienauftrag/);
  assert.throws(() => assertExportPrerequisites({ ...available, frameCallbackAvailable: false }, false), /Frameprüfung.*Kein neuer KI-Medienauftrag/);
  assert.throws(() => assertExportPrerequisites({ ...available, audioContextAvailable: false }, true));
  assert.doesNotThrow(() => assertExportPrerequisites({ ...available, audioContextAvailable: false }, false));
});

test('a silently dropped reservation cannot authorize a new voice submission', async () => {
  const store = storage();
  const journal = await createRoleJobJournal('p', 'mara', 'Hallo', 'Vivian', { ...store, setItem: () => {} });
  assert.throws(() => journal.begin(), /Checkpoint.*bestätigt/);
  assert.equal(journal.read(), undefined);
});
test('unconfirmed job, result and archive writes retain prior durable state and fail closed', async () => {
  const store = storage();
  let drop = false;
  const wrapped = { ...store, setItem: (key: string, value: string) => { if (!drop) store.setItem(key, value); } };
  const open = () => createRoleJobJournal('p', 'mara', 'Hallo', 'Vivian', wrapped);
  const a = await open();
  a.begin();
  drop = true;
  assert.throws(() => a.accepted('job'), /Checkpoint.*bestätigt/);
  assert.deepEqual((await open()).read(), {});
  assert.throws(() => a.begin());
  drop = false;
  a.accepted('job');
  drop = true;
  assert.throws(() => a.result('/file=take.wav'), /Checkpoint.*bestätigt/);
  assert.deepEqual((await open()).read(), { eventId: 'job' });
  drop = false;
  a.result('/file=take.wav');
  drop = true;
  assert.throws(() => a.archived('asset-1'), /Checkpoint.*bestätigt/);
  assert.deepEqual((await open()).read(), { eventId: 'job', resultPath: '/file=take.wav' });
  drop = false;
  a.archived('asset-1');
  assert.deepEqual((await open()).read(), { archived: true, assetId: 'asset-1' });
});

test('provider result must identify a nonempty file with valid percent encoding', async () => {
  const invalid = ['/file=', '/gradio_api/file=', '/file=%20', '/file=%ZZ', '/file=/tmp/%00voice.wav', '/file=/tmp/%5cvoice.wav', '/file=/tmp/%2e%2e%2fother.wav'];
  for (const path of invalid) assert.equal(validRoleResultPath(path), false, path);
  for (const path of ['/file=take.wav', '/gradio_api/file=/tmp/voice%20take.wav', '/file=/tmp/%C3%A4.wav']) assert.equal(validRoleResultPath(path), true, path);
  const store = storage();
  const a = await createRoleJobJournal('p', 'mara', 'Hallo', 'Vivian', store);
  a.begin(); a.accepted('job');
  for (const path of invalid) assert.throws(() => a.result(path), /nicht zugeordnet/);
  assert.deepEqual(a.read(), { eventId: 'job' });
  store.setItem(a.key, JSON.stringify({ version: 1, eventId: 'job', resultPath: '/file=' }));
  assert.throws(() => a.read(), /Checkpoint ungültig/);
});
test('explicit checkpoint removal must be confirmed before a retry is possible', async () => {
  const store = storage();
  let drop = true;
  const wrapped = { ...store, removeItem: (key: string) => { if (!drop) store.removeItem(key); } };
  const a = await createRoleJobJournal('p', 'mara', 'Hallo', 'Vivian', wrapped);
  a.begin();
  assert.throws(() => a.clear(), /Checkpoint.*bestätigt/);
  assert.deepEqual(a.read(), {});
  assert.throws(() => a.begin());
  drop = false;
  a.clear(); assert.equal(a.read(), undefined);
  a.begin(); a.accepted('job'); a.archived('asset-1');
  a.clear(); assert.deepEqual(a.read(), { archived: true, assetId: 'asset-1' });
});
