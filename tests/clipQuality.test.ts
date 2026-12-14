import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectClipSamples, inspectGeneratedClip, enhanceMotionPrompt } from '../lib/clipQuality.ts';
const frame = (value: number) => Uint8ClampedArray.from([value,value,value,255]);
const blob = new Blob(['fixture'], { type: 'video/mp4' });
test('static and moving samples are distinguished, alpha is ignored', () => {
  assert.deepEqual(inspectClipSamples([frame(0),frame(0),frame(0)]), { meanFrameDifference: 0, nearStatic: true });
  assert.equal(inspectClipSamples([frame(0),frame(128),frame(255)]).meanFrameDifference, 0.5);
  assert.equal(inspectClipSamples([frame(0),frame(128),frame(255)]).nearStatic, false);
  assert.throws(() => inspectClipSamples([frame(0)]));
});
function fixture(mode: 'normal' | 'static' | 'error' | 'abort' | 'wrong-time' | 'shortened' = 'normal', controller?: AbortController) {
  class Video extends EventTarget {
    duration = 8; videoWidth = 512; videoHeight = 768; readyState = 2; seeking = false; src = ''; muted = false; playsInline = false; preload = ''; time = 0; released = false; paused = false;
    get currentTime() { return this.time; }
    set currentTime(t: number) {
      this.time = mode === 'wrong-time' ? 0 : t;
      if (mode === 'shortened') this.duration = 7;
      if (mode === 'abort') controller?.abort();
      else this.dispatchEvent(new Event(mode === 'error' ? 'error' : 'seeked'));
    }
    load() { if (this.src) this.dispatchEvent(new Event('loadeddata')); }
    pause() { this.paused = true; }
    removeAttribute() { this.src = ''; this.released = true; }
  }
  const video = new Video(), times: number[] = [];
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: () => times.push(video.time), getImageData: () => ({ data: frame(mode === 'static' ? 20 : Math.round(video.time * 20)) }) }) };
  return { video, canvas, times, createVideo: () => video as unknown as HTMLVideoElement, createCanvas: () => canvas as unknown as HTMLCanvasElement };
}
test('decodes three timed frames, returns dimensions, and releases resources', async () => {
  const f = fixture();
  const result = await inspectGeneratedClip(blob, undefined, f.createVideo, f.createCanvas);
  assert.deepEqual(f.times, [0,4,7.95]);
  assert.equal(result.duration, 8);
  assert.equal(result.width, 512);
  assert.equal(result.height, 768);
  assert.equal(result.nearStatic, false);
  assert.ok(f.video.released && f.video.paused);
  assert.equal(f.canvas.width, 0);
});
test('intentional stillness is diagnostic only', async () => {
  const f = fixture('static');
  assert.equal((await inspectGeneratedClip(blob, undefined, f.createVideo, f.createCanvas)).nearStatic, true);
});
test('late decode failure, wrong seek or shortened timeline cannot be accepted', async () => {
  for (const mode of ['error','wrong-time','shortened'] as const) {
    const f = fixture(mode);
    await assert.rejects(inspectGeneratedClip(blob, undefined, f.createVideo, f.createCanvas), /Frame/);
    assert.ok(f.video.released);
    assert.equal(f.canvas.width, 0);
  }
});
test('abort during frame seek cleans up without returning quality evidence', async () => {
  const controller = new AbortController(), f = fixture('abort', controller);
  await assert.rejects(inspectGeneratedClip(blob, controller.signal, f.createVideo, f.createCanvas), { name: 'AbortError' });
  assert.ok(f.video.released);
});
test('motion guidance preserves authored cadence and stays within the adapter limit', () => {
  const base = 'Claymation with stepped movement. The detective opens the door.';
  const audio = enhanceMotionPrompt(base, true, true);
  assert.ok(audio.startsWith(base));
  assert.match(audio, /supplied speech/);
  assert.equal(enhanceMotionPrompt(audio, true, true), audio);
  assert.doesNotMatch(enhanceMotionPrompt(base, false, false), /supplied speech/);
  assert.match(enhanceMotionPrompt(base, false, true), /facial expression/);
  assert.equal(enhanceMotionPrompt('x'.repeat(1999), true, true), 'x'.repeat(1999));
});

test('signed archive checks finish inside the authored cut and release the decoder on failure', async () => {
  const { inspectVideoFrames } = await import('../lib/clipQuality.ts');
  const played: number[] = [];
  const valid = fixture();
  const report = await inspectVideoFrames('/archive', undefined, valid.createVideo, 6, video => played.push(video.currentTime));
  assert.equal(report.duration, 8);
  assert.deepEqual(played, [0, 3, 5.95]);
  assert.ok(valid.video.released);
  const broken = fixture('wrong-time');
  await assert.rejects(inspectVideoFrames('/archive', undefined, broken.createVideo, 6), /Frame/);
  assert.ok(broken.video.released);
});

test('uniform colour shifts and one quiet interval are distinguished from spatial change', () => {
  const pair = (a:number,b:number) => new Uint8ClampedArray([a,a,a,255,b,b,b,255]);
  const a=pair(0,120), b=pair(80,200), c=pair(200,80);
  assert.equal(inspectClipSamples([a,b,a]).weakMotion,'global');
  assert.equal(inspectClipSamples([a,b,c]).weakMotion,'first');
  assert.equal(inspectClipSamples([c,b,a]).weakMotion,'last');
  assert.equal(inspectClipSamples([c,b,c]).weakMotion,undefined);
});

test('new clip review samples the actual cut rather than motion in discarded tail frames', async () => {
  const f = fixture();
  const result = await inspectGeneratedClip(blob, undefined, f.createVideo, f.createCanvas, 2.5);
  assert.deepEqual(f.times, [0, 1.25, 2.45]);
  assert.equal(result.duration, 8);
  assert.equal(result.featurelessFrames, 3);
  assert.ok(f.video.released);
  const bad = fixture();
  await assert.rejects(inspectGeneratedClip(blob, undefined, bad.createVideo, bad.createCanvas, NaN), /Schnittdauer/);
  assert.equal(bad.times.length, 0);
});

test('featureless sample detection does not confuse dark textured frames or transparent silhouettes with blank ones', async () => {
  const { isFeaturelessVisualSample, clipVisualReviewWarning } = await import('../lib/clipQuality.ts');
  const rgba = (...pixels: number[]) => new Uint8ClampedArray(pixels);
  assert.equal(isFeaturelessVisualSample(rgba(0,0,0,255,4,4,4,255)), true);
  assert.equal(isFeaturelessVisualSample(rgba(120,50,80,255,121,50,81,255)), true);
  assert.equal(isFeaturelessVisualSample(rgba(20,30,40,0,120,130,140,0)), true);
  assert.equal(isFeaturelessVisualSample(rgba(0,0,0,255,8,7,9,255)), false);
  assert.equal(isFeaturelessVisualSample(rgba(0,0,0,0,0,0,0,255)), false);
  assert.throws(() => isFeaturelessVisualSample(rgba(1,2,3)), /Bildstichprobe/);
  assert.match(clipVisualReviewWarning({meanFrameDifference:0.3,nearStatic:false,featurelessFrames:2})!, /2\/3.*Blenden/);
  assert.equal(clipVisualReviewWarning({meanFrameDifference:0.3,nearStatic:false}), undefined);
  assert.match(clipVisualReviewWarning(undefined)!, /nicht verfügbar/);
});
