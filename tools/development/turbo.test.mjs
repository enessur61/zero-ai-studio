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
    const launch = (...args) => spawnSync(process.execPath, ['tools/development/turbo.mjs', ...args], { cwd: root, encoding: 'utf8' });
    writeTasks();
    git('init');
    git('add', '.');
    git('-c', 'user.name=ZERO Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
    writeFileSync(join(root, 'a.js'), 'modified');
    assert.equal(launch('check', 'HEAD', 'a').status, 0);
    assert.equal(launch('check', 'HEAD', 'b').status, 1);
    writeFileSync(join(root, 'b.js'), 'modified');
    assert.deepEqual(JSON.parse(launch('plan').stdout).waves, [['a', 'b'], ['integration']]);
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
