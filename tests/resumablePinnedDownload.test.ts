import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { downloadPinnedArtifact, readCachedPinnedArtifact } from '../lib/resumablePinnedDownload.ts';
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

test('cache-only uses fully verified artifacts, never fetches or mutates a cache', async () => {
  const cache = memoryCache();
  let requests = 0;
  const fetcher = async () => { requests++; throw Error('network forbidden'); };
  const options = { cache, signal: signal(), fetcher, cacheOnly: true };
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, options), /Kein Download/);
  assert.equal(cache.items.size, 0);
  cache.items.set(url, new Response(data));
  assert.deepEqual(new Uint8Array(await downloadPinnedArtifact(url, data.length, hash, options)), data);
  const corrupt = data.slice(); corrupt[10] ^= 1;
  cache.items.set(url, new Response(corrupt));
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, options), /Kein Download/);
  assert.deepEqual(new Uint8Array(await cache.items.get(url)!.clone().arrayBuffer()), corrupt);
  assert.equal(requests, 0);
});
test('read-only proof recovers complete resumable parts but not incomplete or corrupt parts', async () => {
  const cache = memoryCache();
  const key = (i: number) => {
    const part = new URL(url); part.searchParams.set('__zero_pinned_part', `${hash}-${data.length}-${i}`); return part.href;
  };
  for (let i=0;i<2;i++) cache.items.set(key(i),new Response(data.slice(i*block,(i+1)*block)));
  assert.equal(await readCachedPinnedArtifact(url,data.length,hash,{cache,signal:signal()}),undefined);
  cache.items.set(key(2),new Response(data.slice(2*block)));
  assert.deepEqual(new Uint8Array((await readCachedPinnedArtifact(url,data.length,hash,{cache,signal:signal()}))!),data);
  assert.equal(cache.items.size,3);
  cache.items.set(key(2),new Response(new Uint8Array(23)));
  assert.equal(await readCachedPinnedArtifact(url,data.length,hash,{cache,signal:signal()}),undefined);
  assert.equal(cache.items.size,3);
  const abort = new AbortController();abort.abort();
  await assert.rejects(readCachedPinnedArtifact(url,data.length,hash,{cache,signal:abort.signal}),{name:'AbortError'});
});

test('cache-only proof honors an abort during a cache read and leaves all data untouched', async () => {
  const controller = new AbortController();
  const cache = { match: async () => { controller.abort(); return new Response(data); } };
  await assert.rejects(readCachedPinnedArtifact(url,data.length,hash,{cache,signal:controller.signal}),{name:'AbortError'});
});

test('denied or unavailable resumed artifact preserves cached parts without a second request', async () => {
  for (const status of [401, 403, 404, 500, 503]) {
    const cache = memoryCache();
    await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => streamPart(data.slice(0, block)) }));
    const before = [...cache.items.keys()];
    let calls = 0, cancelled = false;
    await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => {
      calls++;
      return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status });
    } }), new RegExp(String(status)));
    assert.equal(calls, 1, `HTTP ${status} must not start a full download`);
    assert.deepEqual([...cache.items.keys()], before);
    assert.equal(cancelled, true);
  }
});

test('a rejected full restart after ambiguous range keeps previously stored blocks', async () => {
  const cache = memoryCache();
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async () => streamPart(data.slice(0, block)) }));
  const before = [...cache.items.keys()];
  let calls = 0;
  await assert.rejects(downloadPinnedArtifact(url, data.length, hash, { cache, signal: signal(), fetcher: async (_url, init) => {
    calls++;
    return new Headers(init?.headers).has('range') ? streamPart(data.slice(block), 206) : new Response(null, {status:503});
  } }), /503/);
  assert.equal(calls, 2);
  assert.deepEqual([...cache.items.keys()], before);
});

test('aborting a model request releases the caller even before a late fetch settles', async () => {
  const controller = new AbortController();
  let resolveResponse!: (response: Response) => void, started = false, cancelled = false;
  const late = new Promise<Response>(resolve => { resolveResponse = resolve; });
  const cache = memoryCache();
  const result = downloadPinnedArtifact(url, data.length, hash, { cache, signal: controller.signal, fetcher: () => { started = true; return late; } });
  const outcome = result.then(() => 'success', e => e.name);
  try {
    for (let i=0; i<10 && !started; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(started, true);
    controller.abort();
    const bounded = await Promise.race([outcome, new Promise(resolve => setTimeout(() => resolve('stalled'), 50))]);
    assert.equal(bounded, 'AbortError');
    resolveResponse(new Response(new ReadableStream({cancel() { cancelled = true; }})));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancelled, true);
    assert.equal(cache.items.size, 0);
  } finally { controller.abort(); resolveResponse(new Response(null)); await outcome; }
});

test('aborting a stalled streaming body keeps complete previously downloaded blocks', async () => {
  const controller = new AbortController(), cache = memoryCache();
  let notified = false, cancelled = false;
  const body = new ReadableStream({ start(c) { c.enqueue(data.slice(0, block)); }, cancel() { cancelled = true; } });
  const result = downloadPinnedArtifact(url, data.length, hash, { cache, signal: controller.signal,
    fetcher: async () => new Response(body), progress: received => { if (received === block) notified = true; } });
  const outcome = result.then(() => 'success', e => e.name);
  try {
    for(let i=0; i<20 && !notified; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(notified, true);
    // Let reader.read() become pending before cancelling.
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    assert.equal(await Promise.race([outcome, new Promise(resolve => setTimeout(() => resolve('stalled'), 50))]), 'AbortError');
    assert.equal(cache.items.size, 1);
    assert.equal(cancelled, true);
  } finally { controller.abort(); }
});
