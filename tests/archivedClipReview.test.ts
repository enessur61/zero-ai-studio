import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectArchivedClipQuality } from '../lib/clipQuality.ts';

function fixture(mode: 'moving' | 'static' | 'no-canvas' | 'pixel-error' | 'decode-error' | 'abort', controller?: AbortController) {
  const samples: number[] = [], seeks: number[] = [];
  let loads = 0;
  class Video extends EventTarget {
    duration = 10; videoWidth = 512; videoHeight = 768; readyState = 2; seeking = false;
    src = ''; muted = false; playsInline = false; preload = ''; time = 0; released = false;
    get currentTime() { return this.time; }
    set currentTime(t: number) {
      this.time = t; seeks.push(t);
      if (mode === 'abort') controller?.abort();
      else this.dispatchEvent(new Event(mode === 'decode-error' ? 'error' : 'seeked'));
    }
    load() { if (this.src) { loads++; this.dispatchEvent(new Event('loadeddata')); } }
    pause() {}
    removeAttribute() { this.src = ''; this.released = true; }
  }
  const video = new Video();
  const canvas = { width: 0, height: 0, getContext: () => mode === 'no-canvas' ? null : ({
    drawImage: () => samples.push(video.time),
    getImageData: () => {
      if (mode === 'pixel-error') throw Error('canvas inaccessible');
      const level = mode === 'static' ? 20 : Math.round(video.time * 20);
      return { data: Uint8ClampedArray.from([level, level, level, 255]) };
    },
  }) };
  return { video, canvas, samples, seeks, loads: () => loads,
    createVideo: () => video as unknown as HTMLVideoElement, createCanvas: () => canvas as unknown as HTMLCanvasElement };
}

test('archived clip reviewer uses the authored cut and a single decoder pass', async () => {
  const f = fixture('moving');
  const report = await inspectArchivedClipQuality('/archive/one', 6, undefined, f.createVideo, f.createCanvas);
  assert.equal(report.duration, 10); assert.equal(report.motion?.nearStatic, false);
  assert.deepEqual(f.samples, [0, 3, 5.95]); assert.deepEqual(f.seeks, [3, 5.95]);
  assert.equal(f.loads(), 1); assert.ok(f.video.released); assert.equal(f.canvas.width, 0);
});

test('static archives produce a diagnostic rather than a regeneration instruction', async () => {
  const f = fixture('static');
  const report = await inspectArchivedClipQuality('/archive/still', 8, undefined, f.createVideo, f.createCanvas);
  assert.deepEqual(report.motion, { meanFrameDifference: 0, nearStatic: true, featurelessFrames: 3 });
  assert.equal(f.loads(), 1);
});

test('unavailable pixel diagnostics do not weaken the existing three-frame decode', async () => {
  for (const mode of ['no-canvas', 'pixel-error'] as const) {
    const f = fixture(mode);
    const report = await inspectArchivedClipQuality('/archive/one', 6, undefined, f.createVideo, f.createCanvas);
    assert.equal(report.motion, undefined); assert.equal(report.duration, 10);
    assert.deepEqual(f.seeks, [3, 5.95]); assert.equal(f.loads(), 1); assert.ok(f.video.released);
  }
});

test('decode errors and cancellation are terminal and clean up resources', async () => {
  const bad = fixture('decode-error');
  await assert.rejects(inspectArchivedClipQuality('/archive/bad', 6, undefined, bad.createVideo, bad.createCanvas), /Frame/);
  assert.ok(bad.video.released); assert.equal(bad.canvas.width, 0);
  const controller = new AbortController(), aborted = fixture('abort', controller);
  await assert.rejects(inspectArchivedClipQuality('/archive/aborted', 6, controller.signal, aborted.createVideo, aborted.createCanvas), { name: 'AbortError' });
  assert.ok(aborted.video.released); assert.equal(aborted.canvas.width, 0);
});

