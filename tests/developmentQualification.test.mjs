import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { qualifyComponents } from '../tools/development/qualification.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'zero-qualify-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const put = (path, text) => writeFileSync(join(root, path), text);
  git('init', '-q'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  mkdirSync(join(root, 'vendor'));
  put('vendor/tool.js', 'throw Error("must never execute");\n'); put('vendor/LICENSE', 'fixture license\n');
  put('package.json', JSON.stringify({ dependencies: { react: '^19.0.0' }, devDependencies: { typescript: '^5.0.0' } }));
  put('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: { react: '^19.0.0' }, devDependencies: { typescript: '^5.0.0' } }, 'node_modules/react': { version: '19.0.0' }, 'node_modules/typescript': { version: '5.0.0' } } }));
  git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD'), blob = git('rev-parse', 'HEAD:vendor/tool.js');
  const candidate = { id: 'tool', path: 'vendor/tool.js', blob, source: { repository: 'example/tool', commit: 'a'.repeat(40), path: 'tool.js', blob }, license: { path: 'vendor/LICENSE', blob: git('rev-parse', 'HEAD:vendor/LICENSE'), spdx: 'MIT' }, target: 'browser', dependencies: [{ name: 'react', version: '19.0.0' }] };
  const run = (candidates = [candidate], options = {}) => qualifyComponents(root, { version: 1, base, candidates, ...options });
  return { root, git, put, candidate, base, run };
}

test('bulk qualification deduplicates metadata and persists an exact HEAD-bound report, never executes source', t => {
  const f = fixture(t), candidates = Array.from({ length: 100 }, (_, i) => ({ ...f.candidate, id: 'tool-' + i }));
  const report = f.run(candidates, { checkpoint: true });
  assert.equal(report.results.length, 100); assert.ok(report.results.every(r => r.status === 'review-ready'));
  assert.equal(report.permitsExecution, false); assert.equal(report.permitsTestReuse, false);
  assert.deepEqual(JSON.parse(readFileSync(join(f.root, '.git/zero-development/qualification.json'), 'utf8')), report);
  assert.equal(f.git('status', '--porcelain'), '');
  f.put('vendor/tool.js', 'uncommitted source'); assert.deepEqual(f.run(candidates), report);
});

test('blocks missing pins, incompatible licenses and absent or wrong locked dependencies', t => {
  const f = fixture(t), c = f.candidate;
  const candidates = [
    { ...c, id: 'bad-source', blob: 'b'.repeat(40), source: { ...c.source, blob: 'b'.repeat(40) } },
    { ...c, id: 'bad-license', license: { ...c.license, spdx: 'AGPL-3.0', blob: 'b'.repeat(40) } },
    { ...c, id: 'wrong-version', dependencies: [{ name: 'react', version: '18.0.0' }] },
    { ...c, id: 'dev-only', dependencies: [{ name: 'typescript', version: '5.0.0' }] },
    { ...c, id: 'dev-ok', target: 'development', dependencies: [{ name: 'typescript', version: '5.0.0' }] },
  ];
  assert.deepEqual(f.run(candidates).results.map(r => r.reasons), [['source-pin'], ['license-pin', 'license-review'], ['dependency:react'], ['dependency:typescript'], []]);
});

test('rejects malformed or stale requests before creating a checkpoint', t => {
  const f = fixture(t), c = f.candidate;
  for (const candidates of [[c, c], [{ ...c, path: '../escape' }], [{ ...c, source: { ...c.source, blob: 'b'.repeat(40) } }], [{ ...c, dependencies: [{ name: '../react', version: '19.0.0' }] }]]) assert.throws(() => f.run(candidates), /Invalid qualification candidate/);
  assert.throws(() => f.run([c], { base: 'b'.repeat(40) }), /Invalid qualification request/);
  rmSync(join(f.root, c.path)); symlinkSync('LICENSE', join(f.root, c.path)); f.git('add', '.'); f.git('commit', '-qm', 'link');
  assert.equal(f.run([c], { base: f.git('rev-parse', 'HEAD') }).results[0].status, 'blocked');
});
