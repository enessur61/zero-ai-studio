import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { analyzeStudioAudio, defaultStudioAudioEdit, embeddedStudioWav, isEmbeddedStudioWav,
  readStudioPcmWav, renderStudioAudioEdit, prepareStudioQualityAudio, inspectStudioAudioQuality, type StudioPcmAudio } from '../lib/localAudioEditor.ts';
import { isSafeProjectAssetUrl } from '../server/safeProjectAssetUrl.ts';

const rate = 16000, frames = rate * 2;
const tone = (hz: number, amp = .3, length = frames) => Float32Array.from({ length }, (_, i) => amp * Math.sin(i * 2 * Math.PI * hz / rate));
function wav(channels: Float32Array[], sampleRate = rate) {
  return audioBufferToWavBlob({ length: channels[0].length, numberOfChannels: channels.length, sampleRate, getChannelData: ch => channels[ch] });
}
const db = (d: number) => 10 ** (d / 20);

test('PCM16 importer preserves exact source frame count, sample rate and stereo signal', async () => {
  const blob = wav([tone(220), tone(440, .5)]);
  const input = new Uint8Array(await blob.arrayBuffer());
  const pcm = await readStudioPcmWav(blob);
  assert.equal(pcm.frames, frames);
  assert.equal(pcm.sampleRate, rate);
  assert.equal(pcm.channels.length, 2);
  const stats = analyzeStudioAudio(pcm);
  assert.equal(stats.durationSec, 2);
  assert.ok(Math.abs(stats.peak - .5) < .0001);
  assert.ok(Math.abs(stats.rms - Math.sqrt((.3 ** 2 + .5 ** 2) / 4)) < .0001);
  assert.equal(stats.waveform.length, 96);
  assert.ok(stats.waveform.every(bin => bin.high > 0 && bin.low < 0));
  assert.equal(stats.clippedSamples, 0);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), input);
});

test('PCM importer accepts well-formed padded metadata chunks and rejects ambiguous or truncated containers', async () => {
  const raw = Buffer.from(await wav([tone(200)]).arrayBuffer());
  const junk = Buffer.alloc(12); junk.write('JUNK'); junk.writeUInt32LE(3, 4); junk.write('abc', 8);
  const tagged = Buffer.concat([raw.subarray(0, 12), junk, raw.subarray(12)]); tagged.writeUInt32LE(tagged.length - 8, 4);
  const a = await readStudioPcmWav(new Blob([tagged], { type: 'audio/x-wav' }));
  const b = await readStudioPcmWav(new Blob([raw], { type: 'audio/wav' }));
  assert.deepEqual(a, b);
  const duplicate = Buffer.concat([raw, raw.subarray(12, 36)]); duplicate.writeUInt32LE(duplicate.length - 8, 4);
  const bad = [raw.subarray(0, raw.length - 1), duplicate];
  for (const [offset, value] of [[4, 0], [24, 0], [28, 1], [40, 0xffffffff]]) {
    const mutated = Buffer.from(raw); mutated.writeUInt32LE(value, offset); bad.push(mutated);
  }
  const codec = Buffer.from(raw); codec.writeUInt16LE(3, 20); bad.push(codec);
  const bits = Buffer.from(raw); bits.writeUInt16LE(24, 34); bad.push(bits);
  const align = Buffer.from(raw); align.writeUInt16LE(4, 32); bad.push(align);
  const duplicateData = Buffer.concat([raw, raw.subarray(36)]); duplicateData.writeUInt32LE(duplicateData.length - 8, 4); bad.push(duplicateData);
  for (const data of bad) await assert.rejects(readStudioPcmWav(new Blob([data], { type: 'audio/wav' })), /PCM16/);
  await assert.rejects(readStudioPcmWav(new Blob([raw], { type: 'audio/mpeg' })), /PCM16/);
});

