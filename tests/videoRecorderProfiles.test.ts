import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseVideoRecorder, videoRecorderMimeCandidates } from '../lib/videoRecorderMime.ts';

test('portrait and landscape 1080p use AVC level 4, not level 3', () => {
  for (const [w,h] of [[1080,1920],[1920,1080]]) {
    const candidates = videoRecorderMimeCandidates(w,h,24,true,true);
    assert.equal(candidates[0], 'video/mp4;codecs=avc1.42E028,mp4a.40.2');
    assert.ok(candidates.every(mime => mime.startsWith('video/mp4')));
    assert.ok(candidates.some(mime => mime.includes('avc1.4D4028')));
  }
});
test('720p uses level 3.1; silent export omits the AAC hint', () => {
  const candidates = videoRecorderMimeCandidates(720,1280,24,false,true);
  assert.equal(candidates[0], 'video/mp4;codecs=avc1.42E01F');
  assert.ok(candidates.every(mime => !mime.includes('mp4a')));
});
test('try later supported AVC profile if constructor throws or negotiates incompatible MP4', () => {
  const candidates = videoRecorderMimeCandidates(1080,1920,24,true,true);
  const tried: (string | undefined)[] = [];
  const selected = chooseVideoRecorder(candidates, () => true, mime => {
    tried.push(mime);
    if (mime === candidates[0]) throw Error('profile unavailable');
    if (mime === candidates[1]) return { mimeType: 'video/mp4;codecs=vp9,opus' };
    return { mimeType: 'video/mp4;codecs=avc1.42E028,mp4a.40.2' };
  }, true);
  assert.deepEqual(tried, candidates.slice(0,3));
  assert.match(selected.mimeType, /avc1/);
});
test('unavailable or throwing MIME probes still allow a compatible default recorder', () => {
  const candidates = videoRecorderMimeCandidates(720,1280,24,true,true);
  const selected = chooseVideoRecorder(candidates, () => { throw Error('unsupported query'); }, mime => {
    assert.equal(mime, undefined); return { mimeType: '' };
  }, true);
  assert.equal(selected.mimeType, '');
});
test('generic MP4 negotiation with VP9 or Opus is rejected, not reported as compatible', () => {
  assert.throws(() => chooseVideoRecorder(['video/mp4'], () => true, () => ({ mimeType: 'video/mp4;codecs=vp9,opus' }), true), /H\.264.*AAC-LC/);
  assert.throws(() => chooseVideoRecorder(['video/mp4'], () => true, () => ({ mimeType: 'video/webm;codecs=vp9' }), true), /keinen MP4-Export/);
});
test('optional manual non-MP4 mode retains WebM fallback', () => {
  const candidates = videoRecorderMimeCandidates(720,1280,24,false,false);
  const selected = chooseVideoRecorder(candidates, mime => mime.startsWith('video/webm'), mime => ({ mimeType: mime ?? '' }), false);
  assert.equal(selected.mimeType, 'video/webm;codecs=vp9');
});
