import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVideoExportCheckpointStore } from '../lib/videoExportCheckpoint.ts';

const project = { id: 'episode-a', ownerId: 'owner-a', version: 3, updatedAt: '2026-12-06T12:00:00Z' };
const bytes = new Uint8Array(1024 * 1024 + 17).map((_, i) => i % 251);
const video = { blob: new Blob([bytes], { type: 'video/mp4' }), sizeBytes: bytes.length, mimeType: 'video/mp4', durationSec: 80,
  hasAudioTrack: true, audioTrackMetadataVerified: true, videoDecodeVerified: true, audioPlaybackVerified: false as const,
  fullSceneClipsUsed: true, subtitleSrt: '1\n00:00:00,000 --> 00:00:01,000\nHallo\n',
  mp4Recovery: { width: 1080, height: 1920, allowRecorderLeadIn: false, useVideoPresentationEnd: false } };
function fixture() {
  let file: Blob | undefined;
  let failWrite = false, writes = 0, aborts = 0;
  const root = {
    async getFileHandle(_name: string, options?: { create?: boolean }) {
      if (!file && !options?.create) throw Error('missing');
      return { async getFile() { if (!file) throw Error('missing'); return file; }, async createWritable() {
        const parts: Blob[] = [];
        return { async write(blob: Blob) { writes++; if (failWrite) throw Error('quota'); parts.push(blob); },
          async close() { file = new Blob(parts); }, async abort() { aborts++; } };
      } };
    },
    async removeEntry() { file = undefined; },
  };
  return { root, get file() { return file; }, set file(value) { file = value; }, fail() { failWrite = true; }, get writes() { return writes; }, get aborts() { return aborts; } };
}
test('original bytes and render metadata recover after a new store instance, with strict owner/version binding', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const afterReload = createVideoExportCheckpointStore(async () => f.root);
  const recovered = await afterReload.read(project);
  assert.ok(recovered); assert.deepEqual(new Uint8Array(await recovered.blob.arrayBuffer()), bytes);
  assert.equal(recovered.manifest.durationSec, 80); assert.equal(recovered.manifest.fullSceneClipsUsed, true);
  assert.equal(recovered.manifest.subtitleSrt, video.subtitleSrt); assert.deepEqual(recovered.manifest.recovery, video.mp4Recovery);
  for (const other of [{ ...project, ownerId: 'owner-b' }, { ...project, id: 'episode-b' }, { ...project, version: 4 }, { ...project, updatedAt: 'later' }, { ...project, ownerId: undefined }]) {
    assert.equal(await afterReload.read(other), undefined);
  }
  assert.equal(f.writes, 2);
});
test('corrupt/truncated bytes or malformed header never become an export', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const original = f.file!;
  f.file = original.slice(0, original.size - 1); assert.equal(await store.read(project), undefined);
  f.file = new Blob([original.slice(0, original.size - 1), new Uint8Array([255])]); assert.equal(await store.read(project), undefined);
  f.file = new Blob([new Uint8Array([255,255,255,255]), original.slice(4)]); assert.equal(await store.read(project), undefined);
  const headerByte = new Uint8Array(await original.slice(45, 46).arrayBuffer()); headerByte[0] ^= 1;
  f.file = new Blob([original.slice(0, 45), headerByte, original.slice(46)]); assert.equal(await store.read(project), undefined);
  f.file = original; assert.ok(await store.read(project));
});
test('unverified outputs or quota failure do not replace the previous committed file', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true); const original = f.file;
  for (const bad of [{ ...video, videoDecodeVerified: false }, { ...video, audioTrackMetadataVerified: false }, { ...video, mimeType: 'video/webm' }, { ...video, sizeBytes: 1 }, { ...video, mp4Recovery: undefined }]) {
    assert.equal(await store.save(project, bad), false);
  }
  assert.equal(await store.save({ ...project, ownerId: undefined }, video), false);
  assert.equal(f.writes, 2); f.fail();
  assert.equal(await store.save({ ...project, version: 4 }, video), false); assert.equal(f.file, original); assert.equal(f.aborts, 1);
  assert.ok(await store.read(project));
});
test('logout cancels queued writes, blocks new writes and removes the slot; re-login permits fresh save', async () => {
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root);
  assert.equal(await store.save(project, video), true);
  const pending = store.save(project, video), clear = store.disableAndClear();
  assert.equal(await pending, false); await clear; assert.equal(f.file, undefined);
  assert.equal(await store.save(project, video), false); assert.equal(await store.read(project), undefined);
  store.enable(); assert.equal(await store.save(project, video), true);
});
test('unsupported OPFS and explicit abort are safe', async () => {
  const unavailable = createVideoExportCheckpointStore(async () => undefined);
  assert.equal(await unavailable.save(project, video), false); assert.equal(await unavailable.read(project), undefined);
  const f = fixture(), store = createVideoExportCheckpointStore(async () => f.root), controller = new AbortController();
  controller.abort(); await assert.rejects(store.save(project, video, controller.signal), { name: 'AbortError' });
  await assert.rejects(store.read(project, controller.signal), { name: 'AbortError' }); assert.equal(f.writes, 0);
});


test('full Director checkpoint preserves bounded intent and warnings; alternate or old export cannot acquire it',async()=>{
 const f=fixture(),store=createVideoExportCheckpointStore(async()=>f.root);
 const intent=JSON.stringify(['director-full-clip-v1','qwen',false,true,true,true,false]);
 const metadata={intent,warnings:['Lippensynchronisation unbestätigt.']};
 assert.equal(await store.save(project,video,undefined,metadata),true);
 metadata.warnings.push('later mutation');
 assert.deepEqual((await store.read(project))?.manifest.directorResume,{intent,warnings:['Lippensynchronisation unbestätigt.']});
 assert.equal(await store.save(project,{...video,fullSceneClipsUsed:false},undefined,metadata),true);
 assert.equal((await store.read(project))?.manifest.directorResume,undefined);
 assert.equal(await store.save(project,video,undefined,{intent,warnings:['x'.repeat(1501)]}),true);
 assert.equal((await store.read(project))?.manifest.directorResume,undefined);
 assert.equal(await store.save(project,video),true);
 assert.equal((await store.read(project))?.manifest.directorResume,undefined);
});
