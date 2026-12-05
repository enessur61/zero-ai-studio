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

test('optional WebM export chooses an explicit WebM profile before generic MP4', async () => {
  const optional = videoRecorderMimeCandidates(1080, 1920, 24, true, false);
  const webm = 'video/webm;codecs=vp8,opus';
  const probe = only('video/mp4', webm);
  const tried: Array<string | undefined> = [];
  const choice = await chooseProductionRecorder(optional, probe, mime => {
    tried.push(mime);
    // The browser reports only a generic hint before the recorder starts.
    return { mimeType: mime ?? '' };
  }, false, true, false, false, ready);
  assert.equal(choice.conversion, 'none');
  assert.equal(choice.mimeType, webm);
  assert.deepEqual(tried, [webm]);
});

test('optional WebM export keeps explicit native MP4 first and the generic MP4 fallback', async () => {
  const optional = videoRecorderMimeCandidates(1080, 1920, 24, true, false);
  const native = await chooseProductionRecorder(optional,
    only(candidates[0], 'video/webm;codecs=vp9,opus', 'video/mp4'), construct, false, true, false, false, ready);
  assert.equal(native.mimeType, candidates[0]);
  const generic = await chooseProductionRecorder(optional, only('video/mp4'), construct, false, true, false, false, ready);
  assert.equal(generic.mimeType, 'video/mp4');
});
test('AVC/Opus remains local when the CPU server is not approved', async () => {
  const choice = await chooseProductionRecorder(candidates, only('video/mp4;codecs=avc1,opus', 'video/webm;codecs=vp8,opus'), construct, true, true, true, false, ready);
  assert.equal(choice.conversion, 'opus-aac');
});

test('qualified AVC/Opus recorder enables local AAC conversion when generic AVC probing fails', async () => {
  const qualified = 'video/mp4;codecs=avc1.42E028,opus';
  const probe = only(qualified, 'video/mp4');
  const choice = await chooseProductionRecorder(candidates, probe, construct, true, true, true, false, ready);
  assert.equal(choice.conversion, 'opus-aac');
  assert.equal(choice.mimeType, qualified);
  const withoutDecoder = await chooseProductionRecorder(candidates, probe, construct, true, true, false, false, ready);
  assert.equal(withoutDecoder.conversion, 'none');
  assert.equal(withoutDecoder.mimeType, 'video/mp4');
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

test('throwing AVC/Opus probe preserves generic Safari MP4 fallback', async () => {
  const probe = (mime: string) => {
    if (mime === 'video/mp4;codecs=avc1,opus') throw Error('codec probe unavailable');
    return mime === 'video/mp4';
  };
  const choice = await chooseProductionRecorder(candidates, probe, construct, true, true, true, false, ready);
  assert.equal(choice.conversion, 'none');
  assert.equal(choice.mimeType, 'video/mp4');
});
test('CPU conversion rejects recorder reporting a non-WebM container', async () => {
  await assert.rejects(chooseProductionRecorder(candidates, only('video/webm;codecs=vp8,opus'),
    () => ({ mimeType: 'video/mp4;codecs=avc1,mp4a.40.2' }), true, true, false, true, async () => true), /WebM/);
});
test('CPU conversion can try another WebM profile after a mismatched constructor MIME', async () => {
  const choice = await chooseProductionRecorder(candidates, only('video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus'),
    mime => ({ mimeType: mime?.includes('vp8') ? 'video/mp4' : mime! }), true, true, false, true, async () => true);
  assert.equal(choice.mimeType, 'video/webm;codecs=vp9,opus');
  assert.equal(choice.conversion, 'webm-cpu');
});
