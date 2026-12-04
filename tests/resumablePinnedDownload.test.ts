import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { downloadPinnedArtifact } from '../lib/resumablePinnedDownload.ts';
const block = 1024 * 1024;
const data = new Uint8Array(block * 2 + 23).map((_, i) => i % 251);
const hash = createHash('sha256').update(data).digest('hex');
const url = 'https://example.invalid/pinned.onnx';
function memoryCache() {
  const items = new Map<string, Response>();
  return { items, match: async (key: string) => items.get(key)?.clone(), put: async (key: string, value: Response) => { items.set(key, value.clone()); }, delete: async (key: string) => items.delete(key) };
}
function streamPart(bytes: Uint8Array, status = 200, headers?: HeadersInit) {
  return new Response(bytes, { status, headers });
}
const signal = () => new AbortController().signal;
test('short stream persists complete block; next request resumes from exact offset', async () => {
  const cache = memoryCache();
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => streamPart(data.slice(0, block + 5)) }), /unterbrochen/);
  assert.equal(cache.items.size, 1);
  let range: string | null = null;
  const actual = await downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async (_url, init) => { range = new Headers(init?.headers).get('range'); return streamPart(data.slice(block), 206, { 'content-range': `bytes ${block}-${data.length - 1}/${data.length}` }); } });
  assert.equal(range, `bytes=${block}-`);
  assert.deepEqual(new Uint8Array(actual), data);
  assert.equal(cache.items.size, 1);
  assert.ok(cache.items.has(url));
  const hit = await downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => { throw Error('unexpected network'); } });
  assert.deepEqual(new Uint8Array(hit), data);
});
test('ignored Range uses full response without appending stale bytes', async () => {
  const cache = memoryCache();
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => streamPart(data.slice(0, block)) }));
  const actual = await downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => streamPart(data) });
  assert.deepEqual(new Uint8Array(actual), data);
});
test('unverified range offset restarts once and never uses suspect body', async () => {
  const cache = memoryCache();
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => streamPart(data.slice(0, block)) }));
  let calls = 0;
  const actual = await downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async (_url, init) => { calls++; return new Headers(init?.headers).has('range') ? streamPart(data.slice(block), 206) : streamPart(data); } });
  assert.equal(calls, 2);
  assert.deepEqual(new Uint8Array(actual), data);
});
test('corrupt data rejected and cached blocks removed', async () => {
  const cache = memoryCache();
  const corrupt = data.slice(); corrupt[10] ^= 1;
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => streamPart(corrupt) }), /Prüfsumme/);
  assert.equal(cache.items.size, 0);
});
test('429 never retries or restarts an existing partial download', async () => {
  const cache = memoryCache();
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => streamPart(data.slice(0, block)) }));
  let calls = 0;
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => { calls++; return new Response(null, {status:429}); } }), /429/);
  assert.equal(calls, 1); assert.equal(cache.items.size, 1);
});
test('missing cache is safe and complete length is mandatory', async () => {
  const actual = await downloadPinnedArtifact(url, data.length, hash, { signal: signal(), fetcher: async () => streamPart(data) });
  assert.deepEqual(new Uint8Array(actual), data);
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { signal: signal(), fetcher: async () => streamPart(new Uint8Array(data.length + 1)) }), /Größe/);
});
