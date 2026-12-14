import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitVoiceAudioBuffer } from '../lib/fitVoiceAudioBuffer.ts';
import { fitVideoVoiceTiming } from '../lib/videoAudioMix.ts';

function audio(channels: number, length: number, sampleRate: number): AudioBuffer {
  const pcm = Array.from({ length: channels }, () => new Float32Array(length));
  return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (index: number) => pcm[index] } as AudioBuffer;
}
const context = { createBuffer: audio };

test('a take that fits retains its original buffer and requires no PCM copy', () => {
  const source = audio(1, 8000, 8000);
  const timing = fitVideoVoiceTiming(1, 2, 0, 2);
  assert.deepEqual(fitVoiceAudioBuffer(context, source, timing), { buffer: source, timing });
});

test('overlong audio keeps a deep tone and the end of the source at the new duration', () => {
  const rate = 24_000;
  const frequency = 115;
  const source = audio(2, 3 * rate, rate);
  const left = source.getChannelData(0);
  const right = source.getChannelData(1);
  for (let index = 0; index < left.length; index++) {
    left[index] = 0.6 * Math.sin(2 * Math.PI * index * frequency / rate);
    right[index] = left[index] * -0.5;
  }
  const fitted = fitVideoVoiceTiming(2.2, 10, 4, 2);
  const result = fitVoiceAudioBuffer(context, source, { ...fitted, sourceOffsetSec: 0.125 });
  assert.equal(result.timing.durationSec, 2);
  assert.equal(result.timing.offsetSec, 4);
  assert.equal(result.timing.playbackRate, 1);
  assert.equal(result.timing.sourceOffsetSec, 0);
  const output = result.buffer.getChannelData(0);
  const outputRight = result.buffer.getChannelData(1);
  assert.equal(output.length, 2 * rate);
  assert.equal(output[0], left[3000]);
  assert.equal(output.at(-1), left[3000 + Math.ceil(2.2 * rate) - 1]);
  assert.ok(output.every((value, index) => Number.isFinite(value) && Math.abs(value) <= 0.600001 && Math.abs(value * -0.5 - outputRight[index]) < 0.000001));
  let cycles = 0;
  for (let index = rate / 4 + 1; index < 7 * rate / 4; index++) {
    if (output[index - 1] < 0 && output[index] >= 0) cycles++;
  }
  assert.ok(Math.abs(cycles / 1.5 - frequency) < 3, `fundamental frequency should stay near ${frequency} Hz (${cycles / 1.5} Hz)`);
});

test('cancelled fitting stops and does not return a partial recording', () => {
  const source = audio(1, 8400, 8000);
  const timing = fitVideoVoiceTiming(1.05, 2, 0, 1);
  assert.throws(() => fitVoiceAudioBuffer(context, source, timing, AbortSignal.abort()), { name: 'AbortError' });
});

test('shared speech fitting rejects a changed allocation clock before publishing an MP4 timeline', () => {
  const source = audio(1, 8400, 8000);
  source.getChannelData(0).fill(.2);
  const before = source.getChannelData(0).slice();
  const timing = fitVideoVoiceTiming(1.05, 2, 0, 1);
  for (const createBuffer of [
    (c: number, l: number, r: number) => audio(c, l + 160, r),
    (c: number, l: number, r: number) => audio(c, l, r * 2),
    (c: number, l: number, r: number) => ({ ...audio(c,l,r), duration: 2 }) as AudioBuffer,
    (c: number, l: number, r: number) => ({ ...audio(c,l,r), getChannelData: () => source.getChannelData(0).subarray(0,l) }) as AudioBuffer,
  ]) {
    assert.throws(() => fitVoiceAudioBuffer({ createBuffer }, source, timing), /Sampletakt|Ausgabepuffer/);
    assert.deepEqual(source.getChannelData(0), before);
  }
});

test('an already cancelled exact-fit recording cannot be returned as completed', () => {
  const source = audio(1, 8000, 8000);
  assert.throws(() => fitVoiceAudioBuffer(context, source, fitVideoVoiceTiming(1, 2, 0, 2), AbortSignal.abort()), {name:'AbortError'});
});
