import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { checkProjectVideoDuration } from '../server/projectVideoDuration.ts';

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

assert.deepEqual(await checkProjectVideoDuration(renderClip(1200.2, 'mp4'), 'video/mp4', 'import'),
  { status: 'valid', durationSec: 1200.2 }, 'source footage may be trimmed in a bounded final film');

const fakeMp4 = Buffer.alloc(2048);
fakeMp4.write('ftyp', 4);
for (const source of ['ltx', 'scene', 'import'] as const) {
  assert.deepEqual(await checkProjectVideoDuration(fakeMp4, 'video/mp4', source), { status: 'invalid' });
}
console.log('MP4 and WebM media validation passed for LTX, scene uploads and source imports.');
