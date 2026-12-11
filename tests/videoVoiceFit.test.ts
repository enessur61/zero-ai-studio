import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitVideoVoiceTiming, hasUsableVoiceSignal, voiceCaptionWindow, startVideoAudioSource, videoAudioTiming, MAX_VOICE_PLAYBACK_RATE } from '../lib/videoAudioMix.ts';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('short or exact-fit speech retains original speed and full content', () => {
  for (const duration of [3, 10]) {
    const t = fitVideoVoiceTiming(duration, 80, 20, 10);
    assert.equal(t.playbackRate, 1);
    assert.equal(t.sourceDurationSec, duration);
    assert.equal(t.durationSec, duration);
    assert.equal(t.truncatedSourceSec, 0);
    assert.equal(t.loop, false);
  }
});
test('slightly overlong speech fits without dropping content', () => {
  const t = fitVideoVoiceTiming(11, 80, 20, 10);
  near(t.playbackRate, 1.1);
  near(t.durationSec, 10);
  assert.equal(t.sourceDurationSec, 11);
  assert.equal(t.truncatedSourceSec, 0);
});
test('rate cap preserves as much speech as possible and reports remaining excess', () => {
  const t = fitVideoVoiceTiming(15, 80, 20, 10);
  assert.equal(t.playbackRate, MAX_VOICE_PLAYBACK_RATE);
  near(t.sourceDurationSec, 11.5);
  near(t.durationSec, 10);
  near(t.truncatedSourceSec, 3.5);
});
test('source start duration is buffer time, while ducking uses elapsed timeline time', () => {
  const t = fitVideoVoiceTiming(11, 80, 20, 10);
  const calls: number[][] = [];
  const source = { start: (...args: number[]) => { calls.push(args); } };
  startVideoAudioSource(source, 5, t);
  startVideoAudioSource(source, 5, videoAudioTiming('music', 25, 80));
  assert.deepEqual(calls, [[25, 0, 11], [5, 0, 80]]);
  near(t.offsetSec + t.durationSec, 30);
  near(t.sourceDurationSec / t.playbackRate, t.durationSec);
});
test('last scene ends within the 1200-second film even when supplied scene duration is longer', () => {
  const t = fitVideoVoiceTiming(15, 1200, 1190, 20);
  near(t.offsetSec + t.durationSec, 1200);
  assert.equal(t.playbackRate, MAX_VOICE_PLAYBACK_RATE);
});
test('invalid inputs and films longer than 1200 seconds fail closed', () => {
  for (const args of [[0,80,0,10],[NaN,80,0,10],[10,1201,0,10],[10,80,80,10],[10,80,-1,10],[10,80,0,0]]) {
    assert.throws(() => fitVideoVoiceTiming(args[0],args[1],args[2],args[3]), RangeError);
  }
});
test('varied scene lengths preserve bounds and playback rate', () => {
  for (const scene of [0.1, 2, 10, 80, 1200]) {
    for (const factor of [0.1, 1, 1.01, 1.15, 1.16, 5]) {
      const buffer = scene * factor;
      const t = fitVideoVoiceTiming(buffer, 1200, 0, scene);
      assert.ok(t.playbackRate >= 1 && t.playbackRate <= MAX_VOICE_PLAYBACK_RATE);
      assert.ok(t.durationSec <= scene);
      assert.ok(t.sourceDurationSec <= buffer);
      near(t.sourceDurationSec + t.truncatedSourceSec, buffer);
      near(t.sourceDurationSec / t.playbackRate, t.durationSec);
    }
  }
});

test('voice signal must be audible and changing within the playback window', () => {
  const sampleRate = 1000;
  const pcm = new Float32Array(sampleRate * 2);
  const buffer = { sampleRate, length: pcm.length, numberOfChannels: 1, getChannelData: () => pcm } as AudioBuffer;
  const timing = fitVideoVoiceTiming(2, 1, 0, 1);
  assert.equal(hasUsableVoiceSignal(buffer, timing), false);
  pcm.fill(0.5);
  assert.equal(hasUsableVoiceSignal(buffer, timing), false);
  pcm.fill(0);
  pcm[4] = 0.9;
  for (let index = 1500; index < 1550; index++) pcm[index] = index % 2 ? 0.08 : -0.08;
  assert.equal(hasUsableVoiceSignal(buffer, timing), false);
  assert.equal(hasUsableVoiceSignal(buffer, { ...timing, sourceOffsetSec: 1 }), true);
});

test('caption window follows sustained PCM after quiet lead-in and excludes a quiet tail', () => {
  const sampleRate = 1000;
  const pcm = new Float32Array(sampleRate);
  pcm[10] = 0.9;
  for (let index = 250; index < 740; index++) pcm[index] = index % 2 ? 0.2 : -0.2;
  const buffer = { sampleRate, length: pcm.length, numberOfChannels: 1, getChannelData: () => pcm } as AudioBuffer;
  const timing = fitVideoVoiceTiming(1, 2, 0, 1);
  assert.deepEqual(voiceCaptionWindow(buffer, timing), { startSec: 0.25, endSec: 0.74 });
});
