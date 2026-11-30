import assert from 'node:assert/strict';
import { ObjectUrlLease } from '../lib/objectUrlLease.ts';

{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('blob:track-1');
  lease.adopt('blob:sfx-1');
  assert.equal(lease.release('blob:track-1'), true);
  assert.equal(lease.release('blob:track-1'), false, 'a URL is revoked at most once');
  assert.deepEqual(revoked, ['blob:track-1']);
  assert.deepEqual(lease.releaseAll(), ['blob:sfx-1']);
  assert.deepEqual(revoked, ['blob:track-1', 'blob:sfx-1']);
}

{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('blob:track-old');
  assert.equal(lease.replace('blob:track-old', 'blob:track-new'), 'blob:track-new');
  assert.equal(lease.has('blob:track-old'), false, 'replacing a track releases the previous blob URL');
  assert.equal(lease.has('blob:track-new'), true, 'the replacement track remains owned until cleanup');
  assert.deepEqual(revoked, ['blob:track-old']);
  assert.deepEqual(lease.releaseAll(), ['blob:track-new']);
  assert.deepEqual(revoked, ['blob:track-old', 'blob:track-new']);
}

{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('blob:music-to-video');
  assert.equal(lease.transfer('blob:music-to-video'), true);
  assert.equal(lease.has('blob:music-to-video'), false);
  assert.deepEqual(lease.releaseAll(), []);
  assert.deepEqual(revoked, [], 'transferred audio stays valid for Video Studio ownership');
}

{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('data:audio/wav;base64,AAAA');
  assert.deepEqual(lease.releaseAll(), [], 'data URLs are not object URLs and must not be revoked');
  assert.deepEqual(revoked, []);
}

{
  const revoked: string[] = [];
  const lease = new ObjectUrlLease((url) => revoked.push(url));
  lease.adopt('blob:same');
  assert.equal(lease.replace('blob:same', 'blob:same'), 'blob:same');
  assert.equal(lease.has('blob:same'), true, 'same-URL replacement must preserve the live lease');
  assert.deepEqual(revoked, [], 'same-URL replacement must not revoke the still-used resource');
  assert.equal(lease.release('blob:same'), true);
  assert.deepEqual(revoked, ['blob:same']);
}

{
  const attempted: string[] = [];
  const lease = new ObjectUrlLease((url) => {
    attempted.push(url);
    if (url === 'blob:throws') throw new Error('synthetic revoke failure');
  });
  lease.adopt('blob:throws');
  lease.adopt('blob:still-release');
  assert.deepEqual(lease.releaseAll(), ['blob:throws', 'blob:still-release']);
  assert.deepEqual(attempted, ['blob:throws', 'blob:still-release'], 'one revoke failure must not block cleanup of remaining URLs');
  assert.deepEqual(lease.releaseAll(), [], 'failed revoke remains relinquished and is not retried as an owned URL');
}

console.log('Object URL lease tests passed: replacement, one-time cleanup, transfer and data URL safety.');
