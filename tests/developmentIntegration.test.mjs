import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashDevelopmentEnvironment } from '../tools/development/cacheInputs.mjs';

// Real runner, native Node tests, real npm lint/build scripts, and Git commits.
// This small development-only repository is not an app build or an LLM benchmark.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-integrate-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'repo');
  mkdirSync(join(root, 'tools/development'), { recursive: true });
  mkdirSync(join(root, 'tests'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const put = (path, text) => writeFileSync(join(root, path), text);
  for (const name of ['turbo.mjs', 'cacheInputs.mjs', 'workflow.mjs', 'replay.mjs', 'recover.mjs', 'integrate.mjs']) {
    copyFileSync(new URL('../tools/development/' + name, import.meta.url), join(root, 'tools/development', name));
  }
  put('.gitignore', 'dist/\nnode_modules/\n');
  put('package.json', JSON.stringify({ type: 'module', scripts: {
    lint: 'tsc --allowJs --checkJs --noEmit --target es2022 a.mjs b.mjs',
    build: 'tsc --allowJs --target es2022 --outDir dist a.mjs b.mjs',
  } }));
  put('a.mjs', 'export const a = 1;\n');
  put('b.mjs', 'export const b = 2;\n');
  put('tests/developmentReplay.test.mjs', "import assert from 'node:assert/strict'; import { a } from '../a.mjs'; assert.equal(a, 10);\n");
  put('tests/developmentRecovery.test.mjs', "import assert from 'node:assert/strict'; import { b } from '../b.mjs'; assert.equal(b, 20);\n");
  put('tests/developmentWorkflow.test.mjs', "import assert from 'node:assert/strict'; import { a } from '../a.mjs'; import { b } from '../b.mjs'; assert.equal(a + b, 30);\n");
  put('tools/development/tasks.json', JSON.stringify({ tasks: [
    { id: 'a', files: ['a.mjs'], tests: ['tests/developmentReplay.test.mjs'], priority: 10 },
    { id: 'b', files: ['b.mjs'], tests: ['tests/developmentRecovery.test.mjs'] },
    { id: 'integration', files: [], tests: ['tests/developmentWorkflow.test.mjs'], after: ['a', 'b'] },
  ] }));
  git('init', '-q'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  // Let temporary npm scripts resolve the parent checkout's installed compiler.
  const env = { ...process.env, PATH: fileURLToPath(new URL('../node_modules/.bin', import.meta.url)) + delimiter + (process.env.PATH ?? '') };
  const run = (tool, args, cwd = root, extraEnv) => spawnSync(process.execPath, ['tools/development/' + tool + '.mjs', ...args], {
    cwd, encoding: 'utf8', env: { ...env, ...extraEnv },
  });
  const save = (name, value) => { const path = join(dir, name); writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value)); return path; };
  const ok = result => { assert.equal(result.status, 0, result.stderr + result.stdout); return JSON.parse(result.stdout); };
  const hash = value => createHash('sha256').update(value).digest('hex');
  const recipe = (head = base, owners = ['a', 'b'], edits = [{ path: 'a.mjs', blob: git('rev-parse', 'HEAD:a.mjs'), replacements: [{ find: 'a = 1', replace: 'a = 10' }] },
    { path: 'b.mjs', blob: git('rev-parse', 'HEAD:b.mjs'), replacements: [{ find: 'b = 2', replace: 'b = 20' }] }]) => ({ version: 1, base: head, owners, edits });
  const prepare = (r = recipe()) => ok(run('integrate', ['prepare', save('prepare.json', { version: 1, base: r.base,
    dispatch: { requested: r.owners, slots: 2, contextBytes: 10000 }, recipe: r })]));
  return { dir, root, git, put, base, run, save, ok, hash, recipe, prepare };
}

