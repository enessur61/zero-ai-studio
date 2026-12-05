import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('plans independent work, schedules dependent tests, and rejects ownership collisions', () => {
  const root = mkdtempSync(join(tmpdir(), 'zero-turbo-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  try {
    mkdirSync(join(root, 'tools/development'), { recursive: true });
    mkdirSync(join(root, 'tests'));
    copyFileSync(new URL('./turbo.mjs', import.meta.url), join(root, 'tools/development/turbo.mjs'));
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
