import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseProductionRecorder } from '../lib/cpuMp4Client.ts';
import { videoRecorderMimeCandidates } from '../lib/videoRecorderMime.ts';
const candidates = videoRecorderMimeCandidates(1080, 1920, 24, true, true);
const construct = (mime?: string) => ({ mimeType: mime || 'video/mp4;codecs=vp9,opus' });
const ready = async () => { throw Error('unexpected status request'); };
const only = (...values: string[]) => (mime: string) => values.includes(mime);

test('native AAC wins without checking CPU server', async () => {
  const choice = await chooseProductionRecorder(candidates, only(candidates[0]), construct, true, true, true, true, ready);
  assert.equal(choice.conversion, 'none');
});
test('AVC/Opus remains local when the CPU server is not approved', async () => {
  const choice = await chooseProductionRecorder(candidates, only('video/mp4;codecs=avc1,opus', 'video/webm;codecs=vp8,opus'), construct, true, true, true, false, ready);
  assert.equal(choice.conversion, 'opus-aac');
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
