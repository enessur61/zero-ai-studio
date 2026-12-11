import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { availableParallelism, constants } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { hashDevelopmentEnvironment } from './cacheInputs.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const gitStdio = ['ignore', 'pipe', 'pipe'];
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: gitStdio, maxBuffer: 32 * 1024 * 1024 });
const [mode = 'plan', base = 'HEAD', owner] = process.argv.slice(2);
const fullVerification = process.env.ZERO_DEV_FULL === '1';
const workerOverride = process.env.ZERO_DEV_WORKERS;
const workerLimit = workerOverride === undefined ? availableParallelism() : Number(workerOverride);
if (!Number.isSafeInteger(workerLimit) || workerLimit < 1) {
  throw new Error('ZERO_DEV_WORKERS must be a positive integer');
}

const MiB = 1024 ** 2;
function workerCapacity() {
  const available = process.availableMemory?.();
  // Reserve space for the host and budget a separate Node process per check.
  const memorySlots = available > 0 ? Math.max(1, Math.floor((available - 768 * MiB) / (512 * MiB))) : 1;
  return Math.min(workerLimit, availableParallelism(), memorySlots);
}

function childEnvironment() {
  const env = { ...process.env };
  delete env.ZERO_DEV_FULL;
  delete env.ZERO_DEV_WORKERS;
  delete env.ZERO_DEV_REUSE;
  delete env.NODE_TEST_CONTEXT;
  return env;
}

const tasks = JSON.parse(readFileSync(join(root, 'tools/development/tasks.json'), 'utf8')).tasks;
const jobs = new Map(tasks.map(task => [task.id, task]));
const fileOwners = new Map();
const nativeTests = new Set([
  'tests/developmentReplay.test.mjs', 'tests/developmentRecovery.test.mjs', 'tests/developmentWorkflow.test.mjs',
  'tests/developmentQualification.test.mjs', 'tests/developmentSourceTransfer.test.mjs',
  'tests/developmentIntegration.test.mjs', 'tools/development/turbo.test.mjs',
]);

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
      const diff = tracked.length ? execFileSync('git', ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '--full-index', '--binary', baseSha, '--', ...tracked], { cwd: root, encoding: 'utf8', stdio: gitStdio, maxBuffer: limit }) : '';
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

function applicationTestCommands(full) {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const commands = new Map();
  const configured = scripts?.test?.replace('npm run test:video-studio-dom', scripts['test:video-studio-dom']);
  if (!configured && !full) return commands;
  for (const command of (configured ?? '').split(' && ')) {
    const match = /^(tsx|node --import tsx(?: --test)?|node --test) (.+)$/.exec(command.trim());
    const files = match?.[2].split(' ') ?? [];
    if (!match || files.some(file => !/^tests\/[\w.-]+\.(?:mjs|ts)$/.test(file)) || (files.length > 1 && !match[1].endsWith('--test'))) {
      if (full) throw new Error('The package test command changed; use npm test and update the local runner');
      continue;
    }
    const launcher = match[1];
    const flags = launcher === 'node --test' ? ['--test'] : ['--import', 'tsx'];
    if (launcher === 'node --import tsx --test') flags.push('--test');
    for (const file of files) {
      const previous = commands.get(file);
      if (previous && previous.join(' ') !== flags.join(' ')) throw new Error(`Conflicting test launchers for ${file}`);
      commands.set(file, flags);
    }
  }
  return commands;
}

