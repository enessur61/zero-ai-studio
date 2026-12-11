import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCpuMp4Availability } from '../server/cpuMp4Toolchain.ts';

test('executive tool selection shares concurrent capability probes but does not cache stale evidence', async () => {
  let probes = 0;
  const ready = createCpuMp4Availability(() => true, async () => { probes++; return true; });
  assert.deepEqual(await Promise.all(Array.from({ length: 20 }, () => ready())), Array(20).fill(true));
  assert.equal(probes, 1);
  assert.equal(await ready(), true);
  assert.equal(probes, 2);
});

test('disabled toolchain is not probed and revocation during a probe is respected', async () => {
  let enabled = false, calls = 0, finish: (value: boolean) => void = () => assert.fail('probe not started');
  const ready = createCpuMp4Availability(() => enabled, () => { calls++; return new Promise(resolve => { finish = resolve; }); });
  assert.equal(await ready(), false);
  assert.equal(calls, 0);
  enabled = true;
  const first = ready();
  await Promise.resolve();
  assert.equal(calls, 1);
  enabled = false;
  assert.equal(await ready(), false);
  finish(true);
  assert.equal(await first, false);
  enabled = true;
  const next = ready();
  await Promise.resolve();
  finish(true);
  assert.equal(await next, true);
  assert.equal(calls, 2);
});

test('failed executable probes are shared, fail closed and allow a fresh later check', async () => {
  let attempts = 0;
  const ready = createCpuMp4Availability(() => true, async () => { if (++attempts === 1) throw Error('binary missing'); return true; });
  assert.deepEqual(await Promise.all([ready(), ready()]), [false, false]);
  assert.equal(attempts, 1);
  assert.equal(await ready(), true);
  assert.equal(attempts, 2);
});
