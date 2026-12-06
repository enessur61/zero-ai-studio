import './developmentSkills.test.mjs';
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

function transferFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-source-transfer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = 'a'.repeat(40);
  const cache = join(dir, 'cache'); mkdirSync(cache);
  const source = new URL('../tools/development/sourceTransfer.mjs', import.meta.url);
  const manifest = join(dir, 'manifest.json'), packet = join(dir, 'packet.json');
  const hash = data => execFileSync('git', ['hash-object', '--stdin'], { input: data, encoding: 'utf8' }).trim();
  const entry = (path, data, mode = '100644') => ({ path, sha: hash(data), size: Buffer.byteLength(data), mode });
  const setManifest = files => writeFileSync(manifest, JSON.stringify({ version: 1, base, files }));
  const setPacket = (blobs, pinned = base) => writeFileSync(packet, JSON.stringify({ version: 1, base: pinned, blobs }));
  const run = (mode, ...args) => spawnSync(process.execPath, [source.pathname, mode, manifest, ...args], { encoding: 'utf8' });
  const ok = (...args) => { const result = run(...args); assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); };
  return { dir, cache, manifest, packet, base, entry, setManifest, setPacket, run, ok };
}

test('pinned source transfer reuses exact local bytes and requests only missing unique blobs', t => {
  const f = transferFixture(t);
  const a = Buffer.from('cached\n'), b = Buffer.from([0, 255, 13, 10]);
  const first = f.entry('a.mjs', a), second = f.entry('b.mjs', b, '100755');
  const duplicate = f.entry('nested/b.mjs', b);
  f.setManifest([first, second, duplicate]);
  writeFileSync(join(f.cache, first.path), a);
  writeFileSync(join(f.cache, second.path), Buffer.from([0, 254, 13, 10]));
  const plan = f.ok('plan', f.cache);
  assert.equal(plan.reusedFiles, 1);
  assert.deepEqual(plan.missing, [second]);
  assert.equal(plan.missingBytes, b.length);
  f.setPacket({ [second.sha]: b.toString('base64') });
  const destination = join(f.dir, 'snapshot');
  const hydrated = f.ok('hydrate', f.packet, destination, f.cache);
  assert.equal(hydrated.hydratedFiles, 3);
  assert.equal(hydrated.fullCheckout, false);
  assert.equal(hydrated.testsVerified, false);
  assert.deepEqual(readFileSync(join(destination, first.path)), a);
  assert.deepEqual(readFileSync(join(destination, second.path)), b);
  assert.deepEqual(readFileSync(join(destination, duplicate.path)), b);
  assert.deepEqual(readFileSync(join(f.cache, second.path)), Buffer.from([0, 254, 13, 10]));
  assert.equal(f.ok('plan', destination).missing.length, 0);
  assert.notEqual(f.run('hydrate', f.packet, destination, f.cache).status, 0);
  assert.deepEqual(readFileSync(join(destination, first.path)), a);
});

test('source transfer rejects mismatched base, corrupted, unexpected or incomplete packet before writing', t => {
  const f = transferFixture(t);
  const data = Buffer.from('source'); const file = f.entry('source.mjs', data);
  f.setManifest([file]);
  const destination = join(f.dir, 'snapshot');
  for (const [blobs, base, error] of [
    [{ [file.sha]: data.toString('base64') }, 'b'.repeat(40), /pinned base/],
    [{ [file.sha]: Buffer.from('tamper').toString('base64') }, f.base, /integrity/],
    [{ [file.sha]: data.toString('base64') + '\n' }, f.base, /integrity/],
    [{ ['c'.repeat(40)]: data.toString('base64') }, f.base, /Unexpected/],
    [{}, f.base, /Incomplete/],
  ]) {
    f.setPacket(blobs, base);
    const result = f.run('hydrate', f.packet, destination);
    assert.notEqual(result.status, 0); assert.match(result.stderr, error);
    assert.throws(() => readFileSync(join(destination, file.path)), { code: 'ENOENT' });
  }
  f.setPacket({ [file.sha]: data.toString('base64') });
  assert.equal(f.ok('hydrate', f.packet, destination).hydratedFiles, 1);
});

