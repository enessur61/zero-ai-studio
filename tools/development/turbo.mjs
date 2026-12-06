import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { hashDevelopmentEnvironment } from './cacheInputs.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const [mode = 'plan', base = 'HEAD', owner] = process.argv.slice(2);
const fullVerification = process.env.ZERO_DEV_FULL === '1';
const workerLimit = Number(process.env.ZERO_DEV_WORKERS ?? 4);
if (!Number.isInteger(workerLimit) || workerLimit < 1 || workerLimit > 4) {
  throw new Error('ZERO_DEV_WORKERS must be an integer from 1 to 4');
}
const tasks = JSON.parse(readFileSync(join(root, 'tools/development/tasks.json'), 'utf8')).tasks;
const jobs = new Map(tasks.map(task => [task.id, task]));
const fileOwners = new Map();
const nativeTests = new Set(['tests/developmentReplay.test.mjs', 'tests/developmentRecovery.test.mjs',
    'tests/developmentWorkflow.test.mjs', 'tests/developmentIntegration.test.mjs', 'tools/development/turbo.test.mjs']);

for (const task of tasks) {
  if (!/^[a-z][a-z0-9-]*$/.test(task.id) || !task.tests.length || jobs.size !== tasks.length) {
    throw new Error('Invalid or duplicate task');
  }
  for (const file of task.files) {
    if (fileOwners.has(file)) throw new Error(`Overlapping ownership for ${file}`);
    fileOwners.set(file, task.id);
  }
  for (const file of task.tests) {
    if ((!nativeTests.has(file) && !/^tests\/[\w.-]+\.(?:ts|mjs)$/.test(file)) || (mode !== 'context' && !existsSync(join(root, file)))) {
      throw new Error(`Invalid test in ${task.id}: ${file}`);
    }
  }
}

function schedule(ids) {
  const remaining = new Set(ids);
  const waves = [];
  while (remaining.size) {
    const ready = [...remaining].filter(id => (jobs.get(id).after ?? []).every(dep => jobs.has(dep) && !remaining.has(dep)));
    if (!ready.length) throw new Error('Task dependency is missing or cyclic');
    ready.sort((first, second) => (jobs.get(first).priority ?? 100) - (jobs.get(second).priority ?? 100));
    waves.push(ready);
    ready.forEach(id => remaining.delete(id));
  }
  return waves;
}

function affectedTasks(ids) {
  const selected = new Set(ids);
  for (let size = -1; size !== selected.size;) {
    size = selected.size;
    for (const task of tasks) if (task.after?.some(dep => selected.has(dep))) selected.add(task.id);
  }
  return selected;
}

schedule(jobs.keys());
const baseSha = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').trim();
const splitPaths = value => value.split('\0').filter(Boolean);
const untracked = splitPaths(git('ls-files', '-z', '--others', '--exclude-standard'));
// A repair may restore the earlier base exactly. Retain the repaired HEAD's
// changed paths in the retry plan even when the ordinary diff is empty.
const repairBase = mode === 'retry' && owner !== undefined
  ? git('rev-parse', '--verify', '--end-of-options', owner + '^{commit}').trim() : undefined;
const repairPaths = repairBase ? splitPaths(git('diff', '--name-only', '--no-renames', '-z', repairBase, '--')) : [];
const changed = [...new Set([...splitPaths(git('diff', '--name-only', '--no-renames', '-z', baseSha, '--')), ...repairPaths, ...untracked])].sort();

function verificationPlan() {
  const relevant = changed.filter(file => !/^(?:AGENTS\.md|ZERO_PROGRESS\.md|ZERO_MASTER_PLAN\.md|README\.md|docs\/.+\.md)$/.test(file));
  const unknown = relevant.filter(file => !fileOwners.has(file));
  const selected = affectedTasks(relevant.map(file => fileOwners.get(file)).filter(Boolean));
  return { base: baseSha, ...(repairBase && { repairBase }), files: changed, unowned: unknown, waves: schedule(selected), full: fullVerification || unknown.length > 0 };
}

