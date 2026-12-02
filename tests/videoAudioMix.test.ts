import assert from 'node:assert/strict';
import { test } from 'node:test';
import { videoAudioGains, videoAudioTiming, startVideoAudioSource, fitVideoVoiceTiming, voiceGainEnvelope } from '../lib/videoAudioMix.ts';

test('music and voice leave nominal PCM headroom', () => {
  const mix = videoAudioGains(true, true);
  assert.ok(mix.music + mix.voice < 1);
  assert.ok(mix.voice > mix.music * 3);
  assert.equal(videoAudioGains(false, true).voice, 0.9);
  assert.equal(videoAudioGains(true, false).music, 0.85);
  assert.deepEqual(videoAudioGains(false, false), { music: 0, voice: 0 });
});
test('short music loops for the whole film including 20 minutes', () => {
  for (const duration of [80, 95, 1200]) {
    assert.deepEqual(videoAudioTiming('music', 25, duration), {offsetSec:0,durationSec:duration,loop:true});
    assert.deepEqual(videoAudioTiming('music', duration, duration), {offsetSec:0,durationSec:duration,loop:false});
    assert.deepEqual(videoAudioTiming('music', duration+1, duration), {offsetSec:0,durationSec:duration,loop:false});
  }
});
test('voices never loop or extend across scene boundaries', () => {
  assert.deepEqual(videoAudioTiming('voice', 3, 80, 20, 20), {offsetSec:20,durationSec:3,loop:false});
  assert.deepEqual(videoAudioTiming('voice', 30, 80, 20, 20), {offsetSec:20,durationSec:20,loop:false});
  assert.deepEqual(videoAudioTiming('voice', 30, 80, 79, 10), {offsetSec:79,durationSec:1,loop:false});
});
test('all sources use one audio clock origin', () => {
  const calls: number[][] = [];
  const source = { start: (...args: number[]) => { calls.push(args); } };
  startVideoAudioSource(source, 5, videoAudioTiming('music',25,80));
  startVideoAudioSource(source, 5, videoAudioTiming('voice',3,80,20,20));
  assert.deepEqual(calls, [[5,0,80],[25,0,3]]);
});
test('invalid timing fails before scheduling', () => {
  for (const args of [[0,80,0,20],[NaN,80,0,20],[10,80,80,20],[10,80,-1,20],[10,80,0,0]]) {
    assert.throws(() => videoAudioTiming('voice', args[0], args[1], args[2], args[3]), RangeError);
  }
});

test('voice edge fades preserve playback-clock duration, including accelerated speech', () => {
  const timing = fitVideoVoiceTiming(9, 80, 20, 6);
  const points = voiceGainEnvelope(timing, 0.72);
  assert.deepEqual(points[0], { timeSec: 20, gain: 0 });
  assert.deepEqual(points.at(-1), { timeSec: 26, gain: 0 });
  assert.ok(Math.abs(points[1].timeSec - 20.008) < 1e-9);
  assert.ok(Math.abs(points[2].timeSec - 25.985) < 1e-9);
  assert.equal(points[1].gain, 0.72);
  assert.equal(points[2].gain, 0.72);
  assert.ok(timing.sourceDurationSec > timing.durationSec);
});
test('very short voice segments have ordered non-overlapping fades', () => {
  const points = voiceGainEnvelope({ offsetSec: 0, durationSec: 0.003, loop: false }, 0.9);
  assert.equal(points.at(-1)?.timeSec, 0.003);
  assert.ok(points.every((point, index) => index === 0 || point.timeSec > points[index - 1].timeSec));
  assert.deepEqual(points.map(point => point.gain), [0, 0.9, 0.9, 0]);
});
test('invalid voice gain automation is rejected before recording', () => {
  const normal = { offsetSec: 1, durationSec: 1, loop: false };
  for (const timing of [{ ...normal, offsetSec: -1 }, { ...normal, durationSec: 0 }, { ...normal, loop: true }, { ...normal, durationSec: NaN }]) {
    assert.throws(() => voiceGainEnvelope(timing, 0.9), RangeError);
  }
  for (const gain of [-1, 1.1, NaN, Infinity]) assert.throws(() => voiceGainEnvelope(normal, gain), RangeError);
});
