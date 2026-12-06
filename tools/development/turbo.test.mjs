import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hashDevelopmentEnvironment } from './cacheInputs.mjs';

test('plans independent work, schedules dependent tests, and rejects ownership collisions', () => {
  const root = mkdtempSync(join(tmpdir(), 'zero-turbo-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  try {
    mkdirSync(join(root, 'tools/development'), { recursive: true });
    mkdirSync(join(root, 'tests'));
    copyFileSync(new URL('./turbo.mjs', import.meta.url), join(root, 'tools/development/turbo.mjs'));
    copyFileSync(new URL('./cacheInputs.mjs', import.meta.url), join(root, 'tools/development/cacheInputs.mjs'));
    writeFileSync(join(root, 'tests/spec.test.ts'), '');
    writeFileSync(join(root, 'a.js'), '');
    writeFileSync(join(root, 'b.js'), '');
    const tasks = [
      { id: 'a', files: ['a.js'], tests: ['tests/spec.test.ts'] },
      { id: 'b', files: ['b.js'], tests: ['tests/spec.test.ts'] },
      { id: 'integration', files: [], after: ['a', 'b'], tests: ['tests/spec.test.ts'] },
    ];
    const writeTasks = () => writeFileSync(join(root, 'tools/development/tasks.json'), JSON.stringify({ tasks }));
    const launch = (...args) => spawnSync(process.execPath, ['tools/development/turbo.mjs', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ZERO_DEV_FULL: '0' } });
    writeTasks();
    git('init');
    git('add', '.');
    git('-c', 'user.name=ZERO Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
    writeFileSync(join(root, 'a.js'), 'modified');
    assert.equal(launch('check', 'HEAD', 'a').status, 0);
    assert.equal(launch('check', 'HEAD', 'b').status, 1);
    writeFileSync(join(root, 'b.js'), 'modified');
    assert.deepEqual(JSON.parse(launch('plan').stdout).waves, [['a', 'b'], ['integration']]);
    const planAll = spawnSync(process.execPath, ['tools/development/turbo.mjs', 'plan'], {
      cwd: root, encoding: 'utf8', env: { ...process.env, ZERO_DEV_FULL: '1' },
    });
    const fullPlan = JSON.parse(planAll.stdout);
    assert.equal(fullPlan.full, true);
    assert.deepEqual(fullPlan.unowned, []);
    writeFileSync(join(root, 'unknown.js'), '');
    assert.equal(JSON.parse(launch('plan').stdout).full, true);
    tasks[1].files = ['a.js'];
    writeTasks();
    assert.match(launch('plan').stderr, /Overlapping ownership/);
    tasks[1].files = ['b.js'];
    tasks[0].after = ['integration'];
    writeTasks();
    assert.match(launch('plan').stderr, /missing or cyclic/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fingerprint invalidates environment, ignored config and installed dependency edits', () => {
  const root = mkdtempSync(join(tmpdir(), 'zero-turbo-cache-'));
  try {
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'node_modules/.package-lock.json'), '{}');
    writeFileSync(join(root, 'node_modules/example.js'), 'first');
    const key = env => hashDevelopmentEnvironment(root, env).toString('hex');
    const original = key({ NODE_ENV: 'test' });
    assert.equal(key({ NODE_ENV: 'test', ZERO_DEV_REUSE: '1' }), original);
    assert.notEqual(key({ NODE_ENV: 'production' }), original);
    writeFileSync(join(root, '.env.local'), 'FIXTURE=1');
    const configured = key({ NODE_ENV: 'test' });
    assert.notEqual(configured, original);
    writeFileSync(join(root, 'node_modules/example.js'), 'different');
    const installed = key({ NODE_ENV: 'test' });
    assert.notEqual(installed, configured);
    writeFileSync(join(root, 'node_modules/.package-lock.json'), '{"changed":true}');
    assert.notEqual(key({ NODE_ENV: 'test' }), installed);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('context returns an exact, scoped patch and dependent tests without installed dependencies', () => {
  const root = mkdtempSync(join(tmpdir(), 'zero-turbo-context-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    mkdirSync(join(root, 'tools/development'), { recursive: true });
    mkdirSync(join(root, 'tests'));
    for (const name of ['turbo.mjs', 'cacheInputs.mjs']) copyFileSync(new URL('./' + name, import.meta.url), join(root, 'tools/development', name));
    const write = (file, value) => writeFileSync(join(root, file), value);
    write('a.js', 'export const a = 1;\n');
    write('b.js', 'export const b = 1;\n');
    write('tests/a.test.ts', '// fixture\n');
    write('tools/development/tasks.json', JSON.stringify({ tasks: [
      { id: 'a', files: ['a.js', 'new.js'], tests: ['tests/a.test.ts'] },
      { id: 'b', files: ['b.js'], tests: ['tests/b.test.ts'] },
      { id: 'integration', files: [], after: ['a', 'b'], tests: ['tests/integration.test.ts'] },
    ] }));
    git('init', '-q'); git('add', '.');
    git('-c', 'user.name=ZERO Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
    const base = git('rev-parse', 'HEAD').trim();
    const launch = owner => spawnSync(process.execPath, ['tools/development/turbo.mjs', 'context', base, owner], { cwd: root, encoding: 'utf8' });
    const packet = () => { const result = launch('a'); assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); };
    write('a.js', 'export const a = 2;\n');
    write('b.js', 'UNRELATED_CONTENT\n');
    write('untracked.txt', 'PRIVATE_FIXTURE\n');
    const result = packet();
    assert.equal(result.base, base);
    assert.deepEqual(result.changed, ['a.js']);
    assert.deepEqual(result.outsideTask, ['b.js', 'untracked.txt']);
    assert.deepEqual(result.tests, ['tests/a.test.ts', 'tests/integration.test.ts']);
    assert.deepEqual(result.missingTests, ['tests/integration.test.ts']);
    assert.match(result.patch, /\+export const a = 2;/);
    assert.doesNotMatch(JSON.stringify(result), /UNRELATED_CONTENT|PRIVATE_FIXTURE/);
    const expected = git('hash-object', 'a.js').trim();
    git('restore', '--', 'a.js');
    execFileSync('git', ['apply', '--check', '-'], { cwd: root, input: result.patch });
    execFileSync('git', ['apply', '-'], { cwd: root, input: result.patch });
    assert.equal(git('hash-object', 'a.js').trim(), expected);
    assert.equal(launch('unknown').status, 1);
    write('new.js', 'UNTRACKED_OWNED_CONTENT\n');
    const partial = packet();
    assert.equal(partial.patch, null);
    assert.equal(partial.reason, 'untracked-files');
    assert.deepEqual(partial.omitted, ['new.js']);
    assert.doesNotMatch(JSON.stringify(partial), /UNTRACKED_OWNED_CONTENT/);
    rmSync(join(root, 'new.js'));
    write('a.js', 'x'.repeat(60 * 1024));
    const oversized = packet();
    assert.equal(oversized.patch, null);
    assert.equal(oversized.reason, 'patch-budget');
    // Do not change the strict missing-test check in plan/verify.
    const plan = spawnSync(process.execPath, ['tools/development/turbo.mjs', 'plan', base], { cwd: root, encoding: 'utf8' });
    assert.notEqual(plan.status, 0);
    assert.match(plan.stderr, /Invalid test/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test('one context packet reconstructs multiple owned tasks and deduplicates shared checks', () => {
  const root = mkdtempSync(join(tmpdir(), 'zero-turbo-batch-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    mkdirSync(join(root, 'tools/development'), { recursive: true });
    mkdirSync(join(root, 'tests'));
    for (const name of ['turbo.mjs', 'cacheInputs.mjs']) copyFileSync(new URL('./' + name, import.meta.url), join(root, 'tools/development', name));
    const write = (file, value) => writeFileSync(join(root, file), value);
    for (const name of ['a.js', 'b.js', 'c.js']) write(name, 'before\n');
    write('tests/shared.test.ts', '// shared fixture\n');
    write('tools/development/tasks.json', JSON.stringify({ tasks: [
      { id: 'a', files: ['a.js', 'new.js'], tests: ['tests/shared.test.ts'] },
      { id: 'b', files: ['b.js'], tests: ['tests/shared.test.ts', 'tests/b.test.ts'] },
      { id: 'c', files: ['c.js'], tests: ['tests/c.test.ts'] },
      { id: 'integration', files: [], after: ['a', 'b'], tests: ['tests/integration.test.ts'] },
    ] }));
    git('init', '-q'); git('add', '.');
    git('-c', 'user.name=ZERO Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
    const base = git('rev-parse', 'HEAD').trim();
    const launch = owners => spawnSync(process.execPath, ['tools/development/turbo.mjs', 'context', base, owners], { cwd: root, encoding: 'utf8' });
    const packet = owners => { const result = launch(owners); assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); };
    write('a.js', 'after a\n'); write('b.js', 'after b\n'); write('c.js', 'OUTSIDE_TASK\n');
    const single = packet('a');
    assert.equal(single.owner, 'a'); assert.equal('owners' in single, false);
    const result = packet('a,b');
    assert.deepEqual(result.owners, ['a', 'b']);
    assert.deepEqual(result.changed, ['a.js', 'b.js']);
    assert.deepEqual(result.outsideTask, ['c.js']);
    assert.deepEqual(result.tests, ['tests/shared.test.ts', 'tests/b.test.ts', 'tests/integration.test.ts']);
    assert.deepEqual(result.missingTests, ['tests/b.test.ts', 'tests/integration.test.ts']);
    assert.doesNotMatch(JSON.stringify(result), /OUTSIDE_TASK/);
    const expected = ['a.js','b.js'].map(file => git('hash-object', file).trim());
    git('restore', '--', 'a.js', 'b.js');
    execFileSync('git', ['apply', '--check', '-'], { cwd: root, input: result.patch });
    execFileSync('git', ['apply', '-'], { cwd: root, input: result.patch });
    assert.deepEqual(['a.js','b.js'].map(file => git('hash-object', file).trim()), expected);
    for (const invalid of ['a,a','a,unknown','a,','a, b']) assert.notEqual(launch(invalid).status, 0, invalid);
    write('new.js', 'UNTRACKED_OWNED_CONTENT\n');
    const partial = packet('a,b');
    assert.equal(partial.patch, null); assert.equal(partial.reason, 'untracked-files');
    assert.deepEqual(partial.omitted, ['new.js']);
    rmSync(join(root, 'new.js'));
    write('a.js', 'a'.repeat(26 * 1024)); write('b.js', 'b'.repeat(26 * 1024));
    assert.notEqual(packet('a').patch, null); assert.notEqual(packet('b').patch, null);
    assert.equal(packet('a,b').patch, null); assert.equal(packet('a,b').reason, 'patch-budget');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
