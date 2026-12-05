import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-workflow-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'repo');
  mkdirSync(join(root, 'tools/development'), { recursive: true });
  mkdirSync(join(root, 'tests'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const put = (path, text) => writeFileSync(join(root, path), text);
  for (const name of ['workflow.mjs', 'replay.mjs']) copyFileSync(new URL('../tools/development/' + name, import.meta.url), join(root, 'tools/development', name));
  put('a.mjs', 'export const a = 1;\n'); put('b.mjs', 'export const b = 2;\n');
  put('tests/a.test.mjs', '// shared\n'); put('tests/b.test.mjs', '// b\n');
  put('tools/development/tasks.json', JSON.stringify({ tasks: [
    { id: 'a', files: ['a.mjs'], tests: ['tests/a.test.mjs'], priority: 10 },
    { id: 'b', files: ['b.mjs'], tests: ['tests/b.test.mjs', 'tests/a.test.mjs'] },
    { id: 'integration', files: [], tests: ['tests/a.test.mjs'], after: ['a', 'b'] },
  ] }));
  git('init', '-q'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  function run(mode, value, cwd = root) {
    const path = join(dir, 'request.json'); writeFileSync(path, JSON.stringify({ version: 1, base, ...value }));
    return spawnSync(process.execPath, ['tools/development/workflow.mjs', mode, path], { cwd, encoding: 'utf8' });
  }
  function ok(mode, value, cwd) { const result = run(mode, value, cwd); assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); }
  return { dir, root, git, put, base, run, ok };
}

test('dispatch fills capacity with independent prioritized tasks and accounts for per-agent context', t => {
  const f = fixture(t);
  const input = { requested: ['integration'], slots: 2, contextBytes: 10000 };
  const first = f.ok('dispatch', input);
  assert.deepEqual(first.assignments.map(x => x.id), ['a', 'b']);
  assert.deepEqual(first.blocked, [{ id: 'integration', waitingFor: ['a', 'b'] }]);
  assert.equal(first.contextBytes, first.assignments.reduce((sum, a) => sum + a.bytes, 0));
  assert.equal(first.actualAgentsStarted, 0);
  assert.equal(first.creditsMeasured, false);
  assert.deepEqual(f.ok('dispatch', input), first);
  const tight = f.ok('dispatch', { ...input, contextBytes: first.assignments[0].bytes });
  assert.deepEqual(tight.assignments.map(x => x.id), ['a']);
  assert.equal(tight.deferred[0].reason, 'context-budget');
  const resumed = f.ok('dispatch', { ...input, completed: ['a'], running: ['b'] });
  assert.deepEqual(resumed.assignments, []);
  assert.deepEqual(resumed.blocked[0].waitingFor, ['b']);
  assert.deepEqual(f.ok('dispatch', { ...input, completed: ['a', 'b'] }).assignments.map(x => x.id), ['integration']);
  assert.notEqual(f.run('dispatch', { ...input, completed: ['integration'] }).status, 0);
  assert.notEqual(f.run('dispatch', { ...input, base: 'stale' }).status, 0);
  assert.equal(f.git('status', '--porcelain'), '');
});

test('deterministic recipe generates exact replayable patch without touching worktree', t => {
  const f = fixture(t);
  const recipe = { owners: ['a'], edits: [{ path: 'a.mjs', blob: f.git('rev-parse', 'HEAD:a.mjs'), replacements: [{ find: 'a = 1', replace: 'a = 42' }] }] };
  const packet = f.ok('generate', recipe);
  assert.deepEqual(f.ok('generate', recipe), packet);
  assert.equal(f.git('status', '--porcelain'), '');
  const path = join(f.dir, 'packet.json'); writeFileSync(path, JSON.stringify(packet));
  // Transfer to an independent clone, using the existing production replay script.
  const clone = join(f.dir, 'clone'); execFileSync('git', ['clone', '-q', f.root, clone]);
  const r = spawnSync(process.execPath, ['tools/development/replay.mjs', path, '--apply'], { cwd: clone, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).status, 'applied');
  assert.equal(readFileSync(join(clone, 'a.mjs'), 'utf8'), 'export const a = 42;\n');
  assert.equal(f.git('status', '--porcelain'), '');
  for (const bad of [
    { ...recipe.edits[0], blob: '0'.repeat(40) },
    { ...recipe.edits[0], path: 'b.mjs' },
    { ...recipe.edits[0], replacements: [{ find: ' ', replace: 'x' }] },
    { ...recipe.edits[0], replacements: [{ find: 'absent', replace: 'x' }] },
    { ...recipe.edits[0], replacements: [{ find: 'a = 1', replace: 'a = 1' }] },
    { ...recipe.edits[0], replacements: [{ find: 'a = 1', replace: 'a'.repeat(50000) }] },
  ]) assert.notEqual(f.run('generate', { ...recipe, edits: [bad] }).status, 0);
  assert.equal(f.git('status', '--porcelain'), '');
});

test('portable memory exports allowlisted current-head observations without source or cache authority', t => {
  const f = fixture(t);
  const state = join(f.root, '.git/zero-development'); mkdirSync(state);
  const event = { head: f.base, base: f.base, phase: 'initial', status: 'failed', failures: [{ label: 'tests/a.test.mjs', category: 'regression', raw: 'SECRET' }, { label: 'secret=TOKEN', category: 'execution' }], elapsedMs: 42, key: 'PRIVATE', output: 'SOURCE' };
  writeFileSync(join(state, 'recovery-history.json'), JSON.stringify([event, { ...event, head: '0'.repeat(40) }]));
  const exported = f.ok('memory', {});
  assert.deepEqual(exported, { version: 1, base: f.base, events: [{ base: f.base, head: f.base, phase: 'initial', status: 'failed', failures: [{ label: 'tests/a.test.mjs', category: 'regression' }], elapsedMs: 42 }], evidence: 'local-reported', permitsTestReuse: false, permitsExecution: false });
  assert.equal(f.git('status', '--porcelain'), '');
  // Transfer the structured request to a second clone and continue scheduling.
  const clone = join(f.dir, 'clone'); execFileSync('git', ['clone', '-q', f.root, clone]);
  assert.deepEqual(f.ok('dispatch', { requested: ['integration'], completed: ['a'], slots: 1, contextBytes: 1000 }, clone).assignments.map(a => a.id), ['b']);
  const memory = { ...exported, events: [{ ...exported.events[0], failures: [{ label: 'tests/b.test.mjs', category: 'regression' }] }] };
  const request = { requested: ['integration'], slots: 1, contextBytes: 1000, memory };
  const prioritized = f.ok('dispatch', request, clone);
  assert.deepEqual(prioritized.assignments.map(a => a.id), ['b']);
  assert.deepEqual(prioritized.completed, []);
  assert.equal(prioritized.actualAgentsStarted, 0);
  assert.notEqual(f.run('dispatch', { ...request, memory: { ...memory, base: 'bad' } }, clone).status, 0);
  const cleared = { ...memory, events: [...memory.events, { ...memory.events[0], status: 'passed' }] };
  assert.deepEqual(f.ok('dispatch', { ...request, memory: cleared }, clone).assignments.map(a => a.id), ['a']);
});

test('batched Git metadata preserves exact order, sizes and modes and refuses missing or linked files', t => {
  const f = fixture(t);
  f.git('update-index', '--chmod=+x', 'a.mjs');
  f.git('commit', '-qm', 'executable fixture');
  const base = f.git('rev-parse', 'HEAD');
  const result = f.ok('dispatch', { base, requested: ['integration'], slots: 2, contextBytes: 10000 });
  assert.deepEqual(result.assignments[0].files.map(file => file.path), ['a.mjs', 'tests/a.test.mjs']);
  for (const assignment of result.assignments) for (const file of assignment.files) {
    assert.equal(file.blob, f.git('rev-parse', base + ':' + file.path));
    assert.equal(file.bytes, Number(f.git('cat-file', '-s', file.blob)));
    assert.equal(file.mode, file.path === 'a.mjs' ? '100755' : '100644');
  }
  const tasks = JSON.parse(readFileSync(join(f.root, 'tools/development/tasks.json'), 'utf8'));
  tasks.tasks[1].files.push('missing.mjs');
  f.put('tools/development/tasks.json', JSON.stringify(tasks));
  f.git('add', '.'); f.git('commit', '-qm', 'missing fixture');
  const request = { base: f.git('rev-parse', 'HEAD'), requested: ['integration'], slots: 1, contextBytes: 10000 };
  assert.deepEqual(f.ok('dispatch', request).assignments.map(a => a.id), ['a']);
  assert.match(f.run('dispatch', { ...request, slots: 2 }).stderr, /Expected tracked regular file/);
  symlinkSync('a.mjs', join(f.root, 'missing.mjs'));
  f.git('add', '.'); f.git('commit', '-qm', 'linked fixture');
  assert.match(f.run('dispatch', { ...request, base: f.git('rev-parse', 'HEAD'), slots: 2 }).stderr, /Expected tracked regular file/);
});