test('import blocks remote URLs, wrong encodings and over-limit media without decoding arbitrary codecs', async () => {
  const blob = wav([tone(220)]);
  const url = `data:audio/wav;base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`;
  assert.equal(isEmbeddedStudioWav(url), true);
  assert.deepEqual(await readStudioPcmWav(embeddedStudioWav(url)), await readStudioPcmWav(blob));
  for (const bad of ['https://example.test/a.wav', 'blob:abc', 'data:audio/mpeg;base64,AAAA', 'data:audio/wav;base64,***=', 'data:audio/wav;base64,AAAA']) {
    assert.throws(() => embeddedStudioWav(bad), /PCM16/);
  }
  await assert.rejects(readStudioPcmWav(wav([tone(220, .2, rate * 61)])), /PCM16/);
  await assert.rejects(readStudioPcmWav(wav([tone(220)], 96000)), /PCM16/);
  await assert.rejects(readStudioPcmWav(wav([tone(220), tone(330), tone(440)])), /PCM16/);
});

test('trim, fades and mono create an exact separate WAV with verified source unchanged', async () => {
  const pcm = await readStudioPcmWav(wav([tone(220), tone(440)]));
  const before = pcm.channels.map(channel => channel.slice());
  const result = await renderStudioAudioEdit(pcm, { ...defaultStudioAudioEdit(pcm), startSec: .25, endSec: 1.5, fadeInSec: .1, fadeOutSec: .2, mono: true });
  assert.equal(result.frames, 20000);
  assert.equal(result.channels, 1);
  assert.equal(result.stats.durationSec, 1.25);
  const edited = await readStudioPcmWav(result.blob);
  assert.equal(edited.channels[0][0], 0);
  assert.equal(edited.channels[0].at(-1), 0);
  // Interior sample matches the actual cut/downmix, not a resampled source.
  const sampleIndex = 7111;
  const expected = (before[0][4000 + sampleIndex] + before[1][4000 + sampleIndex]) / 2;
  assert.ok(Math.abs(edited.channels[0][sampleIndex] - expected) < .0001);
  assert.deepEqual(pcm.channels, before);
  const url = `data:audio/wav;base64,${Buffer.from(await result.blob.arrayBuffer()).toString('base64')}`;
  assert.equal(isSafeProjectAssetUrl(url, 'audio'), true);
});

test('manual gain protects sample peaks without changing stereo channel balance', async () => {
  const pcm = await readStudioPcmWav(wav([tone(220, .3), tone(220, .6)]));
  const result = await renderStudioAudioEdit(pcm, { ...defaultStudioAudioEdit(pcm), gainDb: 12 });
  assert.equal(result.gainLimited, true);
  assert.ok(result.stats.peak <= db(-1) && result.stats.peak > db(-1) - .0001);
  assert.ok(result.appliedGainDb > 0 && result.appliedGainDb < 12);
  const edited = await readStudioPcmWav(result.blob);
  for (let i = 0; i < frames; i += 29) assert.ok(Math.abs(edited.channels[0][i] * 2 - edited.channels[1][i]) < .0002);
  const quieter = await renderStudioAudioEdit(pcm, { ...defaultStudioAudioEdit(pcm), gainDb: -6 });
  assert.ok(Math.abs(quieter.stats.peak - .6 * db(-6)) < .0001);
});

test('normalization is bounded, measures actual exported signal, and does not claim clipping repair', async () => {
  const input = tone(220, .15); input[31] = 1;
  const pcm = await readStudioPcmWav(wav([input]));
  assert.equal(analyzeStudioAudio(pcm).clippedSamples, 1);
  const normalized = await renderStudioAudioEdit(pcm, { ...defaultStudioAudioEdit(pcm), normalizePeak: true });
  assert.ok(normalized.stats.peak <= db(-1));
  assert.equal(normalized.stats.clippedSamples, 0);
  assert.equal(analyzeStudioAudio(pcm).clippedSamples, 1);
  const quiet = await readStudioPcmWav(wav([tone(220, .015)]));
  const boosted = await renderStudioAudioEdit(quiet, { ...defaultStudioAudioEdit(quiet), normalizePeak: true });
  assert.equal(boosted.gainLimited, true);
  assert.ok(Math.abs(boosted.appliedGainDb - 24) < .000001);
  assert.ok(boosted.stats.peak < .3);
});