if (mode === 'check') {
  if (!jobs.has(owner)) throw new Error('Specify a registered owner');
  const conflicts = changed.filter(file => fileOwners.get(file) !== owner);
  console.log(JSON.stringify({ owner, changed, conflicts }));
  process.exitCode = Number(conflicts.length > 0);
} else if (mode === 'context' || mode === 'context-plan') {
  // Read-only, bounded handoff for an existing task. No LLM, npm or provider call.
  // A full-index Git diff is reusable as a patch against the stated base, rather
  // than regenerating already written code. Never present an incomplete diff as one.
  const owners = (owner ?? '').split(',');
  const requested = new Set(owners);
  if (requested.size !== owners.length || owners.some(id => !jobs.has(id))) throw new Error('Specify unique registered owners separated by commas');
  const scoped = changed.filter(file => requested.has(fileOwners.get(file)));
  const omitted = scoped.filter(file => untracked.includes(file));
  const tracked = scoped.filter(file => !omitted.includes(file));
  const limit = 48 * 1024;
  let patch = null;
  let reason = omitted.length ? 'untracked-files' : undefined;
  if (!reason) {
    try {
      const diff = tracked.length ? execFileSync('git', ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '--full-index', '--binary', baseSha, '--', ...tracked], { cwd: root, encoding: 'utf8', maxBuffer: limit }) : '';
      if (Buffer.byteLength(diff) > limit) reason = 'patch-budget';
      else patch = diff;
    } catch (error) {
      if (error?.code !== 'ENOBUFS') throw error;
      reason = 'patch-budget';
    }
  }
  const selected = affectedTasks(owners);
  const tests = [...new Set(schedule(selected).flatMap(wave => wave.flatMap(id => jobs.get(id).tests)))];
  console.log(JSON.stringify({ base: baseSha, ...(owners.length === 1 ? { owner } : { owners }),
    files: owners.flatMap(id => jobs.get(id).files), changed: scoped,
    outsideTask: changed.filter(file => !requested.has(fileOwners.get(file))),
    missingTests: tests.filter(file => !existsSync(join(root, file))), tests,
    omitted, patch, ...(reason && { reason }), ...(mode === 'context-plan' && { plan: verificationPlan() }) }));
} else if (mode === 'plan' || mode === 'verify' || mode === 'retry') {
  const plan = verificationPlan();
  if (mode === 'plan') console.log(JSON.stringify(plan, null, 2));
  else await verify(plan);
} else {
  throw new Error('Use plan, check, context, context-plan, verify or retry');
}

function fullTestCommands() {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  return scripts.test.replace('npm run test:video-studio-dom', scripts['test:video-studio-dom']).split(' && ').map(command => {
    const match = /^(?:tsx |node --import tsx (?:--test )?)(tests\/[\w.-]+\.(?:mjs|ts))$/.exec(command.trim());
    if (!match) throw new Error('The package test command changed; use npm test and update the local runner');
    return [match[1]];
  });
}

function run(binary, args, label) {
  return new Promise(resolve => {
    const start = performance.now();
    const env = { ...process.env };
    delete env.ZERO_DEV_FULL;
    delete env.ZERO_DEV_WORKERS;
    const child = spawn(binary, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', data => { output = (output + data).slice(-6000); });
    }
    child.on('error', error => { output = String(error); });
    child.on('close', (status, signal) => {
      const ms = Math.round(performance.now() - start);
      const passed = status === 0;
      console.log(`${passed ? 'PASS' : 'FAIL'} ${label} (${ms} ms)`);
      const failure = passed ? undefined :
        signal ? 'interrupted' :
          /ERR_MODULE_NOT_FOUND|Cannot find module/.test(output) ? 'dependency' :
            /AssertionError|ERR_ASSERTION/.test(output) ? 'regression' :
              /error TS\d+/.test(output) ? 'typescript' : 'execution';
      if (failure) console.error(`[${failure}] ${label}\n${output}`);
      resolve({ label, status, signal, ms, passed, failure });
    });
  });
}

