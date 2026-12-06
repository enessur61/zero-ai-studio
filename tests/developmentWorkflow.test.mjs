import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

test('bulk recipes preserve exact blob bytes and executable mode, including duplicate source blobs', t => {
  const f = fixture(t);
  const paths = Array.from({ length: 32 }, (_, i) => `source-${i}.mjs`);
  const text = '\ufeff// Grüße\r\nexport const value = 1;\r\n';
  for (const path of paths) f.put(path, text);
  const tasks = JSON.parse(readFileSync(join(f.root, 'tools/development/tasks.json'), 'utf8'));
  tasks.tasks[0].files.push(...paths);
  f.put('tools/development/tasks.json', JSON.stringify(tasks));
  chmodSync(join(f.root, paths[0]), 0o755);
  f.git('add', '.'); f.git('commit', '-qm', 'batch');
  const base = f.git('rev-parse', 'HEAD');
  const source = f.git('rev-parse', base + ':' + paths[0]);
  const edits = paths.toReversed().map((path, i) => ({ path, blob: source, replacements: [{ find: 'value = 1', replace: `value = ${i + 2}` }] }));
  const recipe = { base, owners: ['a'], edits };
  const packet = f.ok('generate', recipe);
  assert.deepEqual(packet.changed, paths.toSorted());
  assert.equal(f.git('status', '--porcelain'), '');
  const packetPath = join(f.dir, 'bulk.json'); writeFileSync(packetPath, JSON.stringify(packet));
  const applied = spawnSync(process.execPath, ['tools/development/replay.mjs', packetPath, '--apply'], { cwd: f.root, encoding: 'utf8' });
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(JSON.parse(applied.stdout).status, 'applied');
  for (const [i, edit] of edits.entries()) {
    assert.deepEqual(readFileSync(join(f.root, edit.path)), Buffer.from(text.replace('value = 1', `value = ${i + 2}`)));
  }
  assert.match(f.git('ls-files', '-s', paths[0]), /^100755 /);
});

test('a stale, binary, oversized or nonchanging file rejects the entire bulk recipe', t => {
  const f = fixture(t);
  f.put('b.mjs', Buffer.from([0xff, 0x00, 0x01]));
  f.git('add', '.'); f.git('commit', '-qm', 'binary');
  const recipe = () => ({ base: f.git('rev-parse', 'HEAD'), owners: ['a', 'b'], edits: [
    { path: 'a.mjs', blob: f.git('rev-parse', 'HEAD:a.mjs'), replacements: [{ find: 'a = 1', replace: 'a = 42' }] },
    { path: 'b.mjs', blob: f.git('rev-parse', 'HEAD:b.mjs'), replacements: [{ find: 'b = 2', replace: 'b = 3' }] },
  ] });
  const reject = (input, message) => {
    const result = f.run('generate', input);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, '');
    assert.equal(f.git('status', '--porcelain'), '');
  };
  reject(recipe(), /encoded data|Binary edits/);
  const stale = recipe(); stale.edits[1].blob = '0'.repeat(40);
  reject(stale, /Stale or oversized/);
  f.put('b.mjs', 'b = 2\n' + 'x'.repeat(256 * 1024));
  f.git('add', '.'); f.git('commit', '-qm', 'oversized');
  reject(recipe(), /Stale or oversized/);
  f.put('b.mjs', 'b = 2\n'); f.git('add', '.'); f.git('commit', '-qm', 'regular');
  const unchanged = recipe(); unchanged.edits[1].replacements[0].replace = 'b = 2';
  reject(unchanged, /Recipe did not change file/);
});

function batchFixture(t, count = 32) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-dispatch-batch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'tools/development'), { recursive: true });
  mkdirSync(join(dir, 'tests'));
  const put = (path, text) => writeFileSync(join(dir, path), text);
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  copyFileSync(new URL('../tools/development/workflow.mjs', import.meta.url), join(dir, 'tools/development/workflow.mjs'));
  put('tests/shared.test.mjs', '// shared\n');
  const tasks = Array.from({ length: count }, (_, i) => {
    const id = 'task-' + String(i).padStart(2, '0');
    const path = id + '.mjs';
    put(path, '// ' + 'x'.repeat(i * 3 + 10) + '\n');
    return { id, files: [path], tests: ['tests/shared.test.mjs'], priority: i };
  });
  const save = () => { put('tools/development/tasks.json', JSON.stringify({ tasks })); git('add', '.'); git('commit', '-qm', 'fixture'); };
  git('init', '-q'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test'); save();
  const run = (options = {}, script = 'workflow.mjs', env = process.env) => {
    const path = join(dir, '.git/request.json');
    writeFileSync(path, JSON.stringify({ version: 1, base: git('rev-parse', 'HEAD'), requested: tasks.map(t => t.id), slots: count, contextBytes: 1000000, ...options }));
    return spawnSync(process.execPath, ['tools/development/' + script, 'dispatch', path], { cwd: dir, encoding: 'utf8', env });
  };
  const ok = (...args) => { const result = run(...args); assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); };
  return { dir, tasks, save, run, ok, git };
}

test('dispatch batches independent assignments, preserves shared context charges and replenishes budget-rejected slots', t => {
  const f = batchFixture(t, 6);
  const all = f.ok();
  assert.deepEqual(all.assignments.map(a => a.id), f.tasks.map(task => task.id));
  assert.equal(all.contextBytes, all.assignments.reduce((sum, a) => sum + a.bytes, 0));
  for (const assignment of all.assignments) for (const file of assignment.files) {
    assert.equal(file.blob, f.git('rev-parse', 'HEAD:' + file.path));
    assert.equal(file.bytes, Number(f.git('cat-file', '-s', file.blob)));
  }
  // Oversized initial task is skipped; the remaining free slots are replenished.
  writeFileSync(join(f.dir, f.tasks[0].files[0]), 'x'.repeat(10000)); f.save();
  const tight = f.ok({ slots: 2, contextBytes: 200 });
  assert.deepEqual(tight.assignments.map(a => a.id), ['task-01', 'task-02']);
  assert.deepEqual(tight.deferred.map(a => a.reason), ['context-budget', 'capacity', 'capacity', 'capacity']);
  assert.deepEqual(f.ok({ slots: 0 }).assignments, []);
  assert.equal(f.git('status', '--porcelain'), '');
});
test('capacity-deferred invalid paths are ignored, visited invalid paths fail closed', t => {
  const f = batchFixture(t, 4);
  f.tasks[2].files.push('missing.mjs'); f.save();
  assert.deepEqual(f.ok({ slots: 2 }).assignments.map(a => a.id), ['task-00', 'task-01']);
  assert.match(f.run({ slots: 3 }).stderr, /Expected tracked regular file/);
  symlinkSync('task-00.mjs', join(f.dir, 'missing.mjs')); f.save();
  assert.deepEqual(f.ok({ slots: 2 }).assignments.map(a => a.id), ['task-00', 'task-01']);
  assert.match(f.run({ slots: 3 }).stderr, /Expected tracked regular file/);
  assert.equal(f.git('status', '--porcelain'), '');
});
test('metadata dispatch uses one Git tree query for a full independent wave', t => {
  const f = batchFixture(t);
  const trace = join(f.dir, '.git/trace.json');
  const result = f.ok({}, 'workflow.mjs', { ...process.env, GIT_TRACE2_EVENT: trace });
  assert.equal(result.assignments.length, 32);
  const events = readFileSync(trace, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const listings = events.filter(event => event.event === 'start' && event.argv?.includes('ls-tree'));
  assert.equal(listings.length, 1);
});
