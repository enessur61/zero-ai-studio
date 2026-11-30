import assert from 'node:assert/strict';
import { ObjectUrlLease } from '../lib/objectUrlLease.ts';
import { releaseVideoPreview } from '../lib/videoPreviewLease.ts';

{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('blob:film-preview');
  const calls: string[] = [];
  const video = {
    pause: () => calls.push('pause'),
    removeAttribute: (name: string) => calls.push('remove:' + name),
    load: () => calls.push('load'),
  };
  releaseVideoPreview(video, lease, 'blob:film-preview');
  assert.deepEqual(calls, ['pause', 'remove:src', 'load'], 'media decoder is detached before URL revocation');
  assert.deepEqual(revoked, ['blob:film-preview']);
  releaseVideoPreview(video, lease, 'blob:film-preview');
  assert.deepEqual(revoked, ['blob:film-preview'], 'project switch plus unmount cannot revoke the same preview twice');
}
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('blob:broken-preview');
  const video = {
    pause: () => { throw new Error('pause failed'); },
    removeAttribute: () => { throw new Error('detach failed'); },
    load: () => { throw new Error('load failed'); },
  };
  releaseVideoPreview(video, lease, 'blob:broken-preview');
  assert.deepEqual(revoked, ['blob:broken-preview'], 'media element cleanup failures do not leak the URL lease');
}
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  releaseVideoPreview(null, lease, 'data:video/mp4;base64,AAAA');
  assert.deepEqual(revoked, [], 'non-Blob URLs are never revoked');
}
{
  class FakePreviewMedia extends EventTarget {
    src: string;
    pause() {}
    removeAttribute(name: string) { if (name === 'src') this.src = ''; }
    load() {}
    constructor(src: string) { super(); this.src = src; }
  }
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  const oldMedia = new FakePreviewMedia('blob:old-preview');
  const nextMedia = new FakePreviewMedia('blob:new-preview');
  lease.adopt(oldMedia.src);
  lease.adopt(nextMedia.src);
  releaseVideoPreview(oldMedia, lease, 'blob:old-preview');
  for (const type of ['loadedmetadata', 'canplay', 'seeked']) oldMedia.dispatchEvent(new Event(type));
  assert.equal(oldMedia.src, '', 'late media events cannot restore a detached old source');
  assert.equal(nextMedia.src, 'blob:new-preview', 'old media events cannot detach a replacement preview element');
  assert.deepEqual(revoked, ['blob:old-preview']);
  assert.equal(lease.has('blob:new-preview'), true, 'replacement URL remains owned by its own keyed media element');
}
console.log('videoPreviewLease: Safari media detachment, idempotent project/unmount cleanup and revocation failure isolation fixtures passed');
