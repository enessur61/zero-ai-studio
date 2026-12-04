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


{
  const firstRevokes: string[] = [];
  const secondRevokes: string[] = [];
  const first = new ObjectUrlLease((url) => firstRevokes.push(url));
  const second = new ObjectUrlLease((url) => secondRevokes.push(url));
  first.adopt('blob:shared-between-components');
  second.adopt('blob:shared-between-components');
  assert.equal(first.release('blob:shared-between-components'), true);
  assert.deepEqual(firstRevokes, [], 'one lease cannot revoke a Blob URL still owned by another instance');
  assert.deepEqual(secondRevokes, [], 'the second instance remains independently responsible for its lease');
  assert.equal(second.has('blob:shared-between-components'), true);
  assert.equal(second.release('blob:shared-between-components'), true);
  assert.deepEqual(firstRevokes, ['blob:shared-between-components'], 'the original URL revoker runs once after the final owner releases');
  assert.deepEqual(secondRevokes, [], 'a later adopter cannot replace the original URL revoker');
}

{
  const revoked: string[] = [];
  const source = new ObjectUrlLease((url) => revoked.push(url));
  const destination = new ObjectUrlLease((url) => revoked.push('wrong:' + url));
  source.adopt('blob:transferred-between-instances');
  assert.equal(source.transfer('blob:transferred-between-instances', destination), true);
  assert.equal(source.has('blob:transferred-between-instances'), false);
  assert.equal(destination.has('blob:transferred-between-instances'), true, 'transfer atomically adopts into the receiving lease');
  assert.deepEqual(revoked, [], 'transfer must not create a zero-owner revoke window');
  assert.equal(destination.release('blob:transferred-between-instances'), true);
  assert.deepEqual(revoked, ['blob:transferred-between-instances'], 'the original owner revoker remains authoritative after transfer');
}

{
  const revoked: string[] = [];
  const first = new ObjectUrlLease((url) => revoked.push(url));
  const second = new ObjectUrlLease((url) => revoked.push(url));
  first.adopt('blob:first-independent-url');
  second.adopt('blob:second-independent-url');
  first.releaseAll();
  assert.deepEqual(revoked, ['blob:first-independent-url'], 'releasing one distinct URL does not affect another lease');
  assert.equal(second.has('blob:second-independent-url'), true);
  second.releaseAll();
  assert.deepEqual(revoked, ['blob:first-independent-url', 'blob:second-independent-url']);
}


{
  const revoked: string[] = [];
  const first = new ObjectUrlLease((url) => revoked.push(url));
  const second = new ObjectUrlLease((url) => revoked.push('second:' + url));
  first.adopt('blob:duplicate-adopt');
  first.adopt('blob:duplicate-adopt');
  second.adopt('blob:duplicate-adopt');
  assert.equal(first.release('blob:duplicate-adopt'), true);
  assert.deepEqual(revoked, [], 'duplicate adopt in one lease is idempotent and does not inflate the owner count');
  assert.equal(second.release('blob:duplicate-adopt'), true);
  assert.deepEqual(revoked, ['blob:duplicate-adopt']);
}

{
  const revoked: string[] = [];
  const source = new ObjectUrlLease((url) => revoked.push(url));
  const failingDestination = new class extends ObjectUrlLease {
    override adopt(_url: string): string { throw new Error('destination refused ownership'); }
  }();
  source.adopt('blob:failed-destination-handoff');
  assert.throws(() => source.transfer('blob:failed-destination-handoff', failingDestination), /refused ownership/);
  assert.equal(source.has('blob:failed-destination-handoff'), true, 'failed destination adoption leaves source ownership intact');
  assert.deepEqual(revoked, [], 'failed transfer cannot revoke the source URL');
  source.releaseAll();
  assert.deepEqual(revoked, ['blob:failed-destination-handoff']);
}

{
  const revoked: string[] = [];
  const source = new ObjectUrlLease((url) => revoked.push(url));
  const destination = new ObjectUrlLease((url) => revoked.push('wrong:' + url));
  source.adopt('blob:release-all-after-transfer');
  assert.equal(source.transfer('blob:release-all-after-transfer', destination), true);
  assert.deepEqual(source.releaseAll(), [], 'source unmount after transfer has no stale URL to revoke');
  assert.equal(destination.has('blob:release-all-after-transfer'), true, 'destination retains ownership after source releaseAll');
  destination.releaseAll();
  assert.deepEqual(revoked, ['blob:release-all-after-transfer']);
}

console.log('Object URL lease tests passed: replacement, one-time cleanup, transfer and data URL safety.');

async function testRealBlobHandoffs() {
  {
    const url=URL.createObjectURL(new Blob(['audio']));
    const source=new ObjectUrlLease(), target=new ObjectUrlLease();
    source.adopt(url); target.adopt(url); source.transfer(url); source.releaseAll();
    assert.equal(await (await fetch(url)).text(),'audio');
    target.releaseAll(); await assert.rejects(fetch(url));
  }
  {
    const a=URL.createObjectURL(new Blob(['a'])), b=URL.createObjectURL(new Blob(['b']));
    const owner=new ObjectUrlLease(), borrower=new ObjectUrlLease();
    owner.adopt(a); borrower.adopt(a); owner.replace(a,b);
    assert.equal(await (await fetch(a)).text(),'a'); borrower.releaseAll(); await assert.rejects(fetch(a));
    assert.equal(await (await fetch(b)).text(),'b'); owner.releaseAll(); await assert.rejects(fetch(b));
  }
}
await testRealBlobHandoffs();
console.log('Real Blob handoff and replacement tests passed.');