test('source transfer rejects unsafe paths, conflicting entries and symlink caches', t => {
  const f = transferFixture(t);
  const data = Buffer.from('source'); const file = f.entry('source.mjs', data);
  for (const files of [[{ ...file, path: '../outside' }], [{ ...file, path: '.git/config' }], [{ ...file, mode: '120000' }], [file, file], [file, { ...file, path: 'source.mjs/sub' }]]) {
    f.setManifest(files); assert.notEqual(f.run('plan', f.cache).status, 0);
  }
  f.setManifest([file]);
  const outside = join(f.dir, 'outside'); writeFileSync(outside, data);
  symlinkSync(outside, join(f.cache, file.path));
  assert.equal(f.ok('plan', f.cache).reusedFiles, 0);
  f.setPacket({ [file.sha]: data.toString('base64') });
  const linked = join(f.dir, 'linked'); symlinkSync(f.cache, linked);
  assert.match(f.run('hydrate', f.packet, join(linked, 'snapshot')).stderr, /Linked destination parent/);
});

test('SHA cache reuses verified bytes across renamed paths and independent pinned snapshots', t => {
  const f = transferFixture(t);
  const data = Buffer.from('same source\n');
  const original = f.entry('old.mjs', data);
  const store = join(f.dir, 'blobs'); mkdirSync(store);
  f.setManifest([original]); f.setPacket({ [original.sha]: data.toString('base64') });
  f.ok('hydrate', f.packet, join(f.dir, 'first'), '--blob-cache', store);
  assert.deepEqual(readFileSync(join(store, original.sha)), data);
  const next = 'b'.repeat(40);
  writeFileSync(f.manifest, JSON.stringify({ version: 1, base: next, files: [{ ...original, path: 'renamed/new.mjs', mode: '100755' }] }));
  assert.equal(f.ok('plan', '--blob-cache', store).missingBytes, 0);
  f.setPacket({}, next);
  const result = f.ok('hydrate', f.packet, join(f.dir, 'second'), '--blob-cache', store);
  assert.equal(result.reusedFiles, 1);
  assert.deepEqual(readFileSync(join(f.dir, 'second/renamed/new.mjs')), data);
});
test('SHA cache does not trust corrupt or linked entries and never overwrites them', t => {
  const f = transferFixture(t);
  const data = Buffer.from('source'); const file = f.entry('source.mjs', data);
  const store = join(f.dir, 'blobs'); mkdirSync(store);
  f.setManifest([file]); f.setPacket({ [file.sha]: data.toString('base64') });
  const entry = join(store, file.sha);
  writeFileSync(entry, 'tamper');
  assert.equal(f.ok('plan', '--blob-cache', store).missingBytes, data.length);
  const result = f.ok('hydrate', f.packet, join(f.dir, 'snapshot'), '--blob-cache', store);
  assert.equal(result.cacheConflicts, 1);
  assert.equal(readFileSync(entry, 'utf8'), 'tamper');
  rmSync(entry); const outside = join(f.dir, 'outside'); writeFileSync(outside, data); symlinkSync(outside, entry);
  assert.equal(f.ok('plan', '--blob-cache', store).missingBytes, data.length);
  assert.equal(f.ok('hydrate', f.packet, join(f.dir, 'second'), '--blob-cache', store).cacheConflicts, 1);
  assert.deepEqual(readFileSync(outside), data);
  const linked = join(f.dir, 'linked-store'); symlinkSync(store, linked);
  assert.match(f.run('plan', '--blob-cache', linked).stderr, /Invalid blob cache/);
});