test('reviewed task flows through dispatch, generation, replay, real runner, memory and commit', t => {
  const f = fixture(t);
  const start = performance.now();
  const prepared = f.prepare();
  assert.equal(prepared.status, 'awaiting-review');
  assert.deepEqual(prepared.dispatch.assignments.map(a => a.id), ['a', 'b']);
  assert.equal(f.git('status', '--porcelain'), '');
  const review = f.save('review.json', prepared.reviewJson);
  assert.notEqual(f.run('integrate', ['apply', review, '0'.repeat(64)]).status, 0);
  assert.equal(f.git('status', '--porcelain'), '');
  const wrongTree = JSON.stringify({ ...JSON.parse(prepared.reviewJson), tree: '0'.repeat(40) });
  const rejectedTree = f.run('integrate', ['apply', f.save('wrong-tree.json', wrongTree), f.hash(wrongTree)]);
  assert.notEqual(rejectedTree.status, 0);
  assert.match(rejectedTree.stderr, /Reviewed tree mismatch/);
  assert.equal(f.git('status', '--porcelain'), '');
  const applied = f.ok(f.run('integrate', ['apply', review, prepared.reviewSha256]));
  assert.equal(applied.steps.filter(step => step.name === 'replay').length, 1);
  assert.deepEqual(applied.steps.filter(step => step.name === 'turbo').map(step => step.mode), ['context-plan']);
  const { plan, ...context } = f.ok(f.run('turbo', ['context-plan', f.base, 'a,b']));
  assert.deepEqual(plan, f.ok(f.run('turbo', ['plan', f.base])));
  assert.deepEqual(context, f.ok(f.run('turbo', ['context', f.base, 'a,b'])));
  assert.equal(applied.status, 'verified');
  assert.equal(applied.testsVerified, true);
  assert.equal(applied.memory.events.at(-1).status, 'passed');
  const checkpoint = JSON.parse(readFileSync(join(f.root, '.git/zero-development/latest.json'), 'utf8'));
  assert.deepEqual(checkpoint.results.map(r => r.label).sort(), ['Production build', 'TypeScript', 'tests/developmentRecovery.test.mjs', 'tests/developmentReplay.test.mjs', 'tests/developmentWorkflow.test.mjs'].sort());
  assert.ok(checkpoint.results.every(r => r.passed && !r.reused));
  assert.equal(checkpoint.key, null); // No installed lockfile: native checks work, reuse is disabled.
  assert.equal(f.git('write-tree'), applied.tree);
  assert.match(readFileSync(join(f.root, 'dist/a.mjs'), 'utf8'), /a = 10/);
  f.git('commit', '-qm', 'reviewed integration');
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(f.git('rev-parse', 'HEAD^{tree}'), applied.tree);
  t.diagnostic('integrated fixture including review checks and local commit: ' + Math.round(performance.now() - start) + ' ms');
});

test('real failed assertion is repaired once using the existing recovery runner and memory', t => {
  const f = fixture(t);
  // Establish a prior working revision, then commit a regression in one owned task.
  f.put('a.mjs', 'export const a = 10;\n'); f.put('b.mjs', 'export const b = 20;\n');
  f.git('commit', '-qam', 'working values'); const working = f.git('rev-parse', 'HEAD');
  f.put('a.mjs', 'export const a = 11;\n'); f.git('commit', '-qam', 'regression'); const head = f.git('rev-parse', 'HEAD');
  const r = f.recipe(head, ['a'], [{ path: 'a.mjs', blob: f.git('rev-parse', 'HEAD:a.mjs'), replacements: [{ find: 'a = 11', replace: 'a = 10' }] }]);
  const prepared = f.prepare(r);
  const packet = JSON.parse(prepared.reviewJson).packet;
  const repair = JSON.stringify({ version: 1, base: head, verificationBase: working, tree: JSON.parse(prepared.reviewJson).tree,
    manifest: { version: 1, failure: { label: 'tests/developmentReplay.test.mjs', category: 'regression' }, packet } });
  const result = f.ok(f.run('integrate', ['repair', f.save('repair.json', repair), f.hash(repair)]));
  assert.equal(result.status, 'verified');
  assert.equal(result.memory.events[0].status, 'failed');
  assert.deepEqual(result.memory.events.map(e => e.status), ['failed', 'applied', 'passed', 'verified']);
  assert.equal(f.git('write-tree'), JSON.parse(repair).tree);
  assert.equal(f.git('diff', '--name-only'), '');
});