// Read-only recovery path for immutable archive IDs. The fake decoder below
// deliberately rejects remote URLs; the existing three frame checks remain.
import { acquireProjectVideoDecodeSource, MAX_LOCAL_ARCHIVE_DECODE_BYTES } from '../lib/projectVideoDecodeSource.ts';
import { probeProjectVideoAccess } from '../lib/projectVideoRecovery.ts';
const archiveUrl = '/api/projects/project-1/videos/10000000-0000-8000-8000-000000000001';
const archiveBytes = new Uint8Array(2048);
archiveBytes.set(new TextEncoder().encode('ftyp'), 4);
const archiveHash = Buffer.from(await crypto.subtle.digest('SHA-256', archiveBytes)).toString('hex');
const archiveHeaders = { 'content-type': 'video/mp4', 'content-length': String(archiveBytes.length), etag: `"${archiveHash}"` };
function archiveResponse(headers: HeadersInit = archiveHeaders, bytes = archiveBytes, status = 200) {
  return new Response(bytes, { status, headers });
}

test('one authenticated full-file read creates an exact verified local media URL and releases it', async () => {
  let requests = 0;
  const source = await acquireProjectVideoDecodeSource(archiveUrl, undefined, async (input, init) => {
    requests++;
    assert.equal(String(input), `${archiveUrl}?download=1`);
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.cache, 'no-store');
    assert.equal(new Headers(init?.headers).get('range'), null);
    return archiveResponse();
  });
  assert.equal(requests, 1);
  assert.match(source.url, /^blob:/);
  assert.deepEqual(new Uint8Array(await (await fetch(source.url)).arrayBuffer()), archiveBytes);
  source.release(); source.release();
  await assert.rejects(fetch(source.url));
});

test('untrusted URLs are not fetched and large archives keep native bounded streaming', async () => {
  for (const url of ['https://other.invalid' + archiveUrl, archiveUrl + '?x=1', '/api/projects/p/videos/not-an-asset']) {
    const source = await acquireProjectVideoDecodeSource(url, undefined, async () => { throw Error('unexpected network read'); });
    assert.equal(source.url, url); source.release();
  }
  let cancelled = false;
  const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
    headers: { ...archiveHeaders, 'content-length': String(MAX_LOCAL_ARCHIVE_DECODE_BYTES + 1) },
  });
  const large = await acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => response);
  assert.equal(large.url, archiveUrl);
  assert.equal(cancelled, true);
});

test('partial, unavailable, malformed and corrupted archives fail closed', async () => {
  for (const status of [206, 401, 403, 404, 503]) {
    await assert.rejects(acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => archiveResponse(archiveHeaders, archiveBytes, status)), new RegExp(`HTTP ${status}`));
  }
  await assert.rejects(acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => archiveResponse({ ...archiveHeaders, 'content-type': 'text/html' })), /Dateimetadaten/);
  await assert.rejects(acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => archiveResponse({ ...archiveHeaders, 'content-length': '4096' })), /unvollständiger/);
  await assert.rejects(acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => archiveResponse({ ...archiveHeaders, 'content-length': '1024' })), /Dateigröße/);
  await assert.rejects(acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => archiveResponse({ ...archiveHeaders, etag: '"' + 'a'.repeat(64) + '"' })), /Prüfsumme/);
});

test('abort of a pending archive read discards a late response without creating a local URL', async () => {
  const controller = new AbortController();
  let complete!: (value: Response) => void;
  const pending = acquireProjectVideoDecodeSource(archiveUrl, controller.signal, () => new Promise<Response>(resolve => { complete = resolve; }));
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  let cancelled = false;
  complete(new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: archiveHeaders }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelled, true);
});

