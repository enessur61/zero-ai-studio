import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { clearStableIdempotencyKey, getStableIdempotencyKey, ApiRequestError, PiperUnavailableError, requestPiperVoiceover, apiRequest } from '../lib/api.ts';

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

await test('private storage denial preserves the page-local key including a key first read from storage', async () => {
  const url = '/api/image/private-storage-test', payload = '{"prompt":"recover"}';
  const backing = new MemoryStorage();
  let denied = false, n = 0;
  const blocked = {
    getItem(key: string) { if (denied) throw new DOMException('private storage', 'SecurityError'); return backing.getItem(key); },
    setItem(key: string, value: string) { if (denied) throw new DOMException('private storage', 'SecurityError'); backing.setItem(key, value); },
    removeItem(key: string) { if (denied) throw new DOMException('private storage', 'SecurityError'); backing.removeItem(key); },
  };
  const create = () => `private-${++n}`;
  const first = await getStableIdempotencyKey(url, payload, blocked, create);
  denied = true;
  assert.equal(await getStableIdempotencyKey(url, payload, blocked, create), first);
  assert.equal(n, 1);
  const secondBody = '{"prompt":"new"}';
  const second = await getStableIdempotencyKey(url, secondBody, blocked, create);
  assert.equal(await getStableIdempotencyKey(url, secondBody, blocked, create), second);
  denied = false;
  assert.equal(await getStableIdempotencyKey(url, payload, blocked, create), first);
  const restoredBody = '{"prompt":"restored"}';
  const restoredStorageKey = `zero:idempotency:${createHash('sha256').update(`${url}\n${restoredBody}`).digest('hex')}`;
  backing.setItem(restoredStorageKey, 'restored-from-storage');
  assert.equal(await getStableIdempotencyKey(url, restoredBody, blocked, create), 'restored-from-storage');
  denied = true;
  assert.equal(await getStableIdempotencyKey(url, restoredBody, blocked, create), 'restored-from-storage');
});

await test('a late successful acknowledgement cannot clear a newer retry key', async () => {
  const url = '/api/image/late-ack-test', payload = '{"prompt":"same"}';
  const originalFetch = globalThis.fetch;
  const requests: { key: string | null; resolve: (value: Response) => void }[] = [];
  const waiters = new Map<number, () => void>();
  function waitFor(count: number) { return requests.length >= count ? Promise.resolve() : new Promise<void>(resolve => waiters.set(count, resolve)); }
  try {
    globalThis.fetch = async (_input, init) => new Promise<Response>(resolve => {
      requests.push({key: new Headers(init?.headers).get('Idempotency-Key'), resolve});
      waiters.get(requests.length)?.();
    });
    const request = () => apiRequest(url, {method: 'POST', body: payload});
    // Both calls await an asynchronous payload hash. Either one can reach
    // the fetch fixture first. Acknowledge in actual arrival order while
    // keeping the other call pending through the new reservation.
    const initial = [request(), request()];
    await waitFor(2);
    assert.ok(requests[0].key);
    assert.equal(requests[1].key, requests[0].key);
    requests[0].resolve(Response.json({ok: true})); await Promise.race(initial);
    const current = request(); await waitFor(3);
    assert.notEqual(requests[2].key, requests[0].key);
    requests[1].resolve(Response.json({ok: true})); await Promise.all(initial);
    const retry = request(); await waitFor(4);
    requests[2].resolve(Response.json({ok: true})); requests[3].resolve(Response.json({ok: true}));
    await Promise.all([current, retry]);
    assert.equal(requests[3].key, requests[2].key, 'late completion must not release a newer reservation');
    const backing = new MemoryStorage();
    const original = await getStableIdempotencyKey(url, payload, backing, () => 'persisted-old-key');
    await clearStableIdempotencyKey(url, payload, backing, original);
    const currentKey = await getStableIdempotencyKey(url, payload, backing, () => 'persisted-new-key');
    await clearStableIdempotencyKey(url, payload, backing, original);
    assert.equal(await getStableIdempotencyKey(url, payload, backing), currentKey);
  } finally { globalThis.fetch = originalFetch; }
});

const storage = new MemoryStorage();
let generated = 0;
const createKey = () => `stable-test-key-${++generated}`;
const body = JSON.stringify({ prompt: 'retry me', model: 'free-model' });
const first = await getStableIdempotencyKey('/api/image/generate', body, storage, createKey);
const retry = await getStableIdempotencyKey('/api/image/generate', body, storage, createKey);
assert.equal(retry, first, 'same endpoint and exact body reuse the persisted key');
assert.equal(generated, 1, 'retry does not generate another key');

const changedBody = JSON.stringify({ prompt: 'changed prompt', model: 'free-model' });
const changed = await getStableIdempotencyKey('/api/image/generate', changedBody, storage, createKey);
assert.notEqual(changed, first, 'changed payload gets a different key');
const changedEndpoint = await getStableIdempotencyKey('/api/audio/tts', body, storage, createKey);
assert.notEqual(changedEndpoint, first, 'different endpoint gets a different key');

