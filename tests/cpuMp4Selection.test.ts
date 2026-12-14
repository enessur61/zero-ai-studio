import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseProductionRecorder, cpuMp4Ready, convertRecordedWebmOnOwnServer } from '../lib/cpuMp4Client.ts';
import { videoRecorderMimeCandidates } from '../lib/videoRecorderMime.ts';
const candidates = videoRecorderMimeCandidates(1080, 1920, 24, true, true);
const construct = (mime?: string) => ({ mimeType: mime || 'video/mp4;codecs=vp9,opus' });
const ready = async () => { throw Error('unexpected status request'); };
const only = (...values: string[]) => (mime: string) => values.includes(mime);

test('native AAC wins without checking CPU server', async () => {
  const choice = await chooseProductionRecorder(candidates, only(candidates[0]), construct, true, true, true, true, ready);
  assert.equal(choice.conversion, 'none');
});

test('optional WebM export chooses an explicit WebM profile before generic MP4', async () => {
  const optional = videoRecorderMimeCandidates(1080, 1920, 24, true, false);
  const webm = 'video/webm;codecs=vp8,opus';
  const probe = only('video/mp4', webm);
  const tried: Array<string | undefined> = [];
  const choice = await chooseProductionRecorder(optional, probe, mime => {
    tried.push(mime);
    // The browser reports only a generic hint before the recorder starts.
    return { mimeType: mime ?? '' };
  }, false, true, false, false, ready);
  assert.equal(choice.conversion, 'none');
  assert.equal(choice.mimeType, webm);
  assert.deepEqual(tried, [webm]);
});

test('optional WebM export keeps explicit native MP4 first and the generic MP4 fallback', async () => {
  const optional = videoRecorderMimeCandidates(1080, 1920, 24, true, false);
  const native = await chooseProductionRecorder(optional,
    only(candidates[0], 'video/webm;codecs=vp9,opus', 'video/mp4'), construct, false, true, false, false, ready);
  assert.equal(native.mimeType, candidates[0]);
  const generic = await chooseProductionRecorder(optional, only('video/mp4'), construct, false, true, false, false, ready);
  assert.equal(generic.mimeType, 'video/mp4');
});
test('AVC/Opus remains local when the CPU server is not approved', async () => {
  const choice = await chooseProductionRecorder(candidates, only('video/mp4;codecs=avc1,opus', 'video/webm;codecs=vp8,opus'), construct, true, true, true, false, ready);
  assert.equal(choice.conversion, 'opus-aac');
});

test('qualified AVC/Opus recorder enables local AAC conversion when generic AVC probing fails', async () => {
  const qualified = 'video/mp4;codecs=avc1.42E028,opus';
  const probe = only(qualified, 'video/mp4');
  const choice = await chooseProductionRecorder(candidates, probe, construct, true, true, true, false, ready);
  assert.equal(choice.conversion, 'opus-aac');
  assert.equal(choice.mimeType, qualified);
  const withoutDecoder = await chooseProductionRecorder(candidates, probe, construct, true, true, false, false, ready);
  assert.equal(withoutDecoder.conversion, 'none');
  assert.equal(withoutDecoder.mimeType, 'video/mp4');
});
test('VP9/Opus fallback needs explicit approval and ready server', async () => {
  const probe = only('video/webm;codecs=vp9,opus');
  await assert.rejects(chooseProductionRecorder(candidates, probe, construct, true, true, false, false, ready));
  await assert.rejects(chooseProductionRecorder(candidates, probe, construct, true, true, false, true, async () => false));
  const choice = await chooseProductionRecorder(candidates, probe, construct, true, true, false, true, async () => true);
  assert.equal(choice.conversion, 'webm-cpu');
  assert.equal(choice.mimeType, 'video/webm;codecs=vp9,opus');
});

