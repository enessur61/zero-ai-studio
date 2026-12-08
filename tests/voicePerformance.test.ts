import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDevicePiperSession } from '../lib/devicePiper.ts';
import { devicePiperLengthScale, devicePiperPerformanceSpeed, mixVoiceTake, shapeNarratorVoiceEnvelope } from '../lib/voicePerformance.ts';

test('native Piper pacing keeps neutral speed, modest quiet/urgent contrast and rejects invalid speed', () => {
  assert.equal(devicePiperPerformanceSpeed(), 1);
  assert.equal(devicePiperLengthScale(), 1);
  assert.ok(devicePiperLengthScale(devicePiperPerformanceSpeed('quiet')) > 1);
  assert.ok(devicePiperLengthScale(devicePiperPerformanceSpeed('urgent')) < 1);
  for (const speed of [0, NaN, Infinity, 0.9, 1.1]) assert.throws(() => devicePiperLengthScale(speed), /Sprechtempo/);
});

test('existing device session sends one bounded tempo per new take, defaults stay neutral', async t => {
  const before = [Object.getOwnPropertyDescriptor(globalThis, 'Worker'), Object.getOwnPropertyDescriptor(globalThis, 'FileReader')];
  t.after(() => ['Worker', 'FileReader'].forEach((key, index) => {
    if (before[index]) Object.defineProperty(globalThis, key, before[index]!);
    else Reflect.deleteProperty(globalThis, key);
  }));
  const requests: unknown[] = [];
  let workers = 0;
  class WorkerFixture {
    onmessage?: (event: unknown) => void;
    constructor() { workers++; }
    postMessage(request: unknown) { requests.push(request); this.onmessage?.({ data: { wav: new ArrayBuffer(48) } }); }
    terminate() {}
  }
  class ReaderFixture {
    result = 'data:audio/wav;base64,YQ==';
    onload?: () => void;
    readAsDataURL() { this.onload?.(); }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: WorkerFixture });
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: ReaderFixture });
  const session = createDevicePiperSession();
  try {
    await assert.rejects(session.synthesize('Hallo.', undefined, 2), /Sprechtempo/);
    assert.equal(workers, 0);
    await session.synthesize('Leise.', undefined, devicePiperPerformanceSpeed('quiet'));
    await session.synthesize('Alarm!', undefined, devicePiperPerformanceSpeed('urgent'));
    await session.synthesize('Neutral.');
    assert.equal(workers, 1);
    assert.deepEqual(requests, [{ text: 'Leise.', speed: 0.94, cacheOnly: false }, { text: 'Alarm!', speed: 1.05, cacheOnly: false }, { text: 'Neutral.', speed: 1, cacheOnly: false }]);
  } finally { session.dispose(); }
  const cachedSession = createDevicePiperSession(undefined, true);
  try {
    await cachedSession.synthesize('Archiv.', undefined, devicePiperPerformanceSpeed('quiet'));
    assert.equal(workers, 2);
    assert.deepEqual(requests.slice(3), [{ text: 'Archiv.', speed: 0.94, cacheOnly: true }]);
  } finally { cachedSession.dispose(); }
});

test('role mix shapes actual PCM without changing sample count, gaps or archived source', () => {
  const clip = Float32Array.from({ length: 801 }, (_, i) => i % 2 ? -0.5 : 0.5);
  const original = clip.slice();
  const out = new Float32Array(2 * clip.length + 160);
  mixVoiceTake(out, 0, clip, 0.9, 'actor-escalating');
  mixVoiceTake(out, clip.length + 160, clip, 0.9, 'actor-release');
  assert.ok(Math.abs(out[0]) < Math.abs(out[800]));
  assert.ok(Math.abs(out[961]) > Math.abs(out.at(-1)!));
  assert.ok(out.subarray(801, 961).every(s => s === 0));
  assert.ok(out.every(s => Math.abs(s) <= 0.451));
  assert.deepEqual(clip, original);
  assert.equal(out.length, 1762);
});

test('quiet and neutral levels preserve existing peak ceiling and neutral bytes', () => {
  const clip = Float32Array.of(0.5, -0.5, 0.25, -0.25);
  const neutral = new Float32Array(4), quiet = new Float32Array(4);
  mixVoiceTake(neutral, 0, clip, 1);
  mixVoiceTake(quiet, 0, clip, 1, 'actor-quiet');
  assert.deepEqual(neutral, clip);
  assert.ok(quiet.every((s, i) => Math.abs(s) < Math.abs(clip[i])));
  assert.throws(() => mixVoiceTake(neutral, 1, clip, 1));
  assert.throws(() => mixVoiceTake(neutral, 0, clip, 1.01));
});

