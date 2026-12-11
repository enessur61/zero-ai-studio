import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'zero-replay-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'tools/development'), { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  const put = (path, value) => writeFileSync(join(repo, path), value);
  copyFileSync(new URL('../tools/development/replay.mjs', import.meta.url), join(repo, 'tools/development/replay.mjs'));
  git('init', '-q'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  put('tools/development/tasks.json', JSON.stringify({ tasks: [{ id: 'a', files: ['a.txt', 'new.bin'] }, { id: 'b', files: ['b.txt'] }] }));
  put('a.txt', 'old\n'); put('b.txt', 'old\n'); git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD').trim();
  put('a.txt', 'new\n'); put('new.bin', Buffer.from([0, 1, 255])); git('add', '.');
  const patch = git('--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '--full-index', '--binary', base, '--', 'a.txt', 'new.bin');
  const tree = git('write-tree').trim(); git('reset', '--hard', base);
  const packet = { base, owner: 'a', changed: ['a.txt', 'new.bin'], omitted: [], patch };
  function run(value = packet, apply = false, ...extra) {
    const path = join(root, 'packet.json'); writeFileSync(path, JSON.stringify(value));
    return spawnSync(process.execPath, ['tools/development/replay.mjs', path, ...(apply ? ['--apply'] : []), ...extra], { cwd: repo, encoding: 'utf8' });
  }
  return { git, put, run, packet, tree, repo };
}

test('isolated verification leaves checkout unchanged; apply and resume preserve exact tree', t => {
  const f = fixture(t);
  let r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { status: 'verified', base: f.packet.base, tree: f.tree, changed: f.packet.changed, testsVerified: false });
  assert.equal(f.git('status', '--porcelain'), '');
  r = f.run(f.packet, true); assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).status, 'applied'); assert.equal(f.git('write-tree').trim(), f.tree);
  assert.deepEqual(readFileSync(join(f.repo, 'new.bin')), Buffer.from([0, 1, 255]));
  r = f.run(f.packet, true); assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).status, 'already-applied');
});

test('stale base, partial packet and altered blob index are rejected before checkout writes', t => {
  const f = fixture(t);
  for (const packet of [{ ...f.packet, base: 'bad' }, { ...f.packet, omitted: ['a.txt'] },
    { ...f.packet, patch: f.packet.patch.replace(/(index [a-f0-9]+\.\.)[a-f0-9]+/, '$1' + '1'.repeat(40)) }]) {
    assert.notEqual(f.run(packet, true).status, 0);
    assert.equal(f.git('status', '--porcelain'), '');
  }
});

test('declared path mismatch, unauthorized owner and dirty checkout fail closed', t => {
  const f = fixture(t);
  for (const packet of [{ ...f.packet, changed: ['a.txt'] }, { ...f.packet, owner: 'b' }, { ...f.packet, owners: ['a', 'a'] }]) {
    assert.notEqual(f.run(packet, true).status, 0);
    assert.equal(f.git('status', '--porcelain'), '');
  }
  f.put('b.txt', 'user edits\n');
  assert.notEqual(f.run(f.packet, true).status, 0);
  assert.equal(readFileSync(join(f.repo, 'b.txt'), 'utf8'), 'user edits\n');
  assert.equal(f.git('diff', '--cached'), '');
});


test('reviewed patches cannot turn owned paths into symbolic links', t => {
  const f = fixture(t);
  for (const path of ['a.txt', 'new.bin']) {
    rmSync(join(f.repo, path), { force: true });
    symlinkSync('../outside.txt', join(f.repo, path));
    f.git('add', '--', path);
    const patch = f.git('--literal-pathspecs', 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '--full-index', '--binary', 'HEAD', '--', path);
    f.git('reset', '--hard', 'HEAD');
    const packet = { ...f.packet, changed: [path], patch };
    for (const apply of [false, true]) {
      const result = f.run(packet, apply);
      assert.notEqual(result.status, 0, 'symbolic link packet must be rejected');
      assert.match(result.stderr, /Symbolic links are not allowed in replay/);
      assert.equal(f.git('status', '--porcelain'), '');
      assert.equal(readFileSync(join(f.repo, 'a.txt'), 'utf8'), 'old\n');
    }
  }
});


test('reviewed tree is checked before any real index or worktree mutation', t => {
  const f = fixture(t);
  for (const tree of ['0'.repeat(40), 'bad', f.packet.base]) {
    const r = f.run(f.packet, true, '--expect-tree', tree);
    assert.notEqual(r.status, 0);
    assert.equal(f.git('status', '--porcelain'), '');
  }
  const result = f.run(f.packet, true, '--expect-tree', f.tree);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'applied');
  assert.equal(f.git('write-tree').trim(), f.tree);
  assert.deepEqual(readFileSync(join(f.repo, 'new.bin')), Buffer.from([0, 1, 255]));
  assert.equal(JSON.parse(f.run(f.packet, true, '--expect-tree', f.tree).stdout).status, 'already-applied');
  const before = f.git('diff', '--cached', '--binary');
  assert.notEqual(f.run(f.packet, true, '--expect-tree', '0'.repeat(40)).status, 0);
  assert.equal(f.git('diff', '--cached', '--binary'), before);
});