async function spellingFixture(t) {
  const f = fixture(t);
  copyFileSync(new URL('../tools/development/typeRepair.mjs', import.meta.url), join(f.root, 'tools/development/typeRepair.mjs'));
  f.put('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, files: ['a.ts', 'b.ts'] }));
  f.put('a.ts', 'const sceneDuration = 2;\nexport const output = sceneDuraton + 1;\n');
  f.put('b.ts', 'const settings = { volumeLevel: 1 };\nexport const result = settings.volumeLevl;\n');
  const tasks = JSON.parse(readFileSync(join(f.root, 'tools/development/tasks.json'), 'utf8'));
  tasks.tasks[0].files.push('a.ts'); tasks.tasks[1].files.push('b.ts');
  f.put('tools/development/tasks.json', JSON.stringify(tasks));
  f.git('add', '.'); f.git('commit', '-qm', 'spelling fixture');
  const compiler = process.env.ZERO_DEV_TYPESCRIPT_PATH;
  const run = owners => spawnSync(process.execPath, ['tools/development/typeRepair.mjs', owners], { cwd: f.root, encoding: 'utf8', env: { ...process.env, ZERO_DEV_TYPESCRIPT_PATH: compiler } });
  return { ...f, run, compiler };
}

test('installed compiler generates a bundled reviewed spelling repair and replay clears actual diagnostics', { skip: !process.env.ZERO_DEV_TYPESCRIPT_PATH }, async t => {
  const f = await spellingFixture(t);
  const compiler = f.compiler;
  const compile = () => spawnSync(process.execPath, [join(compiler, '../tsc.js'), '-p', 'tsconfig.json', '--pretty', 'false'], { cwd: f.root, encoding: 'utf8' });
  const red = compile(); assert.notEqual(red.status, 0); assert.match(red.stdout, /TS2552/); assert.match(red.stdout, /TS2551/);
  const result = f.run('a,b'); assert.equal(result.status, 0, result.stderr);
  const repair = JSON.parse(result.stdout);
  assert.deepEqual(repair.failure, { label: 'TypeScript', category: 'typescript' });
  assert.equal(repair.diagnosticsBefore, 2); assert.equal(repair.diagnosticsAfter, 0);
  assert.equal(repair.reviewRequired, true); assert.equal(repair.testsVerified, false);
  assert.deepEqual(repair.packet.changed, ['a.ts', 'b.ts']);
  assert.equal(f.git('status', '--porcelain'), '');
  const packet = join(f.dir, 'repair.json'); writeFileSync(packet, JSON.stringify(repair.packet));
  const replay = spawnSync(process.execPath, ['tools/development/replay.mjs', packet, '--apply'], { cwd: f.root, encoding: 'utf8' });
  assert.equal(replay.status, 0, replay.stderr);
  const green = compile(); assert.equal(green.status, 0, green.stdout + green.stderr);
});

test('compiler repair refuses unowned, dirty and unsupported failures without touching source', { skip: !process.env.ZERO_DEV_TYPESCRIPT_PATH }, async t => {
  const f = await spellingFixture(t);
  assert.match(f.run('a').stderr, /outside selected task ownership/);
  assert.equal(f.git('status', '--porcelain'), '');
  f.put('a.ts', 'export const value: number = "wrong";\n');
  assert.match(f.run('a,b').stderr, /isolated clean checkout/);
  f.git('add', '.'); f.git('commit', '-qm', 'unsupported failure');
  assert.match(f.run('a,b').stderr, /not an allowed spelling correction/);
  assert.equal(f.git('status', '--porcelain'), '');
});


test('compiler repair does not silently select or install a language engine', async t => {
  const f = await spellingFixture(t);
  const env = { ...process.env }; delete env.ZERO_DEV_TYPESCRIPT_PATH;
  const result = spawnSync(process.execPath, ['tools/development/typeRepair.mjs', 'a,b'], { cwd: f.root, encoding: 'utf8', env });
  assert.notEqual(result.status, 0); assert.match(result.stderr, /absolute installed JavaScript compiler/);
  assert.equal(f.git('status', '--porcelain'), '');
});

function cloudFixture(t) {
  const f = fixture(t);
  copyFileSync(new URL('../tools/development/cloudCoding.mjs', import.meta.url), join(f.root, 'tools/development/cloudCoding.mjs'));
  f.git('add', '.'); f.git('commit', '-qm', 'cloud adapter');
  const base = f.git('rev-parse', 'HEAD');
  const request = { version: 1, base, workersPlan: 'free', disclosureApproved: true, neuronBudget: 500, maxParallel: 2, tasks: [
    { owner: 'a', path: 'a.mjs', blob: f.git('rev-parse', 'HEAD:a.mjs'), find: 'a = 1', instruction: 'Set a to 3' },
    { owner: 'b', path: 'b.mjs', blob: f.git('rev-parse', 'HEAD:b.mjs'), find: 'b = 2', instruction: 'Set b to 4' },
  ] };
  const path = join(f.dir, 'cloud-request.json'), responses = join(f.dir, 'cloud-responses.json');
  function run(mode, value = request, result, digestOverride) {
    const raw = JSON.stringify(value); writeFileSync(path, raw);
    const digest = execFileSync('node', ['-e', 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))', raw], { encoding: 'utf8' });
    if (result) writeFileSync(responses, JSON.stringify({ version: 1, base, reviewedDigest: digest, responses: result }));
    return spawnSync(process.execPath, ['tools/development/cloudCoding.mjs', mode, path, digestOverride ?? digest, ...(result ? [responses] : [])], { cwd: f.root, encoding: 'utf8' });
  }
  const ok = (...args) => { const result = run(...args); assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); };
  const reply = (edits = [{ id: 't1', replace: 'a = 3' }, { id: 't2', replace: 'b = 4' }]) => ({ batchId: 'b1', response: { success: true, result: { id: 'fixture-response', model: '@cf/qwen/qwen2.5-coder-32b-instruct', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ edits }) } }], usage: { prompt_tokens: 120, completion_tokens: 40, neurons: 11 } } } });
  return { ...f, request, run, ok, reply };
}

