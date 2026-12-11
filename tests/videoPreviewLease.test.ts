import assert from 'node:assert/strict';
import { ObjectUrlLease } from '../lib/objectUrlLease.ts';
import { releaseVideoPreview, retainVideoPreview } from '../lib/videoPreviewLease.ts';

class FakePreviewMedia extends EventTarget {
  src: string | null;
  currentSrc: string;
  calls: string[] = [];
  failLoad = false;
  deferDetach = false;
  failListener = false;
  constructor(url: string) { super(); this.src = url; this.currentSrc = url; }
  pause() { this.calls.push('pause'); }
  getAttribute(name: string) { assert.equal(name, 'src'); return this.src; }
  setAttribute(name: string, value: string) { assert.equal(name, 'src'); this.src = value; }
  removeAttribute(name: string) { assert.equal(name, 'src'); this.calls.push('remove:src'); this.src = null; }
  load() {
    this.calls.push('load');
    if (this.failLoad) throw new Error('load failed');
    if (!this.deferDetach) this.currentSrc = this.src ?? '';
  }
  override addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
    if (this.failListener) throw new Error('listener failed');
    super.addEventListener(...args);
  }
  finishDetach() { this.currentSrc = ''; this.dispatchEvent(new Event('emptied')); }
}
const tick = () => Promise.resolve();
function fixture(url: string) {
  const revoked: string[] = [];
  const lease = new ObjectUrlLease(url => revoked.push(url));
  const video = new FakePreviewMedia(url);
  lease.adopt(url);
  return { url, lease, video, revoked };
}
{
  const { url, lease, video, revoked } = fixture('blob:film-preview');
  assert.equal(releaseVideoPreview(video, lease, url), true);
  assert.deepEqual(video.calls, []);
  assert.deepEqual(revoked, []);
  assert.equal(releaseVideoPreview(video, lease, url), false);
  await tick();
  assert.deepEqual(video.calls, ['pause', 'remove:src', 'load']);
  assert.deepEqual(revoked, [url]);
  assert.equal(releaseVideoPreview(video, lease, url), false);
  video.dispatchEvent(new Event('emptied'));
  assert.deepEqual(revoked, [url]);
}
{
  const { url, lease, video, revoked } = fixture('blob:load-failure');
  video.failLoad = true;
  assert.equal(releaseVideoPreview(video, lease, url), true);
  await tick();
  assert.equal(lease.has(url), true);
  assert.deepEqual(revoked, []);
  video.finishDetach();
  assert.deepEqual(revoked, [url]);
}
{
  const { url, lease, video, revoked } = fixture('blob:listener-failure');
  video.failListener = true;
  assert.equal(releaseVideoPreview(video, lease, url), true);
  await tick();
  assert.deepEqual(video.calls, []);
  assert.equal(lease.has(url), true);
  video.failListener = false;
  assert.equal(releaseVideoPreview(video, lease, url), true);
  await tick();
  assert.deepEqual(revoked, [url]);
}
{
  const { url, lease, video, revoked } = fixture('blob:strict-mode');
  releaseVideoPreview(video, lease, url);
  assert.equal(retainVideoPreview(video, lease, url), true);
  await tick();
  assert.deepEqual(video.calls, []);
  assert.deepEqual(revoked, []);
  assert.equal(lease.has(url), true);
  releaseVideoPreview(video, lease, url);
  await tick();
  assert.deepEqual(revoked, [url]);
}
{
  const { url, lease, video, revoked } = fixture('blob:old-preview');
  video.deferDetach = true;
  releaseVideoPreview(video, lease, url);
  await tick();
  for (const type of ['loadedmetadata', 'canplay', 'seeked', 'emptied']) video.dispatchEvent(new Event(type));
  assert.deepEqual(revoked, []);
  video.finishDetach();
  assert.deepEqual(revoked, [url]);
}
{
  const { url, lease, video, revoked } = fixture('blob:old-same-element');
  releaseVideoPreview(video, lease, url);
  const replacement = 'blob:new-same-element';
  assert.equal(retainVideoPreview(video, lease, replacement), true);
  await tick();
  assert.equal(video.src, replacement, 'queued cleanup must not detach a newer source');
  assert.equal(video.currentSrc, replacement);
  assert.deepEqual(revoked, [url]);
  assert.equal(lease.has(replacement), true);
  releaseVideoPreview(video, lease, replacement);
  await tick();
  assert.deepEqual(revoked, [url, replacement]);
}
{
  const { url, lease, video, revoked } = fixture('blob:reacquire-during-listener');
  const originalAdd = video.addEventListener.bind(video);
  video.addEventListener = (...args) => {
    retainVideoPreview(video, lease, url);
    originalAdd(...args);
  };
  releaseVideoPreview(video, lease, url);
  await tick();
  assert.equal(video.src, url);
  assert.deepEqual(video.calls, []);
  assert.deepEqual(revoked, []);
  video.addEventListener = originalAdd;
  releaseVideoPreview(video, lease, url);
  await tick();
  assert.deepEqual(revoked, [url]);
}
{
  const lease = new ObjectUrlLease(() => assert.fail('non-Blob URL revoked'));
  assert.equal(releaseVideoPreview(null, lease, 'data:video/mp4;base64,AAAA'), false);
}
console.log('videoPreviewLease: 8 lifecycle scenarios passed');
