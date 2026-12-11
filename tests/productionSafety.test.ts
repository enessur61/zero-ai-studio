import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readVideoBlobRange } from '../lib/videoValidation.ts';
import { assertRequiredLipSyncPlan } from '../src/zero/compiler/lipSyncPlan.ts';

const input = { required: true, sendClipReferences: true, sendAudioReferences: true, useVoice: true,
  scenes: [{ title: 'Elias', hasCharacterDialogue: true, singleActorDialogue: true, hasVoiceAudio: false }] };

test('structural lip-sync preflight permits not-yet-produced speech but final media gate does not', () => {
  assert.doesNotThrow(() => assertRequiredLipSyncPlan({ ...input, phase: 'structure' }));
  assert.throws(() => assertRequiredLipSyncPlan(input), /Sprecheraufnahme/);
  assert.doesNotThrow(() => assertRequiredLipSyncPlan({ ...input, scenes: [{ ...input.scenes[0], hasVoiceAudio: true }] }));
});
test('early lip-sync preflight still requires explicit permissions and a sole actor', () => {
  for (const patch of [{ sendClipReferences: false }, { sendAudioReferences: false }, { useVoice: false },
    { scenes: [...input.scenes, { ...input.scenes[0], title: 'Cast', singleActorDialogue: false }] }]) {
    assert.throws(() => assertRequiredLipSyncPlan({ ...input, phase: 'structure', ...patch }), /Lippenanimation/);
  }
  assert.doesNotThrow(() => assertRequiredLipSyncPlan({ ...input, phase: 'structure', required: false, sendAudioReferences: false }));
});
test('metadata reads return only the selected range', async () => {
  const blob = new Blob([Uint8Array.of(0, 1, 2, 3, 4)]);
  assert.deepEqual(await readVideoBlobRange(blob, 1, 4, new AbortController().signal), Uint8Array.of(1, 2, 3));
});
test('abort during read setup consumes a later read rejection', async () => {
  const controller = new AbortController();
  let rejectRead!: (error: Error) => void;
  const read = new Promise<ArrayBuffer>((_resolve, reject) => { rejectRead = reject; });
  const blob = { slice: () => ({ arrayBuffer: () => { controller.abort(); return read; } }) } as unknown as Blob;
  await assert.rejects(readVideoBlobRange(blob, 0, 8, controller.signal), { name: 'AbortError' });
  rejectRead(new Error('late storage error'));
  await new Promise<void>(resolve => setImmediate(resolve));
});
test('a normal metadata read failure is propagated', async () => {
  const blob = { slice: () => ({ arrayBuffer: async () => { throw Error('read failed'); } }) } as unknown as Blob;
  await assert.rejects(readVideoBlobRange(blob, 0, 8, new AbortController().signal), /read failed/);
});