test('cloud coding bundles approved snippets and imports into the existing review/replay path', t => {
  const f = cloudFixture(t);
  const plan = f.ok('prepare');
  assert.equal(plan.batches.length, 1);
  assert.deepEqual(plan.batches[0].taskIds, ['t1', 't2']);
  assert.equal(plan.networkRequestsStarted, 0);
  assert.equal(plan.accountQuotaVerified, false);
  assert.ok(plan.reserved <= plan.budget);
  assert.doesNotMatch(JSON.stringify(plan.batches), /a\.mjs|b\.mjs|export const/);
  const result = f.ok('import', f.request, [f.reply()]);
  assert.equal(result.neuronsReported, 11);
  assert.equal(result.reviewRequired, true);
  assert.equal(result.testsVerified, false);
  assert.deepEqual(result.packet.changed, ['a.mjs', 'b.mjs']);
  assert.equal(f.git('status', '--porcelain'), '');
  const packet = join(f.dir, 'cloud-patch.json'); writeFileSync(packet, JSON.stringify(result.packet));
  const replay = spawnSync(process.execPath, ['tools/development/replay.mjs', packet, '--apply'], { cwd: f.root, encoding: 'utf8' });
  assert.equal(replay.status, 0, replay.stderr);
  assert.equal(readFileSync(join(f.root, 'a.mjs'), 'utf8'), 'export const a = 3;\n');
  assert.equal(readFileSync(join(f.root, 'b.mjs'), 'utf8'), 'export const b = 4;\n');
});

