import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertPiperText, piperTextFits, LTX_MAX_SCENES } from '../src/zero/core/mediaContracts.ts';
import { StudioOperationLease } from '../src/zero/kernel/studioOperationLease.ts';
import { synthesizeAutomaticThorsten } from '../lib/intelligentModelRouter.ts';
import { prepareFullSceneClips, type ClipPreparationCounts } from '../lib/fullSceneClips.ts';

test('Piper input limits are checked before runtime selection or synthesis', async () => {
  assert.equal(piperTextFits('a'.repeat(1600), 'device'), true);
  assert.equal(piperTextFits('a'.repeat(1601), 'device'), false);
  assert.equal(piperTextFits('a'.repeat(5000), 'piper'), true);
  assert.throws(() => assertPiperText('  ', 'piper'));
  const calls: string[] = [];
  const adapters = { device: async () => { calls.push('device'); return 'local'; }, piper: async () => { calls.push('piper'); return 'worker'; } };
  const result = await synthesizeAutomaticThorsten('cached', true, 'a'.repeat(1601), adapters);
  assert.deepEqual(result, { recording: 'worker', engine: 'piper', switched: false });
  // An unloaded worker has no verified model cache; never authorize a download.
  await assert.rejects(synthesizeAutomaticThorsten('unloaded', true, 'a'.repeat(1601), adapters));
  await assert.rejects(synthesizeAutomaticThorsten('unreachable', true, 'a'.repeat(1601), adapters));
  await assert.rejects(synthesizeAutomaticThorsten('loaded', true, 'a'.repeat(5001), adapters));
  await assert.rejects(synthesizeAutomaticThorsten('loaded', true, ' ', adapters));
  assert.deepEqual(calls, ['piper']);
});

test('studio operation ownership rejects overlap and old async completion after remount', () => {
  const lease = new StudioOperationLease();
  assert.equal(lease.begin(), undefined);
  lease.mount();
  const old = lease.begin()!;
  assert.equal(lease.owns(old), true);
  assert.equal(lease.begin(), undefined);
  lease.dispose();
  assert.equal(old.signal.aborted, true);
  lease.mount();
  const current = lease.begin()!;
  assert.equal(lease.owns(old), false);
  assert.equal(lease.finish(old), false);
  assert.equal(lease.owns(current), true);
  assert.equal(lease.finish(current), true);
  assert.equal(lease.finish(current), false);
});

test('clip counts distinguish verified archive reuse from a new archive write', async () => {
  const scenes = ['a', 'b', 'c'].map(id => ({ id, title: id, durationSec: 5 }));
  const counts: ClipPreparationCounts[] = [];
  const requested: string[] = [];
  const saved: string[] = [];
  const clips = await prepareFullSceneClips(scenes, {
    findArchived: async scene => scene.id === 'a' ? '/archive/a' : undefined,
    generate: async scene => {
      requested.push(scene.id);
      return scene.id === 'b' ? { archive: '/archive/b' } : new Blob(['fixture']);
    },
    measure: async () => 5,
    archive: async scene => { saved.push(scene.id); return '/archive/' + scene.id; },
  }, (_completed, _total, progress) => counts.push(progress));
  assert.deepEqual([...clips.keys()], ['a', 'b', 'c']);
  assert.deepEqual(requested, ['b', 'c']);
  assert.deepEqual(saved, ['c']);
  assert.deepEqual(counts, [{ reused: 1, newlyArchived: 0 }, { reused: 2, newlyArchived: 0 }, { reused: 2, newlyArchived: 1 }]);
});

test('invalid clip plan stops before archive or generation work', async () => {
  let calls = 0;
  const services = { findArchived: async () => { calls++; return undefined; }, generate: async () => { calls++; return new Blob(['fixture']); }, measure: async () => 5, archive: async () => '/unused' };
  const valid = { id: 'a', title: 'A', durationSec: 5 };
  await assert.rejects(prepareFullSceneClips([valid, { ...valid, id: ' ' }], services));
  await assert.rejects(prepareFullSceneClips(Array.from({ length: LTX_MAX_SCENES + 1 }, (_, i) => ({ ...valid, id: String(i) })), services));
  await assert.rejects(prepareFullSceneClips([valid, { ...valid, id: 'b', durationSec: 11 }], services));
  assert.equal(calls, 0);
});
