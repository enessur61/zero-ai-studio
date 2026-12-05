import assert from 'node:assert/strict';
import { parseBase64DataUrl, supportedCpuMp4VideoGeometry } from '../server/mediaUtils.ts';

const imageBytes = Buffer.from('small image payload');
const imageUrl = `data:image/jpeg;base64,${imageBytes.toString('base64')}`;
const image = parseBase64DataUrl(imageUrl, ['image/jpeg', 'image/png'], 1024);
assert.deepEqual(image, {
  mimeType: 'image/jpeg',
  data: imageBytes.toString('base64'),
  byteLength: imageBytes.length,
});

const parameterizedAudioUrl = `data:audio/webm;codecs=opus;base64,${imageBytes.toString('base64')}`;
assert.equal(
  parseBase64DataUrl(parameterizedAudioUrl, ['audio/webm'], 1024)?.mimeType,
  'audio/webm'
);
assert.equal(parseBase64DataUrl(imageUrl, ['image/png'], 1024), null);
assert.equal(parseBase64DataUrl(imageUrl, ['image/jpeg'], 2), null);
assert.equal(parseBase64DataUrl('data:image/jpeg;base64,%%%bad%%%', ['image/jpeg'], 1024), null);
assert.equal(parseBase64DataUrl('not a data url', ['image/jpeg'], 1024), null);

console.log('Media validation tests passed: MIME types, base64 data, and upload size limits.');

// The production CPU exporter must not accept a matching coded resolution
// when the actual display aspect or orientation differs.
for (const [width, height] of [[720,1280],[1280,720],[1080,1920],[1920,1080]]) {
  const video = { width, height };
  for (const sample_aspect_ratio of [undefined, 'N/A', '0:1', '1:1', '2:2']) {
    assert.equal(supportedCpuMp4VideoGeometry({ ...video, sample_aspect_ratio }), true);
  }
  for (const sample_aspect_ratio of ['2:1', '1:2', '-1:-1', '1:0', '1:1:1', 'bad', '']) {
    assert.equal(supportedCpuMp4VideoGeometry({ ...video, sample_aspect_ratio }), false);
  }
  for (const rotation of [90, 180, -90, 45, 'NaN', '']) {
    assert.equal(supportedCpuMp4VideoGeometry({ ...video, side_data_list: [{ rotation }] }), false);
    assert.equal(supportedCpuMp4VideoGeometry({ ...video, tags: { rotate: String(rotation) } }), false);
  }
  assert.equal(supportedCpuMp4VideoGeometry({ ...video, tags: { rotate: '90' }, side_data_list: [{ rotation: 0 }] }), false);
  assert.equal(supportedCpuMp4VideoGeometry({ ...video, side_data_list: [{ rotation: 360 }] }), true);
}
assert.equal(supportedCpuMp4VideoGeometry({ width: 640, height: 480 }), false);
console.log('CPU MP4 display-geometry validation passed.');