async function verify(plan) {
  const waves = plan.full ? [[...fullTestCommands().flat(), ...tasks.flatMap(task => task.tests)]]
    : plan.waves.map(wave => wave.flatMap(id => jobs.get(id).tests));
  const hasTsx = existsSync(join(root, 'node_modules/tsx/package.json'));
  if (!hasTsx && waves.flat().some(file => !nativeTests.has(file))) {
    throw new Error('Install lockfile dependencies with npm ci in the workspace');
  }
  const stateDir = git('rev-parse', '--path-format=absolute', '--git-path', 'zero-development').trim();
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const lock = join(stateDir, 'verify.lock');
  mkdirSync(lock);
  const stateFile = join(stateDir, 'latest.json');
  const started = performance.now();
  function fingerprint() {
    if (!existsSync(join(root, 'node_modules/.package-lock.json'))) return null;
    const environment = hashDevelopmentEnvironment(root);
    if (!environment) return null;
    const hash = createHash('sha256').update(environment).update(process.version).update(process.platform).update(process.arch);
    hash.update(git('rev-parse', 'HEAD')).update(git('diff', '--binary', 'HEAD', '--'));
    for (const file of splitPaths(git('ls-files', '-z', '--others', '--exclude-standard')).sort()) {
      // Symlink content cannot be fingerprinted safely through an untracked path.
      const path = join(root, file);
      if (!lstatSync(path).isFile()) return null;
      hash.update(JSON.stringify(file)).update(createHash('sha256').update(readFileSync(path)).digest());
    }
    return hash.update(readFileSync(join(root, 'node_modules/.package-lock.json'))).digest('hex');
  }
  const results = [];
  const completedTests = new Set();
  try {
    const key = fingerprint();
    let previous;
    try { previous = JSON.parse(readFileSync(stateFile, 'utf8')); } catch { /* start without cached tests */ }
    const cached = (mode === 'retry' || process.env.ZERO_DEV_REUSE === '1') && key && previous?.key === key && Array.isArray(previous.passedTests) ? previous.passedTests : [];
    function checkpoint() {
      if (key !== fingerprint()) throw new Error('Workspace changed during verification; rerun after agent writes finish');
      const summary = { plan, key, elapsedMs: Math.round(performance.now() - started), results,
        passedTests: [...new Set([...cached, ...results.filter(result => result.passed && (result.label.startsWith('tests/') || nativeTests.has(result.label))).map(result => result.label)])] };
      const temporary = join(stateDir, `.${basename(stateFile)}.${process.pid}`);
      writeFileSync(temporary, JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
      renameSync(temporary, stateFile);
      return summary;
    }
    for (const wave of waves) {
      const queue = [...new Set(wave)].filter(file => !completedTests.has(file));
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(workerLimit, availableParallelism(), queue.length) }, async () => {
        while (next < queue.length) {
          const file = queue[next++];
          if (cached.includes(file)) {
            console.log(`REUSE ${file}`);
            results.push({ label: file, ms: 0, passed: true, reused: true });
          } else {
            results.push(await run(process.execPath, hasTsx ? ['--import', 'tsx', file] : [file], file));
          }
          completedTests.add(file);
        }
      }));
      checkpoint();
      if (results.some(result => !result.passed)) break;
    }
    if ((plan.full || plan.waves.length) && results.every(result => result.passed)) {
      const lint = await run('npm', ['run', 'lint', '--', '--incremental', '--tsBuildInfoFile', join(stateDir, 'typescript.tsbuildinfo')], 'TypeScript');
      results.push(lint);
      if (lint.passed) results.push(await run('npm', ['run', 'build'], 'Production build'));
    }
    const summary = checkpoint();
    console.log(JSON.stringify({ elapsedMs: summary.elapsedMs, passed: results.filter(result => result.passed).length,
      failed: results.filter(result => !result.passed).length, reused: results.filter(result => result.reused).length }));
    process.exitCode = Number(results.some(result => !result.passed));
  } finally {
    rmdirSync(lock);
  }
}
