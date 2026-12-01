import assert from 'node:assert/strict';
import { clearStableIdempotencyKey, getStableIdempotencyKey, ApiRequestError, requestPiperVoiceover, apiRequest } from '../lib/api.ts';

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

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
    await assert.rejects(() => requestPiperVoiceover('  German pending fixture  '), /verarbeitet diesen Auftrag noch/);
    const completed = await requestPiperVoiceover('German pending fixture');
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
