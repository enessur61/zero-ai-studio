import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFilmTextSession, normalizeDirectorGroupTiming, type FilmTextProvider } from '../server/filmDirectorExecution.ts';

test('failed provider is not retried across groups; successful route remains preferred', async () => {
  const run = createFilmTextSession();
  const calls: FilmTextProvider[] = [];
  let checks = 0;
  const select = async (allowed: ReadonlySet<FilmTextProvider>, preferred: FilmTextProvider | undefined) => {
    checks++;
    const provider = preferred && allowed.has(preferred) ? preferred : [...allowed][0];
    return { provider, execute: async () => {
      calls.push(provider);
      if (provider === 'opencode') throw Error('unavailable');
      return provider;
    } };
  };
  assert.equal(await run(select), 'cloudflare');
  assert.equal(await run(select), 'cloudflare');
  assert.equal(await run(select), 'cloudflare');
  assert.deepEqual(calls, ['opencode', 'cloudflare', 'cloudflare', 'cloudflare']);
  assert.equal(checks, 4);
});

test('preferred route does not override fresh eligibility and separate drafts are isolated', async () => {
  const run = createFilmTextSession();
  await run(async () => ({ provider: 'gemini', execute: async () => 'first' }));
  assert.equal(await run(async (allowed, preferred) => {
    assert.equal(preferred, 'gemini');
    assert.ok(allowed.has('cloudflare'));
    return { provider: 'cloudflare', execute: async () => 'eligible' };
  }), 'eligible');
  const other = createFilmTextSession();
  await other(async (allowed, preferred) => {
    assert.equal(preferred, undefined);
    assert.equal(allowed.size, 3);
    return { provider: 'opencode', execute: async () => 'new' };
  });
});

test('abort, invalid selection and overlapping calls cannot start another provider', async () => {
  const run = createFilmTextSession();
  let calls = 0;
  await assert.rejects(run(async () => ({ provider: 'opencode', execute: async () => {
    calls++; throw new DOMException('cancelled', 'AbortError');
  } })), { name: 'AbortError' });
  assert.equal(calls, 1);
  await assert.rejects(run(async () => ({ provider: 'opencode', execute: async () => { calls++; } })), /Nicht freigegebener/);
  assert.equal(calls, 1);
  let release!: () => void;
  const pending = run(async () => ({ provider: 'gemini', execute: () => new Promise<void>(resolve => { release = resolve; }) }));
  await assert.rejects(run(async () => assert.fail('overlap')), /Reihenfolge/);
  release(); await pending;
});

test('empty eligible set does not cause a provider call', async () => {
  await assert.rejects(createFilmTextSession()(async () => undefined), /kein konfiguriertes/);
});

test('valid authored group timing survives and only an invalid group is repaired', () => {
  const first = [5, 6, 9, 10].map((durationSec, index) => ({ durationSec, title: `first${index}` }));
  const second = [2, 20, 7, 7].map((durationSec, index) => ({ durationSec, title: `second${index}` }));
  const combined = [...normalizeDirectorGroupTiming(first, 30, 10), ...normalizeDirectorGroupTiming(second, 29, 10)];
  assert.deepEqual(combined.map(scene => scene.durationSec), [5, 6, 9, 10, 8, 7, 7, 7]);
  assert.deepEqual(combined.map(scene => scene.title), [...first, ...second].map(scene => scene.title));
  assert.equal(second[0].durationSec, 2);
});

test('short final group, storyboard and impossible timing are handled locally', () => {
  assert.deepEqual(normalizeDirectorGroupTiming([{durationSec: 1}], 9, 10), [{durationSec: 9}]);
  assert.deepEqual(normalizeDirectorGroupTiming([{durationSec: 23}, {durationSec: 34}], 57, 1200), [{durationSec: 23}, {durationSec: 34}]);
  for (const [seconds, max] of [[4, 10], [11, 10], [5, 4], [5.5, 10]]) {
    assert.throws(() => normalizeDirectorGroupTiming([{durationSec: 5}], seconds, max), RangeError);
  }
});

test('actual Director batch pipeline preserves correct groups and repairs only the faulty group', async () => {
  const { generateDirectorDraftInBatches } = await import('../server/filmDirectorBatch.ts');
  const starts: number[] = [];
  const result = await generateDirectorDraftInBatches(9, 65, 10, async batch => {
    starts.push(batch.start);
    if (batch.start === 9) assert.match(batch.context, /Szene 8/);
    const timings = batch.start === 1 ? [5, 6, 9, 10] : batch.start === 5 ? [2, 20, 7, 7] : [1];
    return { title: 'Film', logline: 'Prämisse', concept: 'Konzept', story: 'Handlung', screenplay: '',
      scenes: timings.map((durationSec, index) => ({ title: `Szene ${batch.start + index}`, location: 'Ort', timeOfDay: 'Nacht', durationSec,
        narrationText: 'Text', imagePrompt: 'Night', videoPrompt: 'Walk forward' })) };
  });
  assert.deepEqual(starts, [1, 5, 9]);
  assert.deepEqual(result.scenes.map(scene => scene.durationSec), [5, 6, 9, 10, 7, 7, 7, 7, 7]);
  assert.match(result.screenplay, /Szene 1[\s\S]*Szene 9/);
});