test('cloud coding refuses unapproved disclosure, stale blobs, excess allowance and dependent tasks', t => {
  const f = cloudFixture(t);
  for (const [request, expected] of [
    [{ ...f.request, disclosureApproved: false }, /consent/],
    [{ ...f.request, workersPlan: 'paid' }, /consent/],
    [{ ...f.request, neuronBudget: 1 }, /allowance/],
    [{ ...f.request, tasks: [{ ...f.request.tasks[0], blob: '0'.repeat(40) }] }, /Stale/],
    [{ ...f.request, tasks: [{ ...f.request.tasks[0], owner: 'b' }] }, /ownership/],
  ]) { const result = f.run('prepare', request); assert.notEqual(result.status, 0); assert.match(result.stderr, expected); }
  assert.match(f.run('prepare', f.request, undefined, '0'.repeat(64)).stderr, /digest mismatch/);
  const registry = JSON.parse(readFileSync(join(f.root, 'tools/development/tasks.json'), 'utf8'));
  registry.tasks[1].after = ['a']; f.put('tools/development/tasks.json', JSON.stringify(registry));
  f.git('add', '.'); f.git('commit', '-qm', 'dependent owners');
  assert.match(f.run('prepare', { ...f.request, base: f.git('rev-parse', 'HEAD') }).stderr, /Dependent owners/);
  assert.equal(f.git('status', '--porcelain'), '');
});

test('cloud coding rejects truncated, wrong-model, over-budget and out-of-scope responses', t => {
  const f = cloudFixture(t);
  const variants = [
    r => { r.response.result.choices[0].finish_reason = 'length'; },
    r => { r.response.result.model = 'other'; },
    r => { r.response.result.usage.neurons = 9999; },
    r => { r.response.result.choices[0].message.content = '{"edits":[{"id":"t1","replace":"a = 3"},{"id":"t9","replace":"bad"}]}'; },
    r => { r.response.result.choices[0].message.content = '{"edits":[{"id":"t1","replace":"a = 3","path":"other.mjs"},{"id":"t2","replace":"b = 4"}]}'; },
  ];
  for (const mutate of variants) { const response = f.reply(); mutate(response); assert.notEqual(f.run('import', f.request, [response]).status, 0); }
  assert.notEqual(f.run('import', f.request, []).status, 0);
  assert.equal(f.git('status', '--porcelain'), '');
});

test('cloud coding partitions larger independent waves and imports out-of-order results atomically', t => {
  const f = cloudFixture(t);
  const registry = JSON.parse(readFileSync(join(f.root, 'tools/development/tasks.json'), 'utf8'));
  for (let i = 3; i <= 5; i++) {
    const path = `extra${i}.mjs`;
    f.put(path, `export const v = ${i};\n`);
    registry.tasks[0].files.push(path);
  }
  f.put('tools/development/tasks.json', JSON.stringify(registry));
  f.git('add', '.'); f.git('commit', '-qm', 'larger wave');
  const base = f.git('rev-parse', 'HEAD');
  const request = { ...f.request, base, neuronBudget: 800, tasks: [...f.request.tasks, ...[3,4,5].map(i => ({ owner: 'a', path: `extra${i}.mjs`, blob: f.git('rev-parse', `HEAD:extra${i}.mjs`), find: `v = ${i}`, instruction: `Set v to ${i+10}` }))] };
  const plan = f.ok('prepare', request);
  assert.deepEqual(plan.batches.map(b => b.taskIds), [['t1','t2','t3','t4'],['t5']]);
  assert.equal(plan.maxParallel, 2);
  assert.equal(f.ok('prepare', { ...request, maxParallel: 1 }).maxParallel, 1);
  assert.equal(plan.batches[0].body.response_format.json_schema.properties.edits.minItems, 4);
  const response = plan.batches.map((b, i) => {
    const item = f.reply(b.taskIds.map(id => ({ id, replace: id === 't1' ? 'a = 3' : id === 't2' ? 'b = 4' : `v = ${Number(id.slice(1))+10}` })));
    item.batchId = b.id; item.response.result.id = `fixture-${i}`; return item;
  }).reverse();
  // The helper uses the original fixture base for responses; a fresh packet is
  // required when the wave's base has advanced.
  const raw = JSON.stringify(request); const req = join(f.dir, 'wave.json'), replies = join(f.dir, 'wave-results.json');
  writeFileSync(req, raw); writeFileSync(replies, JSON.stringify({ version: 1, base, reviewedDigest: plan.reviewedDigest, responses: response }));
  const result = spawnSync(process.execPath, ['tools/development/cloudCoding.mjs', 'import', req, plan.reviewedDigest, replies], { cwd: f.root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).packet.changed.length, 5);
  assert.equal(f.git('status', '--porcelain'), '');
});

