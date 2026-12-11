import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Local-only bounded recovery. A reviewed repair is supplied explicitly, never generated here.
const root = fileURLToPath(new URL('../..', import.meta.url));
const [baseRef, flag, manifestPath, ...extra] = process.argv.slice(2);
if (!baseRef || extra.length || (flag !== undefined && (flag !== '--repair' || !manifestPath))) {
  throw new Error('Use recover.mjs <verification-base> [--repair <reviewed-manifest.json>]');
}
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const base = git('rev-parse', '--verify', '--end-of-options', baseRef + '^{commit}');
const head = () => git('rev-parse', 'HEAD');
const initialHead = head();
const clean = () => !git('status', '--porcelain=v1', '--untracked-files=all');
const sha = value => typeof value === 'string' && /^[a-f0-9]{40,64}$/.test(value);
const label = value => typeof value === 'string' && /^(?:tests\/[\w.-]+\.(?:ts|mjs)|tools\/development\/turbo\.test\.mjs|TypeScript|Production build)$/.test(value);
const categories = new Set(['regression', 'typescript', 'dependency', 'execution', 'interrupted']);
const readBounded = (path, limit) => {
  if (statSync(path).size > limit) throw new Error('Recovery input exceeds size limit');
  return JSON.parse(readFileSync(path, 'utf8'));
};
let manifest;
if (flag === '--repair') {
  manifest = readBounded(manifestPath, 512 * 1024);
  if (manifest?.version !== 1 || manifest?.packet?.base !== initialHead ||
      !label(manifest?.failure?.label) || !['regression', 'typescript'].includes(manifest?.failure?.category) ||
      typeof manifest.packet.patch !== 'string' || Buffer.byteLength(manifest.packet.patch) > 48 * 1024) {
    throw new Error('Invalid reviewed repair manifest or stale HEAD');
  }
  if (!clean()) throw new Error('Repair requires an isolated clean checkout');
}
const state = git('rev-parse', '--path-format=absolute', '--git-path', 'zero-development');
mkdirSync(state, { recursive: true, mode: 0o700 });
const lock = join(state, 'recovery.lock');
mkdirSync(lock);
const latest = join(state, 'latest.json');
const historyPath = join(state, 'recovery-history.json');
const identity = path => existsSync(path) ? (() => { const s = statSync(path, { bigint: true }); return `${s.dev}:${s.ino}:${s.mtimeNs}:${s.size}`; })() : null;
let temp;
try {
  const history = existsSync(historyPath) ? readBounded(historyPath, 512 * 1024) : [];
  if (!Array.isArray(history) || history.length > 50) throw new Error('Invalid recovery history');
  const save = entry => {
    history.push({ at: new Date().toISOString(), base, head: initialHead, ...entry });
    const path = join(state, `.recovery-history.${process.pid}.json`);
    writeFileSync(path, JSON.stringify(history.slice(-50), null, 2) + '\n', { mode: 0o600 });
    renameSync(path, historyPath);
  };
  const verify = phase => {
    if (head() !== initialHead || existsSync(join(state, 'verify.lock'))) throw new Error('Verification workspace is not available');
    const before = identity(latest);
    const start = performance.now();
    const child = spawnSync(process.execPath, ['tools/development/turbo.mjs', 'retry', base, ...(phase === 'after-repair' ? [initialHead] : [])], { cwd: root, stdio: 'inherit' });
    if (child.error) throw child.error;
    if (head() !== initialHead || existsSync(join(state, 'verify.lock')) || identity(latest) === before || ![0, 1].includes(child.status)) {
      save({ phase, status: 'unverified', elapsedMs: Math.round(performance.now() - start) });
      throw new Error('No fresh completed verification checkpoint; repair blocked');
    }
    const checkpoint = readBounded(latest, 2 * 1024 * 1024);
    const results = checkpoint?.results;
    if (checkpoint?.plan?.base !== base || !Array.isArray(results) || results.length > 2000 || results.some(r => !label(r.label) || typeof r.passed !== 'boolean' || (!r.passed && !categories.has(r.failure)))) {
      throw new Error('Invalid verification checkpoint');
    }
    const failures = results.filter(r => !r.passed).map(r => ({ label: r.label, category: r.failure }));
    if ((child.status === 0) !== (failures.length === 0)) throw new Error('Verification exit/checkpoint mismatch');
    save({ phase, status: child.status === 0 ? 'passed' : 'failed', failures,
      passed: results.filter(r => r.passed).length, reused: results.filter(r => r.reused === true).length,
      elapsedMs: Math.round(performance.now() - start) });
    return { status: child.status, results, failures };
  };
  const first = verify('initial');
  process.exitCode = first.status;
  if (first.status === 0 || !manifest) {
    console.log(JSON.stringify({ recovery: first.status === 0 ? 'not-needed' : 'diagnosed', failures: first.failures }));
  } else if (first.failures.length !== 1 || first.failures[0].label !== manifest.failure.label || first.failures[0].category !== manifest.failure.category || !clean()) {
    save({ phase: 'repair', status: 'not-matched' });
    console.log(JSON.stringify({ recovery: 'blocked', failures: first.failures }));
  } else {
    temp = mkdtempSync(join(tmpdir(), 'zero-recover-'));
    const packetPath = join(temp, 'packet.json');
    writeFileSync(packetPath, JSON.stringify(manifest.packet), { mode: 0o600 });
    const replay = spawnSync(process.execPath, ['tools/development/replay.mjs', packetPath, '--apply'], { cwd: root, encoding: 'utf8', maxBuffer: 1024 * 1024 });
    if (replay.status !== 0 || replay.error) {
      save({ phase: 'repair', status: 'replay-rejected' });
      if (replay.stderr) console.error(replay.stderr);
      throw new Error('Reviewed repair replay failed');
    }
    const result = JSON.parse(replay.stdout);
    if (result.status !== 'applied' || result.base !== initialHead || !sha(result.tree)) throw new Error('Unexpected repair replay result');
    save({ phase: 'repair', status: 'applied', tree: result.tree });
    const second = verify('after-repair');
    const confirmed = second.status === 0 && second.results.some(r => r.label === manifest.failure.label && r.passed && !r.reused);
    save({ phase: 'repair', status: confirmed ? 'verified' : 'not-verified', tree: result.tree });
    process.exitCode = confirmed ? 0 : 1;
    console.log(JSON.stringify({ recovery: confirmed ? 'verified' : 'not-verified', tree: result.tree, failures: second.failures }));
  }
} finally {
  if (temp) rmSync(temp, { recursive: true, force: true });
  rmdirSync(lock);
}