test('overlapping fades remain bounded and produce exact zero edges', async () => {
  const pcm = await readStudioPcmWav(wav([tone(220)]));
  const result = await renderStudioAudioEdit(pcm, { ...defaultStudioAudioEdit(pcm), endSec: .5, fadeInSec: 10, fadeOutSec: 10 });
  const output = await readStudioPcmWav(result.blob);
  assert.equal(output.frames, 8000);
  assert.equal(output.channels[0][0], 0);
  assert.equal(output.channels[0].at(-1), 0);
  assert.ok(result.stats.peak > 0 && result.stats.peak <= .3);
});

test('invalid edits and unverifiable output are rejected rather than exported', async () => {
  const pcm = await readStudioPcmWav(wav([tone(220)]));
  const initial = defaultStudioAudioEdit(pcm);
  for (const edit of [{ startSec: -1 }, { startSec: 2 }, { endSec: 3 }, { endSec: .01 }, { fadeInSec: Infinity }, { fadeOutSec: -1 }, { gainDb: 18 }, { gainDb: NaN }]) {
    await assert.rejects(renderStudioAudioEdit(pcm, { ...initial, ...edit }));
  }
  for (const channel of [new Float32Array(frames), new Float32Array(frames).fill(.1)]) {
    const bad: StudioPcmAudio = { ...pcm, channels: [channel] };
    await assert.rejects(renderStudioAudioEdit(bad, initial));
  }
  const broken = tone(220); broken[42] = NaN;
  assert.throws(() => analyzeStudioAudio({ ...pcm, channels: [broken] }));
  await assert.rejects(renderStudioAudioEdit({ ...pcm, channels: [broken] }, initial));
  const stereo = await readStudioPcmWav(wav([tone(220), tone(220).map(v => -v)]));
  await assert.rejects(renderStudioAudioEdit(stereo, { ...initial, mono: true }));
});


test('quality copy removes measured DC and excess peaks without changing source duration or bytes', async () => {
  const original = wav([tone(220, .4).map(value => value + .22), tone(440, .94)]);
  const bytes = Buffer.from(await original.arrayBuffer());
  const repaired = await prepareStudioQualityAudio(original);
  assert.equal(repaired.quality.reused, false);
  assert.ok(repaired.quality.repairs.includes('dc') && repaired.quality.repairs.includes('headroom'));
  assert.ok(repaired.quality.before.dc[0] > .21);
  assert.ok(repaired.quality.before.peak > .93);
  assert.ok(repaired.quality.after.dc.every(mean => Math.abs(mean) < .0001));
  assert.ok(repaired.quality.after.peak <= db(-1) + 1 / 32768);
  const decoded = await readStudioPcmWav(repaired.blob);
  assert.equal(decoded.frames, frames); assert.equal(decoded.channels.length, 2);
  assert.deepEqual(inspectStudioAudioQuality(decoded), repaired.quality.after);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);
  const again = await prepareStudioQualityAudio(repaired.blob);
  assert.equal(again.quality.reused, true); assert.equal(again.blob, repaired.blob);
});

test('quality copy preserves compliant WAV bytes; valid extra RIFF metadata is canonicalized without inventing samples', async () => {
  const original = wav([tone(220)]);
  const ready = await prepareStudioQualityAudio(original);
  assert.equal(ready.blob, original); assert.equal(ready.quality.reused, true); assert.deepEqual(ready.quality.repairs, []);
  const raw = Buffer.from(await original.arrayBuffer());
  const junk = Buffer.alloc(12); junk.write('JUNK'); junk.writeUInt32LE(3, 4); junk.write('abc', 8);
  const tagged = Buffer.concat([raw.subarray(0, 12), junk, raw.subarray(12)]); tagged.writeUInt32LE(tagged.length - 8, 4);
  const metadata = new Blob([tagged], { type: 'audio/wav' });
  const result = await prepareStudioQualityAudio(metadata);
  assert.deepEqual(result.quality.repairs, ['container']); assert.equal(result.blob.size, original.size);
  const before = await readStudioPcmWav(metadata), after = await readStudioPcmWav(result.blob);
  assert.equal(after.frames, before.frames);
  assert.ok(after.channels[0].every((sample, i) => Math.abs(sample - before.channels[0][i]) <= 1 / 32768));
  assert.deepEqual(Buffer.from(await metadata.arrayBuffer()), tagged);
  await assert.rejects(prepareStudioQualityAudio(new Blob([tagged.subarray(0, tagged.length - 1)], { type: 'audio/wav' })), /PCM16/);
});