test('approved CPU fallback wins over Opus remux and an ambiguous MP4 hint, preferring VP8', async () => {
  const made: Array<string | undefined> = [];
  const probe = only('video/mp4', 'video/mp4;codecs=avc1,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus');
  const choice = await chooseProductionRecorder(candidates, probe, mime => { made.push(mime); return {mimeType: mime || 'video/mp4'}; }, true, true, true, true, async () => true);
  assert.equal(choice.conversion, 'webm-cpu');
  assert.deepEqual(made, ['video/webm;codecs=vp8,opus']);
});
test('generic native MP4 remains available without approved CPU fallback', async () => {
  for (const allow of [false, true]) {
    const choice = await chooseProductionRecorder(candidates, only('video/mp4', 'video/webm;codecs=vp8,opus'), construct, true, true, false, allow, async () => false);
    assert.equal(choice.conversion, 'none');
    assert.equal(choice.mimeType, 'video/mp4');
  }
});

test('throwing AVC/Opus probe preserves generic Safari MP4 fallback', async () => {
  const probe = (mime: string) => {
    if (mime === 'video/mp4;codecs=avc1,opus') throw Error('codec probe unavailable');
    return mime === 'video/mp4';
  };
  const choice = await chooseProductionRecorder(candidates, probe, construct, true, true, true, false, ready);
  assert.equal(choice.conversion, 'opus-aac', 'generic hint defers the actual AAC/Opus decision to the bytes');
  assert.equal(choice.mimeType, 'video/mp4');
});
test('CPU conversion rejects recorder reporting a non-WebM container', async () => {
  await assert.rejects(chooseProductionRecorder(candidates, only('video/webm;codecs=vp8,opus'),
    () => ({ mimeType: 'video/mp4;codecs=avc1,mp4a.40.2' }), true, true, false, true, async () => true), /WebM/);
});
test('CPU conversion can try another WebM profile after a mismatched constructor MIME', async () => {
  const choice = await chooseProductionRecorder(candidates, only('video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus'),
    mime => ({ mimeType: mime?.includes('vp8') ? 'video/mp4' : mime! }), true, true, false, true, async () => true);
  assert.equal(choice.mimeType, 'video/webm;codecs=vp9,opus');
  assert.equal(choice.conversion, 'webm-cpu');
});

// CPU fallback transport must retain the same bounded cancellation behavior
// as the existing production media readers, even if a browser never settles
// its fetch or stream after cancellation.
async function within<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([promise, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Error('CPU transport stalled')), 350);
  })]); } finally { clearTimeout(timer); }
}
const webmInput = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: 'video/webm' });
function mp4Response(body: BodyInit, length: number) {
  return new Response(body, { headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(length) } });
}

