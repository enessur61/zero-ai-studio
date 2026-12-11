import assert from 'node:assert/strict';
import {
  isValidProjectVideoPayload,
  MAX_PROJECT_VIDEO_BYTES,
  MAX_PROJECT_VIDEO_COUNT,
  MAX_PROJECT_VIDEO_STORAGE_BYTES,
} from '../server/projectVideoStore.ts';

const mp4 = Buffer.alloc(2048);
mp4.write('ftyp', 4, 'ascii');
assert.equal(isValidProjectVideoPayload(mp4, 'video/mp4'), true);
const legacyLimitMp4 = Buffer.alloc(8 * 1024 * 1024 + 1);
legacyLimitMp4.write('ftyp', 4, 'ascii');
assert.equal(isValidProjectVideoPayload(legacyLimitMp4, 'video/mp4'), true, 'MP4 clips larger than the former 8 MB limit are accepted');
assert.equal(isValidProjectVideoPayload(mp4, 'video/webm'), false);

const webm = Buffer.alloc(2048);
Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).copy(webm);
assert.equal(isValidProjectVideoPayload(webm, 'video/webm'), true);
assert.equal(isValidProjectVideoPayload(webm, 'video/mp4'), false);

assert.equal(isValidProjectVideoPayload(Buffer.alloc(1023), 'video/mp4'), false);
assert.equal(isValidProjectVideoPayload(Buffer.alloc(MAX_PROJECT_VIDEO_BYTES + 1), 'video/mp4'), false);
assert.equal(isValidProjectVideoPayload(Buffer.alloc(2048), 'application/octet-stream'), false);
assert.equal(isValidProjectVideoPayload('not-a-buffer', 'video/mp4'), false);

assert.equal(MAX_PROJECT_VIDEO_BYTES, 100 * 1024 * 1024);
assert.equal(MAX_PROJECT_VIDEO_STORAGE_BYTES, 500 * 1024 * 1024);
assert.equal(MAX_PROJECT_VIDEO_COUNT, 120);

console.log('ZERO project video payload and retention policy tests passed.');

const { createProjectVideoAssetStore } = await import('../server/projectVideoStore.ts');
let archived: Record<string, unknown> | undefined;
let inserts = 0;
let usage = { bytes: '0', count: '0' };
const client = {
  async query(sql: string, values: unknown[] = []) {
    if (sql.includes('WHERE asset_id = $1 AND principal_hash')) return { rows: archived?.asset_id === values[0] ? [archived] : [] };
    if (sql.includes('COUNT(*)')) return { rows: [usage] };
    if (sql.includes('INSERT INTO zero_project_video_assets')) {
      inserts++;
      const [asset_id, project_id, scene_id, , job_id, content_type, size_bytes, sha256] = values;
      archived = { asset_id, project_id, scene_id, job_id, content_type, size_bytes, sha256, created_at: new Date() };
      return { rows: [archived] };
    }
    return { rows: [] };
  },
  release() {},
};
const store = createProjectVideoAssetStore({ connect: async () => client } as never);
const input = { projectId: 'project', sceneId: 'scene', principalHash: 'b'.repeat(64),
  productionSignature: 'a'.repeat(64), contentType: 'video/mp4' as const, payload: mp4 };
const first = await store.put(input);
const replay = await store.put({ ...input, payload: legacyLimitMp4 });
assert.deepEqual(replay, first);
assert.equal(inserts, 1, 'a retried signed upload must preserve the first complete clip');

const unsigned = { ...input, productionSignature: undefined };
usage = { bytes: String(MAX_PROJECT_VIDEO_STORAGE_BYTES - mp4.length), count: '119' };
await store.put(unsigned);
assert.equal(inserts, 2, 'clip 120 fits exactly within the archive byte budget');
usage = { bytes: '0', count: '120' };
await assert.rejects(store.put(unsigned), /120 gespeicherten Clips/);
usage = { bytes: String(MAX_PROJECT_VIDEO_STORAGE_BYTES - mp4.length + 1), count: '119' };
await assert.rejects(store.put(unsigned), /Speicherlimit/);
assert.equal(inserts, 2, 'count or byte overflow never writes an asset');