test('quality profile refuses hard clipping, DC-only or nearly cancelling mono; stereo remains available', async () => {
  const left = tone(220, .4), right = left.map(value => -value * .99);
  const opposite = wav([left, right]);
  assert.ok(inspectStudioAudioQuality(await readStudioPcmWav(opposite)).monoRetention < .01);
  await assert.rejects(prepareStudioQualityAudio(opposite, { mono: true, exportRate: 48000 }), /auslöschen/);
  assert.equal((await prepareStudioQualityAudio(opposite)).blob, opposite);
  const clipped = wav([tone(220).map((value, i) => i === 100 ? 1 : value)]);
  await assert.rejects(prepareStudioQualityAudio(clipped), /nicht zuverlässig rekonstruieren/);
  await assert.rejects(prepareStudioQualityAudio(wav([new Float32Array(frames).fill(.25)])), /wechselndes Audiosignal/);
});

test('quality copy uses existing bounded resampling, refuses abort, retains exact target geometry and avoids unnecessary boosting', async () => {
  const source = wav([tone(220, .2).map(value => value + .14), tone(220, .3).map(value => value - .13)]);
  const result = await prepareStudioQualityAudio(source, { mono: true, exportRate: 48000 });
  assert.equal(result.sampleRate, 48000); assert.equal(result.frames, frames * 3); assert.equal(result.channels, 1);
  assert.ok(result.quality.repairs.includes('mono') && result.quality.repairs.includes('rate') && result.quality.repairs.includes('dc'));
  assert.ok(result.quality.after.peak < .3); assert.ok(Math.abs(result.quality.after.dc[0]) < .001);
  const cancel = new AbortController(); const pending = prepareStudioQualityAudio(source, { mono: true, exportRate: 48000 }, cancel.signal);
  cancel.abort(); await assert.rejects(pending, { name: 'AbortError' });
});

test('explicit montage tail leaves the entire edited waveform byte-identical and fills only the missing time', async () => {
  const pcm = await readStudioPcmWav(wav([tone(220,.15,25600),tone(340,.17,25600)]));
  const old = pcm.channels.map(x => x.slice());
  for (const exportRate of [undefined, 24000] as const) {
    const edit = { ...defaultStudioAudioEdit(pcm), exportRate, fadeOutSec:.06 };
    const plain = await renderStudioAudioEdit(pcm, edit);
    const extended = await renderStudioAudioEdit(pcm, { ...edit, padToSec: 2 });
    assert.equal(plain.stats.durationSec,1.6);
    assert.equal(extended.stats.durationSec,2);
    const original = Buffer.from(await plain.blob.arrayBuffer());
    const copy = Buffer.from(await extended.blob.arrayBuffer());
    assert.deepEqual(copy.subarray(44,original.length), original.subarray(44));
    assert.ok(copy.subarray(original.length).every(n => n === 0));
    assert.deepEqual(pcm.channels, old);
    assert.equal((await readStudioPcmWav(extended.blob)).frames,(exportRate ?? pcm.sampleRate) * 2);
  }
  for (const padToSec of [1,2.1,61,NaN]) {
    await assert.rejects(renderStudioAudioEdit(pcm, {...defaultStudioAudioEdit(pcm),padToSec}), /Zielzeit/);
  }
  const longer = await readStudioPcmWav(wav([tone(220,.3,48000)]));
  await assert.rejects(renderStudioAudioEdit(longer,{...defaultStudioAudioEdit(longer),padToSec:2}),/Zielzeit/);
});
