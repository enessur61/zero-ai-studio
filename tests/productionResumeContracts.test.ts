import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLazyReadinessCheck } from '../src/zero/core/lazyReadiness.ts';
import { prepareDirectorClipIdentity, resolvePendingClipPrompt } from '../src/zero/memory/clipPromptIdentity.ts';
import { productionSignature, productionArchiveId } from '../lib/productionSignature.ts';
import { findCompleteArchivedClip } from '../lib/fullSceneClips.ts';
import { buildDirectorModelPrompt } from '../lib/directorMotionPrompt.ts';
import { prepareMotionPrompt } from '../lib/clipQuality.ts';
import { sceneCharacterSeed } from '../lib/zeroGpuContracts.ts';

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

test('pre-ensemble video reservations and archives require the exact unreferenced media identity', async () => {
  const scene = {
    id: 'ensemble', title: 'Ensemble', durationSec: 8, characterIds: ['elias', 'mara'],
    videoPrompt: 'Elias und Mara wenden sich dem Fenster zu.', imagePrompt: 'Abendlicht', location: 'Wohnung',
  };
  const model = 'ltx23';
  const seed = sceneCharacterSeed(scene.characterIds, scene.id);
  const prompt = buildDirectorModelPrompt(scene, false, false).prompt;
  const previous = await productionSignature({
    model, prompt: 'Elias und Mara wenden sich dem Fenster zu.. Abendlicht. Wohnung',
    durationSec: scene.durationSec, seed, image: null, audio: null,
  });
  const variants = prepareMotionPrompt(prompt, false, { ...scene, narrationText: '', dialogueText: '' });
  const unreferenced = await prepareDirectorClipIdentity({ model, prompt, seed, durationSec: scene.durationSec },
    variants.prompt, variants.historicalPrompts);
  assert.deepEqual(await unreferenced.exactInput(previous), { model, prompt, seed, durationSec: scene.durationSec });
  assert.ok((await unreferenced.archiveSignatures()).includes(previous));
  const id = await productionArchiveId('episode', scene.id, previous);
  const assets = [{ id, projectId: 'episode', sceneId: scene.id, productionSignature: previous }];
  const reusable = await findCompleteArchivedClip('episode', { ...scene, productionSignature: previous }, assets, undefined, async () => 8);
  assert.equal(reusable, '/api/projects/episode/videos/' + id);
  assert.equal(await findCompleteArchivedClip('different-episode', { ...scene, productionSignature: previous },
    assets, undefined, async () => assert.fail('foreign archive must not be decoded')), undefined);

  for (const change of [{ image: new Blob(['contact sheet'], { type: 'image/jpeg' }) }, { seed: seed + 1 },
    { durationSec: 9 }, { model: 'ltx25audio' }]) {
    const changed = await prepareDirectorClipIdentity({ model, prompt, seed, durationSec: scene.durationSec, ...change },
      variants.prompt, variants.historicalPrompts);
    assert.equal(await changed.exactInput(previous), undefined);
  }
  const cancelled = new AbortController();
  const identity = await prepareDirectorClipIdentity({ model, prompt, seed, durationSec: scene.durationSec },
    variants.prompt, variants.historicalPrompts, cancelled.signal);
  cancelled.abort();
  await assert.rejects(identity.exactInput(previous), { name: 'AbortError' });
});

test('measured media padding of one export frame is reusable without expanding the authored shot', async () => {
  const { prepareFullSceneClips, ltx23ClipDuration } = await import('../lib/fullSceneClips.ts');
  const scene = { id: 's', title: 'Archived shot', durationSec: 10, productionSignature: 'a'.repeat(64) };
  const id = await productionArchiveId('p', scene.id, scene.productionSignature);
  const assets = [{ id, projectId: 'p', sceneId: scene.id }];
  const padded = 10.04;
  assert.throws(() => ltx23ClipDuration(padded), /höchstens 10/);
  assert.equal(await findCompleteArchivedClip('p', scene, assets, undefined, async () => padded), `/api/projects/p/videos/${id}`);
  const clips = await prepareFullSceneClips([scene], {
    generate: async (_scene, duration) => { assert.equal(duration, 10); return new Blob(['fixture']); },
    measure: async () => padded,
    archive: async () => `/api/projects/p/videos/${id}`,
  });
  assert.equal(clips.get(scene.id), `/api/projects/p/videos/${id}`);
  assert.equal(scene.durationSec, 10);
});

test('strict clip checks reject short coverage and source padding beyond one export frame', async () => {
  const { prepareFullSceneClips } = await import('../lib/fullSceneClips.ts');
  const scene = { id: 's', title: 'Shot', durationSec: 10, productionSignature: 'a'.repeat(64) };
  const id = await productionArchiveId('p', scene.id, scene.productionSignature);
  for (const duration of [9.99, 10.05, 11, Infinity, NaN]) {
    await assert.rejects(findCompleteArchivedClip('p', scene, [{ id, projectId: 'p', sceneId: scene.id }], undefined, async () => duration));
    await assert.rejects(prepareFullSceneClips([scene], {
      generate: async () => new Blob(['fixture']), measure: async () => duration,
      archive: async () => assert.fail('invalid clip must not be archived'),
    }));
  }
});

test('invalid signed archive identities cannot be interpreted as missing clips', async () => {
  const scene = { id: 's', title: 'Shot', durationSec: 10 };
  for (const productionSignature of ['', 'bad', 'A'.repeat(64)]) {
    await assert.rejects(findCompleteArchivedClip('p', { ...scene, productionSignature }, [], undefined, async () => assert.fail('invalid identity must not probe archive')), /Signatur/i);
  }
  await assert.rejects(findCompleteArchivedClip('p', { ...scene, durationSec: 10.04, productionSignature: 'a'.repeat(64) }, []), /höchstens 10/);
});

test('a later unknown clip reservation blocks missing-work preflight unless its exact archive ID exists', async () => {
  const { createDirectorClipJournal, assertNoUnresolvedClipReservations } = await import('../lib/directorClipJobs.ts');
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
  const scenes = [{ id: 'first', title: 'First' }, { id: 'later', title: 'Later' }];
  const signature = 'b'.repeat(64);
  const journal = createDirectorClipJournal('p', 'later', storage);
  journal.begin(signature, 'ltx23', '/generate_video');
  const id = await productionArchiveId('p', 'later', signature);
  for (const assets of [[], [{ id, projectId: 'other', sceneId: 'later' }], [{ id, projectId: 'p', sceneId: 'first' }], [{ id: 'wrong', projectId: 'p', sceneId: 'later' }]]) {
    await assert.rejects(assertNoUnresolvedClipReservations('p', scenes, assets, undefined, storage), /Later.*unbekannt/);
  }
  await assertNoUnresolvedClipReservations('p', scenes, [{ id, projectId: 'p', sceneId: 'later' }], undefined, storage);
  assert.deepEqual(journal.read(), { signature, model: 'ltx23', endpoint: '/generate_video' }, 'metadata is not archive confirmation or permission to clear');
  journal.accepted(signature, 'job-42');
  await assertNoUnresolvedClipReservations('p', scenes, [], undefined, storage);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(assertNoUnresolvedClipReservations('p', scenes, [], controller.signal, storage), { name: 'AbortError' });
});