test('signed archive quality checks decode all three local frames and revoke the temporary URL', async () => {
  const originalFetch = globalThis.fetch;
  const f = fixture('moving');
  const localUrls: string[] = [];
  const nativeLoad = f.video.load.bind(f.video);
  f.video.load = () => {
    if (f.video.src) {
      assert.match(f.video.src, /^blob:/);
      localUrls.push(f.video.src);
    }
    nativeLoad();
  };
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), `${archiveUrl}?download=1`);
    assert.equal(init?.credentials, 'same-origin');
    return archiveResponse();
  };
  try {
    const report = await inspectArchivedClipQuality(archiveUrl, 6, undefined, f.createVideo, f.createCanvas);
    assert.equal(report.duration, 10);
    assert.deepEqual(f.samples, [0, 3, 5.95]);
    assert.equal(localUrls.length, 1);
    assert.ok(f.video.released);
    await assert.rejects(originalFetch(localUrls[0]));
  } finally { globalThis.fetch = originalFetch; }
});

test('verified local media checks authentication without redundant byte-range requests', async () => {
  let requests = 0;
  const status = await probeProjectVideoAccess('blob:local-media', async (input) => {
    requests++;
    assert.equal(String(input), '/api/auth/status');
    return new Response(JSON.stringify({ authenticated: true }));
  }, undefined, false);
  assert.equal(status, 'ready');
  assert.equal(requests, 1);
  assert.equal(await probeProjectVideoAccess('blob:local-media', async () => new Response(null, { status: 401 }), undefined, false), 'session-expired');
});

test('strict decoder binds server response and actual bytes to the earlier archive proof', async () => {
  const proof = { sha256: archiveHash, sizeBytes: archiveBytes.length, contentType: 'video/mp4' as const };
  const changed = archiveBytes.slice(); changed[100] = 9;
  const changedHash = Buffer.from(await crypto.subtle.digest('SHA-256', changed)).toString('hex');
  const source = await acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => archiveResponse(), proof);
  assert.deepEqual(new Uint8Array(await (await fetch(source.url)).arrayBuffer()), archiveBytes);
  source.release();
  // Even a self-consistent new ETag and payload cannot replace the reviewed take.
  for (const headers of [{ ...archiveHeaders, etag: `"${changedHash}"` },
    { ...archiveHeaders, 'content-length': '4096' }, { ...archiveHeaders, 'content-type': 'video/webm' },
    { ...archiveHeaders, 'content-length': String(MAX_LOCAL_ARCHIVE_DECODE_BYTES + 1) }]) {
    await assert.rejects(acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => archiveResponse(headers, changed), proof), {name:'ProjectVideoIntegrityError'});
  }
  await assert.rejects(acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => archiveResponse(archiveHeaders, changed), proof), /Prüfsumme/);
  await assert.rejects(acquireProjectVideoDecodeSource('blob:unverified', undefined, async () => assert.fail('unexpected fetch'), proof), {name:'ProjectVideoIntegrityError'});
  for (const invalid of [{...proof, sha256:'unknown'}, {...proof, sizeBytes: MAX_LOCAL_ARCHIVE_DECODE_BYTES + 1}, {...proof, sizeBytes: NaN}]) {
    await assert.rejects(acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => assert.fail('invalid proof must not fetch'), invalid), {name:'ProjectVideoIntegrityError'});
  }
});

test('byte proof is copied before async download and cannot be changed by the caller', async () => {
  const proof = { sha256: archiveHash, sizeBytes: archiveBytes.length, contentType: 'video/mp4' as const };
  const source = await acquireProjectVideoDecodeSource(archiveUrl, undefined, async () => {
    proof.sha256 = 'f'.repeat(64);
    return archiveResponse();
  }, proof);
  source.release();
});

test('strict quality review never opens a decoder for a changed archive ETag', async () => {
  const proof = { sha256: archiveHash, sizeBytes: archiveBytes.length, contentType: 'video/mp4' as const };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => archiveResponse({...archiveHeaders, etag: '"' + 'b'.repeat(64) + '"'});
  try {
    await assert.rejects(inspectArchivedClipQuality(archiveUrl, 6, undefined, () => assert.fail('decoder must not open'), undefined, proof), {name:'ProjectVideoIntegrityError'});
  } finally { globalThis.fetch = originalFetch; }
});