test('CPU conversion abort releases a pending request and discards a late response without retry', async () => {
  const originalFetch = globalThis.fetch;
  let finish!: (response: Response) => void, calls = 0, cancelled = 0;
  const controller = new AbortController();
  try {
    globalThis.fetch = (() => { calls++; return new Promise<Response>(resolve => { finish = resolve; }); }) as typeof fetch;
    const pending = convertRecordedWebmOnOwnServer(webmInput, 80, true, controller.signal);
    controller.abort(new DOMException('cancel export', 'AbortError'));
    await assert.rejects(within(pending), { name: 'AbortError' });
    finish(mp4Response(new ReadableStream({ cancel() { cancelled++; } }), 4));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 1); assert.equal(cancelled, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('CPU conversion rejects a stream exceeding the declared size without waiting for EOF', async () => {
  const originalFetch = globalThis.fetch;
  let cancelled = 0;
  try {
    globalThis.fetch = (async () => mp4Response(new ReadableStream({
      start(stream) { stream.enqueue(new Uint8Array(5)); },
      pull() { return new Promise<void>(() => {}); }, cancel() { cancelled++; },
    }), 4)) as typeof fetch;
    await assert.rejects(within(convertRecordedWebmOnOwnServer(webmInput, 80, true, new AbortController().signal)), /Größe|unvollständig/);
    assert.equal(cancelled, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('CPU conversion abort releases a stalled response body', async () => {
  const originalFetch = globalThis.fetch;
  let start!: () => void, cancelled = 0;
  const entered = new Promise<void>(resolve => { start = resolve; });
  const controller = new AbortController();
  try {
    globalThis.fetch = (async () => mp4Response(new ReadableStream({
      pull() { start(); return new Promise<void>(() => {}); }, cancel() { cancelled++; },
    }, { highWaterMark: 0 }), 4)) as typeof fetch;
    const pending = convertRecordedWebmOnOwnServer(webmInput, 80, true, controller.signal);
    await within(entered); controller.abort(new DOMException('cancel body', 'AbortError'));
    await assert.rejects(within(pending), { name: 'AbortError' });
    assert.equal(cancelled, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('CPU status does not block the recorder after cancellation and discards an oversized body', async () => {
  const originalFetch = globalThis.fetch;
  let start!: () => void, cancelled = 0;
  const entered = new Promise<void>(resolve => { start = resolve; });
  const controller = new AbortController();
  try {
    globalThis.fetch = (async () => new Response(new ReadableStream({
      pull() { start(); return new Promise<void>(() => {}); }, cancel() { cancelled++; },
    }, { highWaterMark: 0 }))) as typeof fetch;
    const pending = cpuMp4Ready(controller.signal);
    await within(entered); controller.abort(new DOMException('cancel status', 'AbortError'));
    await assert.rejects(within(pending), { name: 'AbortError' });
    assert.equal(cancelled, 1);
    globalThis.fetch = (async () => new Response(' '.repeat(16 * 1024 + 1) + '{"available":true}')) as typeof fetch;
    assert.equal(await cpuMp4Ready(new AbortController().signal), false);
  } finally { globalThis.fetch = originalFetch; }
});

test('CPU conversion accepts exact bytes but rejects truncated responses and invalid content lengths', async () => {
  const originalFetch = globalThis.fetch;
  const signal = new AbortController().signal;
  try {
    globalThis.fetch = (async () => mp4Response(new Uint8Array([1, 2, 3, 4]), 4)) as typeof fetch;
    const blob = await convertRecordedWebmOnOwnServer(webmInput, 80, true, signal);
    assert.equal(blob.type, 'video/mp4'); assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), new Uint8Array([1, 2, 3, 4]));
    globalThis.fetch = (async () => mp4Response(new Uint8Array([1, 2]), 4)) as typeof fetch;
    await assert.rejects(convertRecordedWebmOnOwnServer(webmInput, 80, true, signal), /unvollständig/);
    globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'Content-Type': 'video/mp4', 'Content-Length': '4e0' } })) as typeof fetch;
    await assert.rejects(convertRecordedWebmOnOwnServer(webmInput, 80, true, signal), /MP4-Antwort/);
  } finally { globalThis.fetch = originalFetch; }
});

test('generic MP4 recorder that discloses AVC/Opus can use the existing local AAC path', async () => {
  const selected = await chooseProductionRecorder(candidates, only('video/mp4'),
    () => ({ mimeType: 'video/mp4;codecs=avc1,opus' }), true, true, true, false, ready);
  assert.equal(selected.conversion, 'opus-aac');
  for (const [hasAudio, decoder] of [[true, false], [false, true]]) {
    await assert.rejects(chooseProductionRecorder(candidates, only('video/mp4'),
      () => ({ mimeType: 'video/mp4;codecs=avc1,opus' }), true, hasAudio, decoder, false, ready), /AAC-LC/);
  }
});
test('an accepted native profile with undisclosed actual audio codec retains local AAC recovery', async () => {
  for (const mimeType of ['', 'video/mp4', 'video/mp4;codecs=avc1']) {
    const selected = await chooseProductionRecorder(candidates, only(candidates[0]),
      () => ({ mimeType }), true, true, true, false, ready);
    assert.equal(selected.conversion, 'opus-aac');
  }
});
test('a generic MP4 hint with contradictory codec declarations is not accepted as native AAC', async () => {
  for (const mimeType of ['video/mp4;codecs=avc1,mp4a.40.2;codecs=avc1,opus', 'video/mp4;codecs=avc1,avc3,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2,opus']) {
    await assert.rejects(chooseProductionRecorder(candidates, only('video/mp4'),
      () => ({ mimeType }), true, true, true, false, ready), /mehrdeutig|H\.264/i);
  }
});