await clearStableIdempotencyKey('/api/image/generate', body, storage);
const afterSuccess = await getStableIdempotencyKey('/api/image/generate', body, storage, createKey);
assert.notEqual(afterSuccess, first, 'successful completion clears the retry key for a future intentional request');

const replayError = new ApiRequestError('already exists', 409, {
  code: 'OPERATION_REPLAY', operation: { operationId: '00000000-0000-4000-8000-000000000001', status: 'RESERVED' },
});
assert.equal(replayError.code, 'OPERATION_REPLAY');
assert.equal(replayError.operation?.status, 'RESERVED');
console.log('ZERO client idempotency tests passed (stable retries, changed-payload isolation, cleanup, replay metadata).');

{
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; key: string | null }> = [];
  const wav = { audioDataUrl: 'data:audio/wav;base64,UklGRg==', modelUsed: 'Piper', costEur: 0, paidFallback: false };
  const responses: Response[] = [
    Response.json({ status: 'processing', retryAfterSeconds: 2 }, { status: 202 }),
    Response.json(wav),
    Response.json(wav),
    Response.json({ ...wav, costEur: 1 }),
    Response.json(wav),
    Response.json({ status: 'released', error: 'Auftrag freigegeben' }, { status: 409 }),
    Response.json(wav),
    Response.json({ status: 'processing' }, { status: 202 }),
    Response.json(wav),
  ];
  try {
    globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), key: new Headers(init?.headers).get('Idempotency-Key') });
      const response = responses.shift();
      if (!response) throw new Error('Unexpected extra request or provider fallback');
      return response;
    };
    const completed = await requestPiperVoiceover('  German pending fixture  ');
    assert.equal(completed.audioDataUrl, wav.audioDataUrl);
    assert.ok(calls[0].key);
    assert.equal(calls[1].key, calls[0].key, 'pending reply keeps the same synthesis key');
    await requestPiperVoiceover('German pending fixture');
    assert.notEqual(calls[2].key, calls[1].key, 'a successful WAV clears its retry key');

    await assert.rejects(() => requestPiperVoiceover('German cost fixture'), /kein bestätigtes kostenloses WAV-Ergebnis/);
    await requestPiperVoiceover('German cost fixture');
    assert.equal(calls[4].key, calls[3].key, 'unverified result must not clear its retry key');

    await assert.rejects(() => requestPiperVoiceover('German released fixture'), /Auftrag freigegeben/);
    await requestPiperVoiceover('German released fixture');
    assert.notEqual(calls[6].key, calls[5].key, 'a definitive released reservation allows a later deliberate request');

    const body = JSON.stringify({ text: 'direct Piper pending fixture', speed: 0.96 });
    await apiRequest('/api/audio/tts/piper', { method: 'POST', body });
    await apiRequest('/api/audio/tts/piper', { method: 'POST', body });
    assert.equal(calls[8].key, calls[7].key, 'the generic API client also retains pending Piper keys');
    assert.equal(calls.length, 9);
    assert.ok(calls.every(call => call.url === '/api/audio/tts/piper'), 'never call a fallback provider');
    assert.equal(responses.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
}
console.log('ZERO Piper client tests passed (pending/replay, free WAV validation, released reservation, no fallback).');

{
  const originalFetch = globalThis.fetch;
  const keys: Array<string | null> = [];
  const wav = { audioDataUrl: 'data:audio/wav;base64,UklGRg==', modelUsed: 'Piper', costEur: 0, paidFallback: false };
  let remainingPending = 4;
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), '/api/audio/tts/piper');
      keys.push(new Headers(init?.headers).get('Idempotency-Key'));
      if (remainingPending-- > 0) return Response.json({ status: 'processing', retryAfterSeconds: 0 }, { status: 202 });
      return Response.json(wav);
    };
    await assert.rejects(() => requestPiperVoiceover('bounded pending fixture'), /verarbeitet diesen Auftrag noch/);
    assert.equal(keys.length, 4, 'one initial request plus three retries');
    assert.ok(keys[0]);
    assert.ok(keys.every(key => key === keys[0]));
    assert.equal((await requestPiperVoiceover('bounded pending fixture')).audioDataUrl, wav.audioDataUrl);
    assert.equal(keys[4], keys[0], 'manual recovery preserves the original key after exhausting retries');
  } finally { globalThis.fetch = originalFetch; }
}

{
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  const keys: Array<string | null> = [];
  const wav = { audioDataUrl: 'data:audio/wav;base64,UklGRg==', modelUsed: 'Piper', costEur: 0, paidFallback: false };
  let first = true;
  try {
    globalThis.fetch = async (_input, init) => {
      keys.push(new Headers(init?.headers).get('Idempotency-Key'));
      if (first) {
        first = false;
        setTimeout(() => controller.abort(), 20);
        return Response.json({ status: 'processing', retryAfterSeconds: 5 }, { status: 202 });
      }
      return Response.json(wav);
    };
    await assert.rejects(() => requestPiperVoiceover('abort during retry delay fixture', controller.signal), (error: Error) => error.name === 'AbortError');
    assert.equal(keys.length, 1, 'aborting the delay prevents follow-up requests');
    await requestPiperVoiceover('abort during retry delay fixture');
    assert.equal(keys[1], keys[0], 'cancelled recovery keeps the original key');
    await assert.rejects(() => requestPiperVoiceover('already aborted fixture', controller.signal), (error: Error) => error.name === 'AbortError');
    assert.equal(keys.length, 2, 'pre-aborted request sends no network request');
  } finally { globalThis.fetch = originalFetch; }
}