function run(binary, args, label) {
  return new Promise(resolve => {
    const start = performance.now();
    const child = spawn(binary, args, { cwd: root, env: childEnvironment(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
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
  const commands = applicationTestCommands(plan.full);
  const waves = plan.full ? [[...commands.keys(), ...tasks.flatMap(task => task.tests)]]
    : plan.waves.map(wave => wave.flatMap(id => jobs.get(id).tests));
  const flagsFor = file => commands.get(file) ?? (nativeTests.has(file) ? [] : ['--import', 'tsx']);
  if (waves.some(wave => wave.some(file => flagsFor(file).includes('tsx'))) && !existsSync(join(root, 'node_modules/tsx/package.json'))) {
    throw new Error('Install lockfile dependencies with npm ci in the workspace');
  }
  const stateDir = git('rev-parse', '--path-format=absolute', '--git-path', 'zero-development').trim();
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const lock = join(stateDir, 'verify.lock');
  mkdirSync(lock);
  const stateFile = join(stateDir, 'latest.json');
  const started = performance.now();
  let interruption;
  const stop = signal => {
    if (interruption) return;
    interruption = signal;
    console.error(`Verification interrupted by ${signal}. Waiting for active checks before saving the checkpoint.`);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  function fingerprint() {
    if (!existsSync(join(root, 'node_modules/.package-lock.json'))) return null;
    const environment = hashDevelopmentEnvironment(root, childEnvironment());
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
    // Timings are scheduling hints only. They never authorize cache reuse.
    const timings = new Map(Object.entries(previous?.testDurationsMs ?? {}).filter(
      ([, ms]) => typeof ms === 'number' && Number.isFinite(ms) && ms > 0 && ms <= 120_000,
    ));
    for (const result of Array.isArray(previous?.results) ? previous.results : []) {
      if (result?.passed && !result.reused && typeof result.label === 'string' &&
          Number.isFinite(result.ms) && result.ms > 0 && result.ms <= 120_000) {
        timings.set(result.label, result.ms);
      }
    }
    const cached = new Set((mode === 'retry' || process.env.ZERO_DEV_REUSE === '1') && key && previous?.key === key && Array.isArray(previous.passedTests) ? previous.passedTests : []);
    function checkpoint() {
      if (key !== fingerprint()) throw new Error('Workspace changed during verification; rerun after agent writes finish');
      const summary = { plan, key, elapsedMs: Math.round(performance.now() - started), results,
        ...(interruption && { interruption }),
        testDurationsMs: Object.fromEntries([...timings].slice(-1024)),
        passedTests: [...new Set([...cached, ...results.filter(result => result.passed && (result.label.startsWith('tests/') || nativeTests.has(result.label))).map(result => result.label)])] };
      const temporary = join(stateDir, `.${basename(stateFile)}.${process.pid}`);
      writeFileSync(temporary, JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
      renameSync(temporary, stateFile);
      return summary;
    }
    for (const wave of waves) {
      const queue = [...new Set(wave)].filter(file => !completedTests.has(file));
      if (queue.length === 0) continue;
      const capacity = Math.min(workerCapacity(), queue.length);
      // Start known long checks early within the existing dependency wave.
      if (capacity > 1) queue.sort((a, b) => (timings.get(b) ?? 0) - (timings.get(a) ?? 0));
      let next = 0;
      let executed = false;
      await Promise.all(Array.from({ length: capacity }, async () => {
        while (!interruption && next < queue.length) {
          const file = queue[next++];
          if (cached.has(file)) {
            console.log(`REUSE ${file}`);
            results.push({ label: file, ms: 0, passed: true, reused: true });
          } else {
            executed = true;
            const result = await run(process.execPath, [...flagsFor(file), file], file);
            results.push(result);
            if (result.passed && result.ms > 0 && result.ms <= 120_000) timings.set(file, result.ms);
          }
          completedTests.add(file);
        }
      }));
      if (interruption) break;
      if (executed) checkpoint();
      if (results.some(result => !result.passed)) break;
    }
    if (!interruption && (plan.full || plan.waves.length) && results.every(result => result.passed)) {
      const lint = () => run('npm', ['run', 'lint', '--', '--incremental', '--tsBuildInfoFile', join(stateDir, 'typescript.tsbuildinfo')], 'TypeScript');
      const build = () => run('npm', ['run', 'build'], 'Production build');
      // TypeScript writes its incremental cache under Git; Vite emits to dist.
      if (workerCapacity() >= 2 && process.availableMemory() >= 2048 * MiB) {
        results.push(...await Promise.all([lint(), build()]));
      } else {
        const types = await lint();
        results.push(types);
        if (types.passed && !interruption) results.push(await build());
      }
    }
    const summary = checkpoint();
    console.log(JSON.stringify({ elapsedMs: summary.elapsedMs, passed: results.filter(result => result.passed).length,
      failed: results.filter(result => !result.passed).length, reused: results.filter(result => result.reused).length,
      ...(interruption && { interruption }) }));
    process.exitCode = interruption ? 128 + constants.signals[interruption] : Number(results.some(result => !result.passed));
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    rmdirSync(lock);
  }
}
