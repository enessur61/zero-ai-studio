import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrangeLocalMusic, planLocalMusic, type LocalMusicStyle } from '../lib/localMusicPlan.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { inspectGeneratedStudioWav } from '../lib/studioWavQuality.ts';

const sampleRate = 24_000;
const frames = 24_000;
const signal = Float32Array.from({ length: frames }, (_, i) => .3 * Math.sin(i * 2 * Math.PI * 220 / sampleRate));
function wav(channels: Float32Array[]) {
  return audioBufferToWavBlob({ length: frames, numberOfChannels: channels.length, sampleRate, getChannelData: ch => channels[ch] });
}

test('German and English prompts produce bounded, editable local music parameters', () => {
  for (const [prompt, expected] of [
    ['Düsterer Thriller mit Spannung', 'suspense'], ['calm ambient pads', 'calm'],
    ['Hoffnungsvoll und fröhlich', 'hopeful'], ['epic battle action', 'action'],
    ['Traurige melancholische Musik', 'sad'], ['Instrumental', 'calm'],
  ] as const) {
    const plan = planLocalMusic(prompt, 20);
    assert.equal(plan.style, expected);
    assert.equal(plan.params.durationSec, 20);
    assert.deepEqual(planLocalMusic(prompt, 20), plan);
  }
  assert.equal(planLocalMusic('Ruhig, 96 BPM', 25).params.bpm, 96);
  assert.equal(planLocalMusic('action 220 BPM', 25).params.bpm, 160);
  assert.equal(planLocalMusic('calm 30 bpm', 25).params.bpm, 55);
});

test('different musical styles produce real different chord sequences', () => {
  const a = planLocalMusic('dark thriller', 20);
  const b = planLocalMusic('hopeful happy', 20);
  const bars = arrangeLocalMusic(a.params, a.style);
  assert.notDeepEqual(bars.map(bar => bar.chordMidi), arrangeLocalMusic(b.params, b.style).map(bar => bar.chordMidi));
  assert.ok(new Set(bars.map(bar => bar.chordMidi.join(','))).size >= 3);
  assert.notDeepEqual(bars[0].chordMidi, bars[1].chordMidi);
});

test('arrangement covers exact duration, including partial last bar, and reacts to tempo edits', () => {
  const plan = planLocalMusic('calm 96 BPM', 60);
  for (const durationSec of [4, 10, 25.125, 60]) {
    const bars = arrangeLocalMusic({ ...plan.params, durationSec }, plan.style);
    assert.equal(bars[0].startSec, 0);
    assert.equal(bars.at(-1)?.endSec, durationSec);
    for (const [index, bar] of bars.entries()) {
      assert.ok(bar.endSec > bar.startSec);
      assert.ok(bar.intensity >= .55 && bar.intensity <= 1);
      if (index) assert.equal(bar.startSec, bars[index - 1].endSec);
      assert.ok(bar.chordMidi.every(midi => Number.isInteger(midi) && midi >= 0 && midi <= 127));
    }
    assert.ok(bars.length <= 40);
  }
  assert.ok(arrangeLocalMusic({ ...plan.params, bpm: 160 }, plan.style).length > arrangeLocalMusic({ ...plan.params, bpm: 55 }, plan.style).length);
});

test('unbounded or malformed music plans are rejected before synthesis', () => {
  for (const duration of [NaN, Infinity, 0, 61]) assert.throws(() => planLocalMusic('music', duration));
  assert.throws(() => planLocalMusic(' ', 10));
  assert.throws(() => planLocalMusic('a'.repeat(1201), 10));
  const plan = planLocalMusic('calm', 10);
  for (const params of [{ ...plan.params, bpm: NaN }, { ...plan.params, rootMidi: 200 },
    { ...plan.params, scaleIntervals: [0, 2, 3, 5, 5, 8, 10] }, { ...plan.params, subBassLevel: Infinity }]) {
    assert.throws(() => arrangeLocalMusic(params, plan.style));
  }
  assert.throws(() => arrangeLocalMusic(plan.params, 'unknown' as LocalMusicStyle));
});

test('actual PCM16 output is checked for container, signal and duration in both channels', async () => {
  const checked = await inspectGeneratedStudioWav(wav([signal, signal]), { frames, channels: 2, sampleRate });
  assert.equal(checked.durationSec, 1);
  assert.ok(checked.peak > .29 && checked.peak <= .301);
  assert.ok(checked.rms > .21 && checked.rms < .22);
  assert.equal((await inspectGeneratedStudioWav(wav([signal]), { frames, channels: 1, sampleRate })).durationSec, 1);
});

test('silence, one silent stereo channel, DC offset, one click and clipped PCM fail', async () => {
  const silence = new Float32Array(frames);
  const click = silence.slice(); click[123] = .5;
  const dc = silence.map(() => .1);
  const clipped = signal.slice(); clipped[123] = 1.2;
  for (const samples of [silence, dc, click, clipped]) {
    await assert.rejects(inspectGeneratedStudioWav(wav([samples]), { frames, channels: 1, sampleRate }));
  }
  await assert.rejects(inspectGeneratedStudioWav(wav([signal, silence]), { frames, channels: 2, sampleRate }));
});

test('wrong WAV format, invalid length, changed header and wrong channel count fail', async () => {
  const correct = wav([signal]);
  await assert.rejects(inspectGeneratedStudioWav(correct, { frames: frames - 1, channels: 1, sampleRate }));
  await assert.rejects(inspectGeneratedStudioWav(correct, { frames, channels: 1, sampleRate: 16_000 }));
  await assert.rejects(inspectGeneratedStudioWav(correct, { frames, channels: 2, sampleRate }));
  const corrupt = new Uint8Array(await correct.arrayBuffer()); corrupt[28] ^= 1;
  await assert.rejects(inspectGeneratedStudioWav(new Blob([corrupt], { type: 'audio/wav' }), { frames, channels: 1, sampleRate }));
  await assert.rejects(inspectGeneratedStudioWav(new Blob([await correct.arrayBuffer()], { type: 'audio/mpeg' }), { frames, channels: 1, sampleRate }));
});