function budgetFixture(t) {
  const f = cloudFixture(t);
  const ledger = join(f.dir, 'ledger'); mkdirSync(ledger);
  const plan = join(f.dir, 'plan.json'), response = join(f.dir, 'response.json');
  const prepared = f.ok('prepare'); writeFileSync(plan, JSON.stringify(prepared));
  const tool = new URL('../tools/development/cloudBudget.mjs', import.meta.url).pathname;
  const run = (mode, ...args) => spawnSync(process.execPath, [tool, mode, ledger, ...args], { encoding: 'utf8' });
  const ok = (...args) => { const r = run(...args); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  const reply = (id, neurons, success = true) => writeFileSync(response, JSON.stringify({ success, result: { id, model: prepared.model, usage: { neurons }, choices: [] } }));
  return { ...f, ledger, plan, response, prepared, run, ok, reply };
}
test('daily ledger persists reservations, records invalid-output usage and deduplicates settlement', t => {
  const f = budgetFixture(t); const reserve = f.prepared.reserved;
  f.ok('init', String(reserve * 2));
  assert.equal(f.ok('reserve', 'attempt-1', f.plan).reserved, reserve);
  assert.notEqual(f.run('reserve', 'attempt-1', f.plan).status, 0);
  assert.equal(f.ok('reserve', 'attempt-2', f.plan).remaining, 0);
  assert.notEqual(f.run('reserve', 'attempt-3', f.plan).status, 0);
  f.reply('response-1', 9.1234);
  const settled = f.ok('settle', 'attempt-1', 'b1', f.response);
  assert.equal(settled.reported, 9.124); assert.equal(settled.reserved, reserve);
  assert.equal(f.ok('settle', 'attempt-1', 'b1', f.response).alreadySettled, true);
  assert.notEqual(f.run('settle', 'attempt-2', 'b1', f.response).status, 0);
  f.reply('response-2', 4, false);
  assert.match(f.run('settle', 'attempt-2', 'b1', f.response).stderr, /reservation retained/);
  assert.equal(f.ok('status').reserved, reserve);
  assert.notEqual(f.run('init', '10000').status, 0);
});
test('ledger records over-reservation consumption and blocks further spending, even after restart', t => {
  const f = budgetFixture(t); const reserve = f.prepared.reserved;
  f.ok('init', String(reserve)); f.ok('reserve', 'first', f.plan);
  f.reply('over', reserve + 1);
  const result = f.ok('settle', 'first', 'b1', f.response);
  assert.equal(result.exceededReservation, true); assert.equal(result.overBudget, true);
  assert.equal(f.ok('status').reported, reserve + 1);
  assert.notEqual(f.run('reserve', 'second', f.plan).status, 0);
  mkdirSync(join(f.ledger, 'cloud-neurons.lock'));
  assert.notEqual(f.run('status').status, 0);
});

function executionFixture(t) {
  const f = budgetFixture(t);
  for (const name of ['cloudExecution.mjs', 'cloudBudget.mjs']) copyFileSync(new URL('../tools/development/' + name, import.meta.url), join(f.root, 'tools/development', name));
  f.git('add', '.'); f.git('commit', '-qm', 'execution engine');
  const request = { ...f.request, base: f.git('rev-parse', 'HEAD'), batchSize: 1, neuronBudget: 600 };
  const input = join(f.dir, 'reviewed.json'), result = join(f.dir, 'execution-result.json');
  const raw = JSON.stringify(request); writeFileSync(input, raw);
  const digest = execFileSync('node', ['-e', 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))', raw], { encoding: 'utf8' });
  f.ok('init', '1000');
  const run = (mode, ...args) => spawnSync(process.execPath, ['tools/development/cloudExecution.mjs', mode, f.ledger, 'wave', ...args], { cwd: f.root, encoding: 'utf8' });
  const launch = () => run('launch', input, digest);
  const reply = (ticket, responses) => writeFileSync(result, JSON.stringify({ version: 1, base: ticket.base, reviewedDigest: ticket.reviewedDigest, planDigest: ticket.planDigest, attempt: ticket.attempt, responses }));
  const modelReply = (edits, batchId = 'b1') => ({ batchId, response: { success: true, result: { id: 'response-' + batchId, model: '@cf/qwen/qwen2.5-coder-32b-instruct', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ edits }) } }], usage: { prompt_tokens: 120, completion_tokens: 20, neurons: 11 } } } });
  const status = () => JSON.parse(spawnSync(process.execPath, [new URL('../tools/development/cloudBudget.mjs', import.meta.url).pathname, 'status', f.ledger], { encoding: 'utf8' }).stdout);
  return { ...f, request, input, digest, result, run, launch, reply, modelReply, status };
}