test('export gain arc uses the playback timeline, maintains edge fades and never exceeds base gain', () => {
  const points = [{ timeSec: 10, gain: 0 }, { timeSec: 10.008, gain: 0.8 }, { timeSec: 17.985, gain: 0.8 }, { timeSec: 18, gain: 0 }];
  const rising = shapeNarratorVoiceEnvelope(points, 'dark-escalating');
  const falling = shapeNarratorVoiceEnvelope(points, 'dark-release');
  assert.equal(rising.length, 6);
  assert.equal(rising[0], points[0]); assert.equal(rising.at(-1), points[3]);
  assert.ok(rising[1].gain < rising[4].gain);
  assert.ok(falling[1].gain > falling[4].gain);
  for (const result of [rising, falling]) {
    assert.ok(result.every((p, i) => p.gain >= 0 && p.gain <= 0.8 && (!i || p.timeSec > result[i - 1].timeSec)));
  }
  assert.equal(points[1].gain, 0.8);
  assert.equal(shapeNarratorVoiceEnvelope(points, 'urgent'), points);
  assert.equal(shapeNarratorVoiceEnvelope(points), points);
});

import { renderFilmCast } from '../lib/filmCastAudio.ts';
import { voiceGainEnvelope } from '../lib/videoAudioMix.ts';
import type { ProjectAsset } from '../src/types/zero.ts';

test('real cast mixer emits PCM WAV with actor dynamics and original role timing, without re-synthesis', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'FileReader', previous);
    else Reflect.deleteProperty(globalThis, 'FileReader');
  });
  let wav: Blob | undefined;
  class Reader {
    result = 'data:audio/wav;base64,YQ==';
    onload?: () => void;
    readAsDataURL(blob: Blob) { wav = blob; this.onload?.(); }
  }
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: Reader });
  const sampleRate = 8000;
  const source = Float32Array.from({ length: 800 }, (_, i) => i % 2 ? -0.5 : 0.5);
  const original = source.slice();
  const buffer = { sampleRate, length: source.length, numberOfChannels: 1, duration: 0.1, getChannelData: () => source } as AudioBuffer;
  const asset: ProjectAsset = { id: 'mara', type: 'audio', title: 'Rolle', url: 'clip:mara', modelId: 'Aufnahme', createdAt: '2026-12-06' };
  const turns = [{ speakerId: 'mara', text: 'Leise.', audioAssetId: asset.id }, { speakerId: 'mara', text: 'Alarm!', audioAssetId: asset.id }];
  let output: Float32Array | undefined;
  let decodes = 0;
  await renderFilmCast(turns, [asset], { sampleRate, createBuffer: (_channels, length) => {
    output = new Float32Array(length);
    return { sampleRate, length, numberOfChannels: 1, getChannelData: () => output } as AudioBuffer;
  } }, async () => { decodes++; return buffer; }, async () => assert.fail('archive reused'), id => id, undefined, undefined, false,
  turn => turn.text === 'Leise.' ? 'actor-quiet' : 'actor-urgent');
  assert.equal(decodes, 1);
  assert.equal(output!.length, 2640);
  assert.ok(Math.abs(output![100] - 0.4) < 1e-6);
  assert.equal(output![2440], 0.5);
  assert.ok(output!.subarray(800, 1840).every(v => v === 0));
  assert.deepEqual(source, original);
  assert.equal(wav?.size, 44 + 2640 * 2);
  const pcm = new DataView(await wav!.arrayBuffer());
  assert.equal(pcm.getUint32(40, true), 5280);
  assert.ok(pcm.getInt16(44 + 100 * 2, true) < pcm.getInt16(44 + 2440 * 2, true));
});

test('role fallback receives exact speaker identity, no narrator direction guessed from another role', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'FileReader', previous);
    else Reflect.deleteProperty(globalThis, 'FileReader');
  });
  class Reader { result = 'data:audio/wav;base64,YQ=='; onload?: () => void; readAsDataURL() { this.onload?.(); } }
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: Reader });
  const sampleRate = 8000, source = Float32Array.from({ length: 800 }, (_, i) => i % 2 ? -0.5 : 0.5);
  const input = { sampleRate, length: source.length, numberOfChannels: 1, duration: 0.1, getChannelData: () => source } as AudioBuffer;
  const calls: string[] = [];
  await renderFilmCast([{ speakerId: 'narrator', text: 'Erzählung.' }, { speakerId: 'mara', text: 'Antwort.' }], [],
    { sampleRate, createBuffer: (_c, length) => { const data = new Float32Array(length); return { sampleRate, length, numberOfChannels: 1, getChannelData: () => data } as AudioBuffer; } },
    async () => input, async (_text, _signal, speakerId) => { calls.push(speakerId); return 'fixture'; }, id => id, undefined, undefined, true);
  assert.deepEqual(calls, ['narrator', 'mara']);
});

test('the existing export edge envelope can be extended without changing start or stop time', () => {
  const original = voiceGainEnvelope({ offsetSec: 4, durationSec: 7.5, loop: false }, 0.72);
  const points = shapeNarratorVoiceEnvelope(original, 'dark-escalating');
  assert.equal(points[0].timeSec, 4);
  assert.equal(points.at(-1)?.timeSec, 11.5);
  assert.equal(points[4].gain, 0.72);
  assert.ok(points[1].gain < points[4].gain);
});
