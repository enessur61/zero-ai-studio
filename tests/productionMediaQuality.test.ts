import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectVoiceBuffer, inspectVoicePcm } from '../lib/voicePcmQuality.ts';
import { renderAdditionalSceneSound } from '../lib/sceneSoundDesign.ts';

test('quiet and expressive speech is not amplified', () => {
  const pcm = Float32Array.from([0, 0.05, -0.3, 0.2]);
  const original = pcm.slice();
  assert.equal(inspectVoicePcm([pcm]).gain, 1);
  assert.deepEqual(pcm, original);
});
test('overshooting PCM is attenuated to the target peak without clipping', () => {
  const pcm = Float32Array.from([0, -1.2, 0.9995, 0.2]);
  const quality = inspectVoicePcm([pcm]);
  assert.equal(quality.nearFullScaleFraction, 0.5);
  assert.ok(Math.abs(quality.peak * quality.gain - 0.98) < 1e-10);
});
test('non-finite samples in any channel are rejected', () => {
  for (const invalid of [NaN, Infinity, -Infinity]) assert.throws(() => inspectVoicePcm([Float32Array.of(0.1, 0.2), Float32Array.of(0.1, invalid)]), /PCM-Werte/);
});
test('invalid PCM windows and channel shapes are rejected', () => {
  for (const channels of [[], [new Float32Array(0)], [Float32Array.of(0), Float32Array.of(0, 0)]]) assert.throws(() => inspectVoicePcm(channels), /PCM/);
  assert.throws(() => inspectVoicePcm([Float32Array.of(0, 1)], 0, 3), /PCM/);
  assert.equal(inspectVoicePcm([Float32Array.of(2, 0.5, 0.2)], 1, 3).gain, 1);
});
test('audio buffer wrapper inspects every channel', () => {
  const channels = [Float32Array.of(0.2, -0.3), Float32Array.of(0.4, -1.2)];
  const quality = inspectVoiceBuffer({ numberOfChannels: 2, length: 2, getChannelData: i => channels[i] });
  assert.ok(quality.gain < 1);
  assert.throws(() => inspectVoiceBuffer({ numberOfChannels: 0, length: 2, getChannelData: () => assert.fail() }));
});
for (const kind of ['heartbeat', 'thunder', 'door-slam'] as const) test(kind + ' creates a deterministic bounded non-silent accent', () => {
  const samples = renderAdditionalSceneSound(kind, 16000, 1.6);
  assert.equal(samples.length, 25600);
  assert.equal(Math.abs(samples[0]), 0);
  assert.equal(Math.abs(samples.at(-1)!), 0);
  assert.ok(samples.every(x => Number.isFinite(x) && Math.abs(x) <= 1));
  assert.ok(samples.some(x => Math.abs(x) > 0.05));
  assert.deepEqual(samples, renderAdditionalSceneSound(kind, 16000, 1.6));
});
test('new effects differ and invalid allocation sizes fail', () => {
  assert.notDeepEqual(renderAdditionalSceneSound('heartbeat', 16000, 1.6), renderAdditionalSceneSound('thunder', 16000, 1.6));
  for (const duration of [NaN, Infinity, 0, 5]) assert.throws(() => renderAdditionalSceneSound('thunder', 16000, duration), RangeError);
});
