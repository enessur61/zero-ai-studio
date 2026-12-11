import assert from 'node:assert/strict';
import { getRecordingMimeError } from '../lib/videoRecorderMime.ts';

for (const mime of ['', 'video/mp4', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'VIDEO/MP4; CODECS="avc3.4d401f, mp4a.40.2"', 'video/mp4;codecs=avc1', 'video/mp4;codecs=mp4a', 'video/mp4;codecs=h264,aac']) {
  assert.equal(getRecordingMimeError(mime, true), null, mime);
}
for (const mime of ['video/mp4;codecs=vp9,opus', 'video/mp4;codecs=avc1.42E01E,opus', 'video/mp4;codecs=av01.0.04M.08', 'video/mp4;codecs=avc1.42E01E,mp4a.40.5', 'video/mp4;codecs=hvc1.1.6.L93.B0']) {
  assert.match(getRecordingMimeError(mime, true) ?? '', /H\.264.*AAC-LC/, mime);
  assert.notEqual(getRecordingMimeError(mime, false), null, 'MP4 validation is never relaxed');
}
assert.equal(getRecordingMimeError('video/mp4;codecs=avc1.42E028,opus', true, true), null,
  'only temporary recordings on the AAC conversion path may use Opus');
assert.match(getRecordingMimeError('video/mp4;codecs=vp9,opus', true, true) ?? '', /H\.264/);
assert.match(getRecordingMimeError('video/webm;codecs=vp9,opus', true) ?? '', /keinen MP4-Export/);
assert.equal(getRecordingMimeError('video/webm;codecs=vp9,opus', false), null, 'manual non-MP4 mode remains available');
console.log('videoRecorderMime: explicit incompatible codecs, unknown Safari hints and WebM policy passed');
