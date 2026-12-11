import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { checkProjectVideoDuration } from '../server/projectVideoDuration.ts';
import { assertMeasuredLtxDuration, ltx23ClipDuration } from '../lib/fullSceneProduction.ts';
import { VIDEO_EXPORT_FPS } from '../lib/videoFramePlan.ts';

function renderClip(seconds: number, container: 'mp4' | 'webm'): Buffer {
  const codec = container === 'mp4'
    ? ['-c:v', 'mpeg4', '-movflags', 'frag_keyframe+empty_moov']
    : ['-c:v', 'libvpx'];
  return execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=32x32:rate=5',
    '-t', String(seconds), ...codec, '-f', container, 'pipe:1',
  ], { timeout: 15_000 });
}

for (const container of ['mp4', 'webm'] as const) {
  const type = `video/${container}`;
  assert.deepEqual(await checkProjectVideoDuration(renderClip(10, container), type, 'ltx'),
    { status: 'valid', durationSec: 10 });
  const longer = renderClip(10.2, container);
  assert.deepEqual(await checkProjectVideoDuration(longer, type, 'ltx'), { status: 'too-long' });
  assert.deepEqual(await checkProjectVideoDuration(longer, type, 'import'),
    { status: 'valid', durationSec: 10.2 });
  assert.deepEqual(await checkProjectVideoDuration(renderClip(80, container), type, 'scene'),
    { status: 'valid', durationSec: 80 });
}

// Real MP4 packet timestamps at the renderer's CFR boundary. The browser
// already accepts one extra source frame, but the authored cut stays at 10s.
function renderFrameCount(frames: number): Buffer {
  return execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=32x32:rate=${VIDEO_EXPORT_FPS}`,
    '-frames:v', String(frames), '-c:v', 'mpeg4', '-movflags', 'frag_keyframe+empty_moov',
    '-f', 'mp4', 'pipe:1',
  ], { timeout: 15_000 });
}
const maxCutFrames = 10 * VIDEO_EXPORT_FPS;
const extraFrameDuration = (maxCutFrames + 1) / VIDEO_EXPORT_FPS;
assert.equal(ltx23ClipDuration(10), 10);
assert.throws(() => ltx23ClipDuration(extraFrameDuration));
assert.doesNotThrow(() => assertMeasuredLtxDuration(extraFrameDuration));
const padded = await checkProjectVideoDuration(renderFrameCount(maxCutFrames + 1), 'video/mp4', 'ltx');
assert.equal(padded.status, 'valid', 'one source-frame tail accepted by both browser and server');
if (padded.status === 'valid') assert.ok(Math.abs(padded.durationSec - extraFrameDuration) <= 0.000001);
assert.throws(() => assertMeasuredLtxDuration((maxCutFrames + 2) / VIDEO_EXPORT_FPS));
assert.deepEqual(await checkProjectVideoDuration(renderFrameCount(maxCutFrames + 2), 'video/mp4', 'ltx'), { status: 'too-long' });

assert.deepEqual(await checkProjectVideoDuration(renderClip(1200.2, 'mp4'), 'video/mp4', 'import'),
  { status: 'valid', durationSec: 1200.2 }, 'source footage may be trimmed in a bounded final film');

const fakeMp4 = Buffer.alloc(2048);
fakeMp4.write('ftyp', 4);
for (const source of ['ltx', 'scene', 'import'] as const) {
  assert.deepEqual(await checkProjectVideoDuration(fakeMp4, 'video/mp4', source), { status: 'invalid' });
}
console.log('MP4 and WebM media validation passed for LTX, scene uploads and source imports.');