test('execution ticket reserves once, dispatches bounded parallel work and imports only after settlement', async t => {
  const f = executionFixture(t);
  const started = f.launch(); assert.equal(started.status, 0, started.stderr);
  const ticket = JSON.parse(started.stdout);
  assert.equal(ticket.batchCount, 2); assert.equal(ticket.maxParallel, 2);
  assert.equal(ticket.networkRequestsStarted, 0);
  assert.ok(f.status().reserved > 0);
  assert.notEqual(f.launch().status, 0);
  // Exercise the generated connector program locally with a synthetic transport.
  const { runInNewContext } = await import('node:vm');
  let active = 0, peak = 0, calls = 0;
  const execute = runInNewContext(ticket.connectorCode, { accountId: 'fixture', cloudflare: { request: async req => {
    calls++; active++; peak = Math.max(peak, active);
    await new Promise(resolve => setImmediate(resolve)); active--;
    const id = JSON.parse(req.body.messages[1].content)[0].id;
    return f.modelReply([{ id, replace: id === 't1' ? 'a = 3' : 'b = 4' }], 'b' + id.slice(1)).response;
  } } });
  const packet = await execute(); assert.equal(calls, 2); assert.equal(peak, 2);
  writeFileSync(f.result, JSON.stringify(packet));
  const finished = f.run('finish', f.result); assert.equal(finished.status, 0, finished.stderr);
  const result = JSON.parse(finished.stdout);
  assert.equal(result.budget.reserved, 0); assert.equal(result.budget.reported, 22);
  assert.equal(result.automaticApply, false); assert.deepEqual(result.packet.changed, ['a.mjs', 'b.mjs']);
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(JSON.parse(f.run('finish', f.result).stdout).budget.reported, 22);
});

test('execution reconciles partial or invalid output without resending or producing a patch', t => {
  const f = executionFixture(t);
  const started = f.launch(); assert.equal(started.status, 0, started.stderr);
  const ticket = JSON.parse(started.stdout);
  const first = f.modelReply([{ id: 't1', replace: 'a = 3' }]);
  const second = f.modelReply([{ id: 't2', replace: 'b = 4' }], 'b2');
  second.response.result.id = 'second-response'; second.response.result.choices[0].finish_reason = 'length';
  f.reply(ticket, [first]);
  const partial = f.run('finish', f.result); assert.notEqual(partial.status, 0); assert.match(partial.stderr, /Unknown consumption/);
  assert.equal(f.status().reported, 11); assert.ok(f.status().reserved > 0);
  f.reply(ticket, [first, second]);
  assert.notEqual(f.run('finish', f.result).status, 0);
  assert.equal(f.status().reported, 22); assert.equal(f.status().reserved, 0);
  assert.notEqual(f.launch().status, 0); assert.equal(f.git('status', '--porcelain'), '');
});