{
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const keys: Array<string | null> = [];
  try {
    // Accelerate only the 30s recovery deadline; leave the request timeout untouched.
    globalThis.setTimeout = ((fn: (...args: any[]) => void, ms?: number, ...args: any[]) =>
      originalSetTimeout(fn, ms === 30_000 ? 1050 : ms, ...args)) as typeof setTimeout;
    globalThis.fetch = async (_input, init) => {
      keys.push(new Headers(init?.headers).get('Idempotency-Key'));
      if (keys.length === 1) return Response.json({ status: 'processing', retryAfterSeconds: 1 }, { status: 202 });
      return new Promise<Response>((_resolve, reject) => {
        if (init?.signal?.aborted) reject(new DOMException('Aborted', 'AbortError'));
        else init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    };
    await assert.rejects(() => requestPiperVoiceover('recovery deadline fixture'), /verarbeitet diesen Auftrag noch/);
    assert.equal(keys.length, 2, 'recovery deadline cancels the in-flight retry');
    assert.equal(keys[1], keys[0]);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalSetTimeout; }
}
console.log('ZERO Piper automatic recovery tests passed (same key, retry cap, caller abort, deadline).');

{
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const keys: Array<string | null> = [];
  try {
    globalThis.setTimeout = ((fn: (...args: any[]) => void, ms?: number, ...args: any[]) =>
      originalSetTimeout(fn, ms === 60_000 ? 20 : ms, ...args)) as typeof setTimeout;
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), '/api/audio/tts/piper');
      keys.push(new Headers(init?.headers).get('Idempotency-Key'));
      if (keys.length > 1) return Response.json({ audioDataUrl: 'data:audio/wav;base64,UklGRg==', modelUsed: 'Piper', costEur: 0, paidFallback: false });
      return new Promise<Response>((_resolve, reject) => {
        if (init?.signal?.aborted) reject(new DOMException('Aborted', 'AbortError'));
        else init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    };
    await assert.rejects(() => requestPiperVoiceover('initial deadline fixture'), (error: Error) => error instanceof PiperUnavailableError);
    assert.equal(keys.length, 1);
    await requestPiperVoiceover('initial deadline fixture');
    assert.ok(keys[0]);
    assert.equal(keys[1], keys[0]);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalSetTimeout; }
}


{
  // Deletion retries must reuse the same idempotency key: PostgreSQL may have
  // removed the project even though external worker cleanup returned 503.
  const originalFetch = globalThis.fetch;
  const keys: Array<string | null> = [];
  let calls = 0;
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), '/api/projects/proj-test-delete');
      assert.equal(init?.method, 'DELETE');
      keys.push(new Headers(init?.headers).get('Idempotency-Key'));
      calls += 1;
      return calls === 1
        ? Response.json({ error: 'Worker cleanup pending' }, { status: 503 })
        : Response.json({ ok: true, projects: [], characters: [], deletedCharacterCount: 1 });
    };
    await assert.rejects(() => apiRequest('/api/projects/proj-test-delete', { method: 'DELETE' }), /Worker cleanup pending/);
    const result = await apiRequest<{ ok: boolean }>('/api/projects/proj-test-delete', { method: 'DELETE' });
    assert.equal(result.ok, true);
    assert.ok(keys[0] && keys[0].length >= 8);
    assert.equal(keys[1], keys[0], 'recovery retries must retain the exact DELETE key');
    await apiRequest('/api/projects/proj-test-delete', { method: 'DELETE' });
    assert.notEqual(keys[2], keys[0], 'successful deletion must release its retry key');
    assert.equal(keys.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
}
console.log('ZERO project deletion retry keys verified (503 recovery, success, key release).');

{
  const original = globalThis.fetch;
  const keys: (string | null)[] = [];
  try {
    globalThis.fetch = async (_input, init) => {
      keys.push(new Headers(init?.headers).get('Idempotency-Key'));
      return Response.json({ error: 'cleanup pending' }, { status: keys.length === 1 ? 503 : keys.length === 2 ? 202 : 200 });
    };
    const remove = () => apiRequest('/api/projects/v10-fixture', { method: 'DELETE' });
    await assert.rejects(remove, /cleanup pending/);
    await remove(); await remove(); await remove();
    assert.ok(keys[0]); assert.equal(keys[0], keys[1]); assert.equal(keys[1], keys[2]); assert.notEqual(keys[2], keys[3]);
  } finally { globalThis.fetch = original; }
}
console.log('V10 project deletion retry identity verified');
