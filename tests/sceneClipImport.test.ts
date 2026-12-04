import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importSceneClip } from '../lib/sceneClipImport.ts';
const clip = (type = 'video/mp4') => {
  const data = new Uint8Array(1024);
  data.set(type === 'video/webm' ? [0x1a, 0x45, 0xdf, 0xa3] : [0, 0, 0, 32, 102, 116, 121, 112]);
  return new Blob([data], { type });
};
const asset = { id: 'clip-1', projectId: 'p/1', sceneId: 's/2', jobId: null, contentType: 'video/mp4', sizeBytes: 1024, createdAt: '2026-12-02T00:00:00Z' };
const ok = (fields = {}) => new Response(JSON.stringify({ serverPersisted: true, asset: { ...asset, ...fields } }));
test('original file goes directly to the selected project scene archive, without a Wan job', async () => {
  const file = clip();
  const result = await importSceneClip('p/1', 's/2', file, undefined, async (url, init) => {
    assert.equal(url, '/api/projects/p%2F1/scenes/s%2F2/video');
    assert.equal(init?.method, 'PUT'); assert.equal(init?.credentials, 'same-origin'); assert.equal(init?.body, file);
    assert.equal(new Headers(init?.headers).get('X-Zero-Video-Type'), 'video/mp4');
    assert.equal(new Headers(init?.headers).get('X-Zero-Wan-Job-Id'), null);
    return ok();
  });
  assert.deepEqual(result, asset);
});
test('valid WebM headers and files without a MIME label use their actual format', async () => {
  for (const file of [clip('video/webm'), clip('')]) {
    const format = file.type || 'video/mp4';
    await importSceneClip('p/1', 's/2', file, undefined, async (_, init) => {
      assert.equal(new Headers(init?.headers).get('X-Zero-Video-Type'), format);
      assert.equal(new Headers(init?.headers).get('X-Zero-Video-Source'), 'import');
      return ok({ contentType: format });
    });
  }
});
test('invalid header, wrong MIME and undersized file never upload', async () => {
  for (const file of [new Blob([new Uint8Array(1024)], {type:'video/mp4'}), clip('image/jpeg'), new Blob(['x'])]) {
    let calls = 0;
    await assert.rejects(importSceneClip('p/1', 's/2', file, undefined, async () => { calls++; return ok(); }));
    assert.equal(calls, 0);
  }
});
test('reject missing confirmation and a mismatched project, scene, size or job', async () => {
  for (const fields of [{projectId:'other'}, {sceneId:'other'}, {sizeBytes:12}, {jobId:'wan'}, {id:''}]) {
    await assert.rejects(importSceneClip('p/1', 's/2', clip(), undefined, async () => ok(fields)), /Archivierung/);
  }
  await assert.rejects(importSceneClip('p/1', 's/2', clip(), undefined, async () => new Response('{}')), /Archivierung/);
});
test('project switch abort prevents stale upload completion and server errors are surfaced', async () => {
  const controller = new AbortController();
  await assert.rejects(importSceneClip('p/1', 's/2', clip(), controller.signal, async () => { controller.abort(); return ok(); }), {name:'AbortError'});
  await assert.rejects(importSceneClip('p/1', 's/2', clip(), undefined, async () => new Response('{"error":"Projektlimit erreicht"}', {status:413})), /Projektlimit/);
});

test('LTX clips identify their source for the server duration policy', async () => {
  await importSceneClip('p/1', 's/2', clip(), undefined, async (_, init) => {
    assert.equal(new Headers(init?.headers).get('X-Zero-Video-Source'), 'ltx');
    return ok();
  }, undefined, 'ltx');
});
