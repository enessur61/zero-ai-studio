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
  assert.equal(releaseVideoPreview(video, lease, 'blob:broken-preview'), false);
  assert.deepEqual(revoked, [], 'failed src detachment must retain the Blob URL while Safari may still reference it');
  assert.equal(lease.has('blob:broken-preview'), true, 'failed decoder detachment retains ownership for a later safe retry');
  assert.equal(releaseVideoPreview({
    pause() {},
    removeAttribute(name: string) { assert.equal(name, 'src'); },
    load() {},
  }, lease, 'blob:broken-preview'), true, 'a later successful detach releases the retained lease');
  assert.deepEqual(revoked, ['blob:broken-preview']);
}
{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('blob:load-failure');
  assert.equal(releaseVideoPreview({
    pause() {},
    removeAttribute(name: string) { assert.equal(name, 'src'); },
    load() { throw new Error('WebKit load teardown failed'); },
  }, lease, 'blob:load-failure'), false);
  assert.equal(lease.has('blob:load-failure'), true,
    'load() failure keeps URL ownership because decoder teardown was not confirmed');
  assert.deepEqual(revoked, []);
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
