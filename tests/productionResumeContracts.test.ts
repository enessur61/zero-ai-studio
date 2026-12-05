import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLazyReadinessCheck } from '../src/zero/core/lazyReadiness.ts';
import { resolvePendingClipPrompt } from '../src/zero/memory/clipPromptIdentity.ts';
import { productionSignature, productionArchiveId } from '../lib/productionSignature.ts';
import { findCompleteArchivedClip } from '../lib/fullSceneClips.ts';

test('archive-only work does not check the narrator provider; missing work shares one readiness check', async () => {
  let checks = 0;
  let finish!: () => void;
  const ready = createLazyReadinessCheck(async () => { checks++; await new Promise<void>(resolve => { finish = resolve; }); });
  const archived = 'data:audio/wav;base64,YQ==';
  assert.ok(archived);
  assert.equal(checks, 0);
  const a = ready();
  const b = ready();
  await Promise.resolve();
  assert.equal(checks, 1);
  finish();
  await Promise.all([a, b]);
  await ready();
  assert.equal(checks, 1);
});

test('readiness failure is not retried in the same attempt, and cancellation prevents a new check', async () => {
  let checks = 0;
  const failed = createLazyReadinessCheck(async () => { checks++; throw Error('provider unavailable'); });
  await assert.rejects(failed(), /provider unavailable/);
  await assert.rejects(failed(), /provider unavailable/);
  assert.equal(checks, 1);
  const controller = new AbortController();
  controller.abort();
  const cancelled = createLazyReadinessCheck(async () => { checks++; });
  await assert.rejects(cancelled(controller.signal), { name: 'AbortError' });
  assert.equal(checks, 1);
});

test('historical prompt is recoverable only when the full signed media identity agrees', async () => {
  const base = { model: 'ltx23', durationSec: 8, seed: 42, image: 'image-digest', audio: null };
  const sign = (prompt: string) => productionSignature({ ...base, prompt });
  const old = 'Elias opens the door.';
  const current = old + ' Preserve clothing and expression.';
  const signature = await sign(old);
  const seen: string[] = [];
  const matched = await resolvePendingClipPrompt([current, current, old], signature, async prompt => {
    seen.push(prompt); return sign(prompt);
  });
  assert.equal(matched, old);
  assert.deepEqual(seen, [current, old]);
  const id = await productionArchiveId('episode', 'scene', signature);
  const url = await findCompleteArchivedClip('episode', { id: 'scene', title: 'Elias', durationSec: 8, productionSignature: signature }, [
    { id, projectId: 'episode', sceneId: 'scene' },
  ], undefined, async () => 8);
  assert.equal(url, '/api/projects/episode/videos/' + id);
  assert.equal(await resolvePendingClipPrompt([current, old], signature,
    prompt => productionSignature({ ...base, seed: 43, prompt })), undefined);
  assert.equal(await resolvePendingClipPrompt([current], signature, sign), undefined);
  await assert.rejects(resolvePendingClipPrompt([old], 'bad', sign), /Signatur/);
});

test('aborted prompt verification cannot authorize later archive work', async () => {
  const controller = new AbortController();
  const signature = await productionSignature('old');
  await assert.rejects(resolvePendingClipPrompt(['old', 'new'], signature, async prompt => {
    controller.abort();
    return productionSignature(prompt);
  }, controller.signal), { name: 'AbortError' });
});
