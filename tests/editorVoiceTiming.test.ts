import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareEditorVoiceTiming } from '../lib/editorVoiceTiming.ts';

const scenes = [
  { id: 'a', durationSec: 10, audioDataUrl: 'a', subtitleText: 'Erster Text', videoUrl: 'blob:clip' },
  { id: 'b', durationSec: 10, audioDataUrl: 'b', subtitleText: 'Zweiter Text' },
];
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
test('editor plan preserves media, identity, subtitle text and total when spare time exists', async () => {
  const plan = await prepareEditorVoiceTiming(scenes, async url => url === 'a' ? 13 : 7, () => true, new AbortController().signal);
  assert.deepEqual(plan.scenes, [{ ...scenes[0], durationSec: 13 }, { ...scenes[1], durationSec: 7 }]);
  assert.equal(scenes[0].durationSec, 10);
});
test('late measurement from A cannot publish after A to B to A', async () => {
  let generation = 0;
  const original = generation;
  const pending = deferred<number>();
  let calls = 0;
  const result = prepareEditorVoiceTiming(scenes, async () => { calls++; return pending.promise; }, () => generation === original, new AbortController().signal);
  generation += 2;
  pending.resolve(13);
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(calls, 1);
});
test('unmount abort prevents application even if decoder ignores abort', async () => {
  const controller = new AbortController();
  const pending = deferred<number>();
  const result = prepareEditorVoiceTiming(scenes, () => pending.promise, () => true, controller.signal);
  controller.abort();
  pending.resolve(13);
  await assert.rejects(result, { name: 'AbortError' });
});
test('changed input snapshot rejects stale plan before another decode', async () => {
  let revision = 0;
  const pending = deferred<number>();
  let calls = 0;
  const result = prepareEditorVoiceTiming(scenes, () => { calls++; return pending.promise; }, () => revision === 0, new AbortController().signal);
  revision++;
  pending.resolve(13);
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(calls, 1);
});
test('decode failure preserves unknown voice time and reports warning', async () => {
  const result = await prepareEditorVoiceTiming(scenes, async url => { if (url === 'b') throw Error('decode'); return 13; }, () => true, new AbortController().signal);
  assert.deepEqual(result.scenes.map(s => s.durationSec), [13, 10]);
  assert.ok(result.warnings.some(w => w.includes('nicht ermittelbar')));
});
test('20 minute limit remains binding for editor changes', async () => {
  const input = [{ id: 'a', durationSec: 600, audioDataUrl: 'a' }, { id: 'b', durationSec: 600, audioDataUrl: 'b' }];
  const plan = await prepareEditorVoiceTiming(input, async () => 800, () => true, new AbortController().signal);
  assert.equal(plan.scenes.reduce((sum, s) => sum + s.durationSec, 0), 1200);
  assert.equal(plan.scenes.length, 2);
});
