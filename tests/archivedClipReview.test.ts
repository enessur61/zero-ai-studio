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
  assert.deepEqual(report.motion, { meanFrameDifference: 0, nearStatic: true });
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
