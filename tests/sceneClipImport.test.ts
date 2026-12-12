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

async function within<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('archive stalled')), 500); })]); }
  finally { clearTimeout(timer); }
}

test('cancelling a stalled local clip header read never starts an archive upload', async () => {
  const controller = new AbortController();
  let entered!: () => void, deliver!: (data: ArrayBuffer) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const header = new Blob();
  header.arrayBuffer = () => new Promise(resolve => { deliver = resolve; entered(); });
  const file = clip();
  file.slice = () => header;
  const pending = importSceneClip('p/1', 's/2', file, controller.signal, async () => assert.fail('cancelled read must not upload'));
  await within(started);
  controller.abort();
  await assert.rejects(within(pending), { name: 'AbortError' });
  deliver(new Uint8Array([0, 0, 0, 32, 102, 116, 121, 112]).buffer);
  await new Promise(resolve => setImmediate(resolve));
});

test('cancelling an unacknowledged archive PUT releases a late response and never retries', async () => {
  const controller = new AbortController();
  let calls = 0, cancelled = 0, entered!: () => void, deliver!: (response: Response) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const pending = importSceneClip('p/1', 's/2', clip(), controller.signal, async () => {
    calls++;
    return new Promise<Response>(resolve => { deliver = resolve; entered(); });
  });
  await within(started);
  controller.abort();
  await assert.rejects(within(pending), { name: 'AbortError' });
  deliver(new Response(new ReadableStream({ cancel() { cancelled++; } }, { highWaterMark: 0 })));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.equal(cancelled, 1);
});

test('cancelling a stalled archive acknowledgement cannot publish late success', async () => {
  const controller = new AbortController();
  let calls = 0, entered!: () => void, deliver!: (value: unknown) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const response = ok();
  response.json = () => new Promise(resolve => { deliver = resolve; entered(); });
  const pending = importSceneClip('p/1', 's/2', clip(), controller.signal, async () => { calls++; return response; });
  await within(started);
  controller.abort();
  await assert.rejects(within(pending), { name: 'AbortError' });
  deliver({ serverPersisted: true, asset });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
});

test('a signed archive still requires the exact durable archive identity', async () => {
  const { productionArchiveId } = await import('../lib/productionSignature.ts');
  const signature = 'b'.repeat(64);
  const id = await productionArchiveId('p/1', 's/2', signature);
  const controller = new AbortController();
  const result = await importSceneClip('p/1', 's/2', clip(), controller.signal, async (_, init) => {
    assert.equal(new Headers(init?.headers).get('X-Zero-Production-Signature'), signature);
    assert.equal(new Headers(init?.headers).get('X-Zero-Video-Source'), 'ltx');
    return ok({ id });
  }, signature);
  assert.equal(result.id, id);
  await assert.rejects(importSceneClip('p/1', 's/2', clip(), controller.signal, async () => ok(), signature), /Archivierung/);
});

test('explicit signed repair uploads only exact original bytes and validates the acknowledgement', async () => {
  const {productionArchiveId}=await import('../lib/productionSignature.ts');
  const file=clip(); const signature='a'.repeat(64);
  const hash=Buffer.from(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())).toString('hex');
  const proof={sha256:hash,sizeBytes:file.size,contentType:'video/mp4' as const};
  const id=await productionArchiveId('p/1','s/2',signature);
  let requests=0;
  const fetcher:typeof fetch=async (_url,init)=>{
    requests++;assert.equal(new Headers(init?.headers).get('X-Zero-Repair-Sha256'),hash);
    assert.equal(new Headers(init?.headers).get('X-Zero-Production-Signature'),signature);
    assert.equal(init?.body,file);
    return ok({id,sha256:hash});
  };
  const result=await importSceneClip('p/1','s/2',file,undefined,fetcher,signature,'ltx',proof);
  assert.equal(result.sha256,hash);
  await assert.rejects(importSceneClip('p/1','s/2',file,undefined,fetcher,signature,'ltx',{...proof,sha256:'b'.repeat(64)}),{name:'ProjectVideoIntegrityError'});
  await assert.rejects(importSceneClip('p/1','s/2',file,undefined,fetcher,undefined,'ltx',proof),{name:'ProjectVideoIntegrityError'});
  assert.equal(requests,1);
  await assert.rejects(importSceneClip('p/1','s/2',file,undefined,async()=>ok({id,sha256:'b'.repeat(64)}),signature,'ltx',proof),{name:'ProjectVideoIntegrityError'});
});