test('full verification honors native package tests without loading tsx', t => {
  const f = fixture(t);
  f.put('a.mjs', 'export const a = 10;\n');
  f.put('b.mjs', 'export const b = 20;\n');
  const nativeTests = ['tests/native-first.test.mjs', 'tests/native-second.test.mjs'];
  for (const file of nativeTests) {
    f.put(file, "import assert from 'node:assert/strict'; assert.ok(process.env.NODE_TEST_CONTEXT);\n");
  }
  const pkg = JSON.parse(readFileSync(join(f.root, 'package.json'), 'utf8'));
  pkg.scripts.test = `node --test ${nativeTests.join(' ')}`;
  f.put('package.json', JSON.stringify(pkg));

  const result = f.run('turbo', ['verify', f.base]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const checkpoint = JSON.parse(readFileSync(join(f.root, '.git/zero-development/latest.json'), 'utf8'));
  assert.equal(checkpoint.plan.full, true);
  assert.deepEqual(checkpoint.results.filter(check => nativeTests.includes(check.label) && check.passed).map(check => check.label).sort(), nativeTests);
});

test('dirty and stale receipts fail before overwriting local work; missing tsx still blocks application tests', t => {
  const f = fixture(t);
  const prepared = f.prepare(); const review = f.save('review.json', prepared.reviewJson);
  // An existing agent context packet can be prepared without regenerating code.
  const packet = JSON.parse(prepared.reviewJson).packet;
  const imported = f.ok(f.run('integrate', ['prepare', f.save('import.json', { version: 1, base: f.base,
    dispatch: { requested: ['a', 'b'], slots: 2, contextBytes: 10000 }, packet })]));
  assert.equal(imported.reviewJson, prepared.reviewJson);
  assert.equal(imported.steps.some(step => step.mode === 'generate'), false);
  f.put('b.mjs', 'export const b = 99;\n');
  assert.notEqual(f.run('integrate', ['apply', review, prepared.reviewSha256]).status, 0);
  assert.equal(readFileSync(join(f.root, 'b.mjs'), 'utf8'), 'export const b = 99;\n');
  f.git('reset', '--hard', 'HEAD');
  f.git('commit', '--allow-empty', '-qm', 'new HEAD');
  assert.notEqual(f.run('integrate', ['apply', review, prepared.reviewSha256]).status, 0);
  const tasks = JSON.parse(readFileSync(join(f.root, 'tools/development/tasks.json'), 'utf8'));
  tasks.tasks[0].tests = ['tests/app.test.mjs'];
  f.put('tests/app.test.mjs', 'throw new Error("must not execute without tsx");\n');
  f.put('tools/development/tasks.json', JSON.stringify(tasks)); f.git('add', '.'); f.git('commit', '-qm', 'app contract');
  f.put('a.mjs', 'export const a = 10;\n');
  const rejected = f.run('turbo', ['verify', 'HEAD']);
  assert.notEqual(rejected.status, 0); assert.match(rejected.stderr, /Install lockfile dependencies/);
  assert.doesNotMatch(rejected.stderr, /must not execute/);
});

// Optional comparison: the same supplied edits, same actual checks and Git tree.
// This measures mechanical task execution, not model reasoning or human review.
test('benchmark complete deterministic fixture task against separate TURBO commands', { skip: process.env.ZERO_DEV_BENCHMARK !== '1' }, t => {
  const f = fixture(t);
  const clone = join(f.dir, 'baseline');
  execFileSync('git', ['clone', '-q', f.root, clone]);
  const cg = (...args) => execFileSync('git', args, { cwd: clone, encoding: 'utf8' }).trim();
  cg('config', 'user.email', 'test@example.invalid'); cg('config', 'user.name', 'Test');
  const recipe = f.recipe();
  const dispatch = { version: 1, base: f.base, requested: ['a', 'b'], slots: 2, contextBytes: 10000 };
  const manualStart = performance.now();
  const assignment = f.ok(f.run('workflow', ['dispatch', f.save('dispatch.json', dispatch)], clone));
  assert.deepEqual(assignment.assignments.map(a => a.id), recipe.owners);
  const packet = f.ok(f.run('workflow', ['generate', f.save('recipe.json', recipe)], clone));
  const path = f.save('packet.json', packet);
  const check = f.ok(f.run('replay', [path], clone));
  const applied = f.ok(f.run('replay', [path, '--apply'], clone));
  assert.equal(check.tree, applied.tree);
  const context = f.ok(f.run('turbo', ['context', f.base, 'a,b'], clone));
  assert.equal(context.patch, packet.patch); assert.deepEqual(context.outsideTask, []); assert.deepEqual(context.missingTests, []);
  const plan = f.ok(f.run('turbo', ['plan', f.base], clone)); assert.equal(plan.full, false);
  const result = f.run('recover', [f.base], clone); assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(JSON.parse(result.stdout.trim().split('\n').at(-1)).recovery, 'not-needed');
  const memory = f.ok(f.run('workflow', ['memory', f.save('memory.json', { version: 1, base: f.base })], clone));
  assert.equal(memory.events.at(-1).status, 'passed');
  assert.equal(cg('write-tree'), check.tree); cg('commit', '-qm', 'manual task');
  const manualMs = Math.round(performance.now() - manualStart);
  const integratedStart = performance.now();
  const prepared = f.prepare(recipe);
  const integrated = f.ok(f.run('integrate', ['apply', f.save('review.json', prepared.reviewJson), prepared.reviewSha256]));
  assert.equal(integrated.status, 'verified'); f.git('commit', '-qm', 'integrated task');
  const integratedMs = Math.round(performance.now() - integratedStart);
  assert.equal(f.git('rev-parse', 'HEAD^{tree}'), cg('rev-parse', 'HEAD^{tree}'));
  const readChecks = root => JSON.parse(readFileSync(join(root, '.git/zero-development/latest.json'), 'utf8')).results.map(r => [r.label, r.passed]).sort();
  assert.deepEqual(readChecks(f.root), readChecks(clone));
  t.diagnostic(JSON.stringify({ manualMs, integratedMs, ratio: manualMs / integratedMs, checks: readChecks(clone).length, identicalTree: true, modelCalls: 0, creditsMeasured: false }));
});

test('runner self-test is a native selectable check and appears in recovery and cache evidence', t => {
  const f = fixture(t);
  const path = 'tools/development/turbo.test.mjs';
  const tasks = JSON.parse(readFileSync(join(f.root, 'tools/development/tasks.json'), 'utf8'));
  tasks.tasks[0].tests = [path];
  f.put(path, "import assert from 'node:assert/strict'; import { a } from '../../a.mjs'; assert.equal(a, 10);\n");
  f.put('tools/development/tasks.json', JSON.stringify(tasks));
  f.git('add', '.'); f.git('commit', '-qm', 'register runner self-test');
  const base = f.git('rev-parse', 'HEAD');
  f.put('a.mjs', 'export const a = 10;\n'); f.put('b.mjs', 'export const b = 20;\n');
  mkdirSync(join(f.root, 'node_modules'));
  f.put('node_modules/.package-lock.json', '{}');
  const first = f.run('recover', [base]);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  const checkpoint = () => JSON.parse(readFileSync(join(f.root, '.git/zero-development/latest.json'), 'utf8'));
  assert.ok(checkpoint().passedTests.includes(path));
  const retry = f.run('recover', [base]);
  assert.equal(retry.status, 0, retry.stderr + retry.stdout);
  assert.equal(checkpoint().results.find(r => r.label === path)?.reused, true);
  f.put('a.mjs', 'export const a = 11;\n');
  const failure = f.run('recover', [base]);
  assert.equal(failure.status, 1, failure.stderr + failure.stdout);
  const memory = f.ok(f.run('workflow', ['memory', f.save('self-memory.json', { version: 1, base })]));
  assert.deepEqual(memory.events.at(-1).failures, [{ label: path, category: 'regression' }]);
});

test('SIGTERM drains active checks and retry resumes the exact incomplete wave', { skip: process.platform === 'win32' }, t => {
  const f = fixture(t);
  f.put('tests/developmentRecovery.test.mjs', [
    "import assert from 'node:assert/strict';",
    "import { setTimeout } from 'node:timers/promises';",
    "import { b } from '../b.mjs';",
    'assert.equal(b, 20);',
    "process.kill(process.ppid, 'SIGTERM');",
    'await setTimeout(100);',
  ].join('\n'));
  f.git('add', '.');
  f.git('commit', '-qm', 'register interrupted fixture');
  const base = f.git('rev-parse', 'HEAD');
  f.put('a.mjs', 'export const a = 10;\n');
  f.put('b.mjs', 'export const b = 20;\n');
  mkdirSync(join(f.root, 'node_modules'));
  f.put('node_modules/.package-lock.json', '{}');
  const verify = mode => f.run('turbo', [mode, base], f.root, { ZERO_DEV_WORKERS: '1' });
  const checkpoint = () => JSON.parse(readFileSync(join(f.root, '.git/zero-development/latest.json'), 'utf8'));

  const interrupted = verify('verify');
  assert.equal(interrupted.status, 143, interrupted.stderr + interrupted.stdout);
  assert.equal(checkpoint().interruption, 'SIGTERM');
  assert.deepEqual(checkpoint().passedTests, ['tests/developmentReplay.test.mjs', 'tests/developmentRecovery.test.mjs']);
  assert.doesNotMatch(interrupted.stdout, /developmentWorkflow|TypeScript|Production build/);

  const retried = verify('retry');
  assert.equal(retried.status, 0, retried.stderr + retried.stdout);
  assert.equal(checkpoint().interruption, undefined);
  assert.deepEqual(checkpoint().results.filter(check => check.reused).map(check => check.label),
    ['tests/developmentReplay.test.mjs', 'tests/developmentRecovery.test.mjs']);
  assert.match(retried.stdout, /PASS tests\/developmentWorkflow\.test\.mjs/);
  assert.match(retried.stdout, /PASS Production build/);
});

test('dependency cache cannot trust symlinks to external or excluded trees', t => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-cache-links-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'repo');
  const modules = join(root, 'node_modules');
  mkdirSync(join(modules, '.bin'), { recursive: true });
  mkdirSync(join(modules, 'pkg'));
  mkdirSync(join(modules, '.cache'));
  writeFileSync(join(modules, 'pkg/cli.js'), 'internal');
  writeFileSync(join(modules, '.cache/cli.js'), 'excluded');
  writeFileSync(join(root, 'outside.js'), 'external');
  const link = join(modules, '.bin/cli');
  symlinkSync('../pkg/cli.js', link);
  const first = hashDevelopmentEnvironment(root, {}).toString('hex');
  writeFileSync(join(modules, 'pkg/cli.js'), 'changed');
  assert.notEqual(hashDevelopmentEnvironment(root, {}).toString('hex'), first);
  for (const target of ['../../outside.js', '../.cache/cli.js', '../missing.js']) {
    rmSync(link); symlinkSync(target, link);
    assert.equal(hashDevelopmentEnvironment(root, {}), null, target);
  }
  rmSync(link);
  // An excluded intermediate link can change resolution without changing
  // the tracked .bin link or either installed target file.
  writeFileSync(join(modules, 'pkg/other.js'), 'other');
  const intermediate = join(modules, '.cache/redirect');
  symlinkSync('../pkg/cli.js', intermediate);
  symlinkSync('../.cache/redirect', link);
  const throughCache = hashDevelopmentEnvironment(root, {})?.toString('hex');
  rmSync(intermediate); symlinkSync('../pkg/other.js', intermediate);
  const redirected = hashDevelopmentEnvironment(root, {})?.toString('hex');
  assert.ok(throughCache === undefined && redirected === undefined || throughCache !== redirected);
  rmSync(link);
  symlinkSync('pkg/../../outside.js', join(modules, 'redirect'));
  assert.equal(hashDevelopmentEnvironment(root, {}), null);
});


test('combined context and plan retain global missing-test and unowned-path checks', t => {
  const f = fixture(t);
  f.put('a.mjs', 'export const a = 10;\n');
  f.put('unowned.txt', 'local content\n');
  const { plan, ...context } = f.ok(f.run('turbo', ['context-plan', f.base, 'a']));
  assert.deepEqual(context, f.ok(f.run('turbo', ['context', f.base, 'a'])));
  assert.deepEqual(plan, f.ok(f.run('turbo', ['plan', f.base])));
  assert.equal(plan.full, true);
  assert.deepEqual(context.outsideTask, ['unowned.txt']);
  rmSync(join(f.root, 'tests/developmentRecovery.test.mjs'));
  assert.equal(f.run('turbo', ['context', f.base, 'a']).status, 0);
  const rejected = f.run('turbo', ['context-plan', f.base, 'a']);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Invalid test in b/);
});
