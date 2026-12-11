import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../tools/development/sourceTransfer.mjs', import.meta.url));
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-stage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = join(dir, 'blobs'); mkdirSync(store);
  const manifest = join(dir, 'manifest.json'), packet = join(dir, 'packet.json');
  const base = 'a'.repeat(40);
  const entry = (path, data, mode = '100644') => ({ path, mode, size: data.length, sha: createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex') });
  const setManifest = (files, pinned = base) => writeFileSync(manifest, JSON.stringify({ version: 1, base: pinned, files }));
  const setPacket = (blobs, pinned = base) => writeFileSync(packet, JSON.stringify({ version: 1, base: pinned, blobs }));
  const run = (mode, ...args) => spawnSync(process.execPath, [source, mode, manifest, ...args, '--blob-cache', store], { encoding: 'utf8' });
  const ok = (...args) => { const result = run(...args); assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); };
  return { dir, store, packet, base, entry, setManifest, setPacket, run, ok };
}

test('partial batch survives restart and new HEAD; final snapshot is independently editable', t => {
  const f = fixture(t), a = Buffer.from('cached'), b = Buffer.from([0, 255, 13, 10]);
  const first = f.entry('first.mjs', a), second = f.entry('second.mjs', b);
  f.setManifest([first, second, { ...first, path: 'copy.mjs' }]);
  f.setPacket({ [first.sha]: a.toString('base64') });
  assert.equal(f.ok('stage', f.packet).cachedBlobs, 1);
  assert.equal(f.ok('stage', f.packet).cachedBlobs, 0);
  const remaining = f.ok('plan');
  assert.equal(remaining.reusedFiles, 2); assert.deepEqual(remaining.missing, [second]);
  const next = 'b'.repeat(40);
  f.setManifest([{ ...first, path: 'renamed.mjs', mode: '100755' }, second], next);
  assert.notEqual(f.run('stage', f.packet).status, 0);
  f.setPacket({ [second.sha]: b.toString('base64') }, next);
  assert.equal(f.ok('stage', f.packet).cachedBlobs, 1);
  f.setPacket({}, next);
  const output = join(f.dir, 'snapshot');
  const done = f.ok('hydrate', f.packet, output);
  assert.equal(done.reusedFiles, 2); assert.equal(done.packetBlobs, 0); assert.equal(done.fullCheckout, false); assert.equal(done.testsVerified, false);
  assert.deepEqual(readFileSync(join(output, 'second.mjs')), b);
  writeFileSync(join(output, 'renamed.mjs'), 'changed');
  assert.deepEqual(readFileSync(join(f.store, first.sha)), a);
  assert.equal(f.ok('plan').missingBytes, 0);
});

test('all packet entries validated before any cache write; corrupt and linked entries never replaced', t => {
  const f = fixture(t), a = Buffer.from('a'), b = Buffer.from('b');
  const first = f.entry('a', a), second = f.entry('b', b);
  f.setManifest([first, second]);
  for (const bad of [{ [first.sha]: a.toString('base64'), [second.sha]: a.toString('base64') }, { [first.sha]: a.toString('base64'), ['c'.repeat(40)]: b.toString('base64') }]) {
    f.setPacket(bad); assert.notEqual(f.run('stage', f.packet).status, 0); assert.deepEqual(readdirSync(f.store), []);
  }
  f.setPacket({ [first.sha]: a.toString('base64'), [second.sha]: b.toString('base64') });
  writeFileSync(join(f.store, first.sha), 'x');
  const outside = join(f.dir, 'outside'); writeFileSync(outside, b); symlinkSync(outside, join(f.store, second.sha));
  const result = f.ok('stage', f.packet);
  assert.equal(result.cacheConflicts, 2); assert.equal(result.cachedBlobs, 0);
  assert.equal(readFileSync(join(f.store, first.sha), 'utf8'), 'x'); assert.deepEqual(readFileSync(outside), b);
  assert.equal(f.ok('plan').missing.length, 2);
});

test('batch planning deduplicates blobs and caps raw size and item count, isolating large blobs', t => {
  const f = fixture(t);
  const small = Array.from({ length: 34 }, (_, i) => f.entry(`file-${i}`, Buffer.from(String(i))));
  const large = f.entry('large', Buffer.alloc(140 * 1024, 7));
  const medium = [f.entry('medium-1', Buffer.alloc(90 * 1024, 1)), f.entry('medium-2', Buffer.alloc(90 * 1024, 2))];
  f.setManifest([...small, { ...small[0], path: 'duplicate' }, large, ...medium]);
  const plan = f.ok('batches');
  assert.equal(plan.missingBlobs, 37);
  assert.deepEqual(plan.batches.flatMap(b => b.files), [...small, large, ...medium]);
  assert.ok(plan.batches.every(b => b.files.length <= 16 && (b.bytes <= 128 * 1024 || b.files.length === 1)));
  assert.deepEqual(plan.batches.find(b => b.files[0].sha === large.sha), { files: [large], bytes: large.size });
  assert.equal(plan.batches.reduce((n, b) => n + b.bytes, 0), plan.missingBytes);
});

test('incomplete hydration remains rejected and legacy complete hydration seeds reusable cache', t => {
  const f = fixture(t), a = Buffer.from('a'), b = Buffer.from('b');
  const first = f.entry('a', a), second = f.entry('b', b);
  f.setManifest([first, second]); f.setPacket({ [first.sha]: a.toString('base64') });
  const out = join(f.dir, 'output');
  assert.match(f.run('hydrate', f.packet, out).stderr, /Incomplete transfer/);
  assert.deepEqual(readdirSync(f.store), []);
  f.setPacket({ [first.sha]: a.toString('base64'), [second.sha]: b.toString('base64') });
  assert.equal(f.ok('hydrate', f.packet, out).cachedBlobs, 2);
  assert.equal(f.ok('batches').missingBlobs, 0);
  assert.deepEqual(f.ok('batches').batches, []);
  assert.notEqual(f.run('hydrate', f.packet, out).status, 0);
});
