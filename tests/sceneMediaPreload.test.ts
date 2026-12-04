import assert from 'node:assert/strict';
import { createSceneMediaPreload, remainingFrameDelayMs } from '../lib/sceneMediaPreload.ts';

const parent = new AbortController();
const released: string[] = [];
const release = (value: string) => released.push(value);
const loaded = createSceneMediaPreload(async () => 'ready-image', parent.signal, release);
await loaded.ready;
assert.equal(loaded.take(), 'ready-image');
loaded.dispose();
assert.deepEqual(released, [], 'transferred media belongs to the renderer');

let resolveLate!: (value: string) => void;
let localSignal: AbortSignal | undefined;
const late = createSceneMediaPreload(signal => {
  localSignal = signal;
  return new Promise<string>(resolve => { resolveLate = resolve; });
}, parent.signal, release);
await Promise.resolve();
assert.equal(late.take(), null, 'scene boundary never waits for a pending asset');
assert.equal(localSignal?.aborted, true);
await late.ready;
resolveLate('late-image');
await new Promise<void>(resolve => setImmediate(resolve));
assert.deepEqual(released, ['late-image']);
assert.equal(late.take(), null);
late.dispose();
assert.deepEqual(released, ['late-image']);

const failed = createSceneMediaPreload(async () => { throw new Error('broken image'); }, parent.signal, release);
await failed.ready;
assert.equal(failed.take(), null);
const abandoned = createSceneMediaPreload(async () => 'unused-image', parent.signal, release);
await abandoned.ready;
parent.abort();
assert.equal(abandoned.take(), null);
assert.deepEqual(released, ['late-image', 'unused-image']);
const preAborted = createSceneMediaPreload(async () => assert.fail('must not start'), parent.signal, release);
await preAborted.ready;
assert.equal(preAborted.take(), null);

const cancelledBeforeStart = new AbortController();
const cancelled = createSceneMediaPreload(async () => assert.fail('must not start'), cancelledBeforeStart.signal, release);
cancelled.dispose();
await cancelled.ready;
assert.equal(cancelled.take(), null);

assert.equal(remainingFrameDelayMs(1000, 24, 24, 1990), 10);
assert.equal(remainingFrameDelayMs(1000, 24, 24, 2010), 0);
assert.equal(remainingFrameDelayMs(1000, 1920, 24, 80990), 10);
assert.equal(remainingFrameDelayMs(1000, 28800, 24, 1201000), 0);
// Repeated timer overshoot is absorbed into the next absolute deadline.
let now = 1000;
for (let frame = 1; frame <= 1920; frame++) {
  now += 4;
  now += remainingFrameDelayMs(1000, frame, 24, now) + 2;
}
assert.ok(Math.abs(now - 81002) < 1e-8, '80-second timeline does not accumulate timer overshoot');
console.log('sceneMediaPreload: ready, pending, late release, failure, cancellation and 80s frame clock passed');
