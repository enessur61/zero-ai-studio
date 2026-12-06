import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// One local entry point, with an explicit review boundary between prepare and apply.
const root = fileURLToPath(new URL('../..', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const fail = message => { throw new Error(message); };
const head = () => git('rev-parse', 'HEAD').trim();
const base = head();
const digest = value => createHash('sha256').update(value).digest('hex');
const [mode, input, approved, ...extra] = process.argv.slice(2);
if (!input || extra.length || !['prepare', 'apply', 'repair'].includes(mode) ||
    (mode === 'prepare' ? approved !== undefined : !/^[a-f0-9]{64}$/.test(approved ?? ''))) {
  fail('Use integrate.mjs prepare <request.json> or apply|repair <reviewed-file.json> <sha256>');
}
if (statSync(input).size > 512 * 1024) fail('Integration input exceeds limit');
const raw = readFileSync(input);
if (mode !== 'prepare' && digest(raw) !== approved) fail('Reviewed file digest mismatch');
const request = JSON.parse(raw);
if (request?.version !== 1 || request.base !== base) fail('Integration requires exact HEAD');
const state = git('rev-parse', '--path-format=absolute', '--git-path', 'zero-development').trim();
const dir = mkdtempSync(join(tmpdir(), 'zero-integrate-'));
const started = performance.now();
const steps = [];
const write = (name, value) => {
  const path = join(dir, name); writeFileSync(path, JSON.stringify(value), { mode: 0o600 }); return path;
};
function call(name, args, allowFailure = false) {
  const start = performance.now();
  const result = spawnSync(process.execPath, ['tools/development/' + name + '.mjs', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  steps.push({ name, mode: args[0], elapsedMs: Math.round(performance.now() - start), exit: result.status });
  if (result.error) throw result.error;
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0 && !(allowFailure && result.status === 1)) fail(name + ' failed');
  // recover prints runner output followed by a single JSON outcome line.
  const output = name === 'recover' ? result.stdout.trim().split('\n').at(-1) : result.stdout;
  return { status: result.status, value: JSON.parse(output) };
}
const clean = () => !git('status', '--porcelain=v1', '-z', '--untracked-files=all');
const currentTree = () => git('write-tree').trim();
const paths = value => JSON.stringify([...value].sort());
const memory = () => existsSync(join(state, 'recovery-history.json')) ?
  call('workflow', ['memory', write('memory-request.json', { version: 1, base })]).value : undefined;
function planFor(packet) {
  const owners = packet.owners ?? [packet.owner];
  if (!Array.isArray(owners) || !owners.length || owners.some(id => typeof id !== 'string')) fail('Invalid integration owners');
  const actual = call('turbo', ['context', base, owners.join(',')]).value;
  if (actual.patch !== packet.patch || actual.reason || actual.outsideTask.length || actual.missingTests.length ||
      paths(actual.changed) !== paths(packet.changed)) fail('Applied changes do not match complete task context');
  const plan = call('turbo', ['plan', base]).value;
  if (plan.full || !plan.waves.length || paths(plan.files) !== paths(packet.changed)) fail('Integration requires an owned nonempty verification plan');
  return { plan, tests: actual.tests };
}
function verifyTree(tree) {
  if (head() !== base || currentTree() !== tree || git('diff', '--name-only', '-z', '--') ||
      git('ls-files', '-z', '--others', '--exclude-standard')) fail('Workspace changed during integration');
}
const emit = value => console.log(JSON.stringify({ ...value, steps, elapsedMs: Math.round(performance.now() - started), creditsMeasured: false, actualAgentsStarted: 0 }));
try {
  if (existsSync(join(state, 'verify.lock')) || existsSync(join(state, 'recovery.lock'))) fail('Existing verification or recovery is active');
  if (mode === 'prepare') {
    if (!clean()) fail('Prepare requires a clean isolated checkout');
    if (!request.dispatch || Boolean(request.recipe) === Boolean(request.packet)) fail('Prepare requires dispatch and exactly one recipe or context packet');
    const observations = memory();
    const dispatch = call('workflow', ['dispatch', write('dispatch.json', { ...request.dispatch, version: 1, base,
      ...(request.dispatch.memory === undefined && observations ? { memory: observations } : {}) })]).value;
    const ready = new Set(dispatch.assignments.map(a => a.id));
    const source = request.recipe ?? request.packet;
    const owners = source.owners ?? [source.owner];
    if (!Array.isArray(owners) || !owners.length || owners.some(id => !ready.has(id))) fail('Packet owners are not assigned in this wave');
    // Never let a packet modify the tools that execute the reviewed packet.
    const edited = request.recipe ? source.edits?.map(e => e?.path) : source.changed;
    if (!Array.isArray(edited) || edited.some(path => typeof path !== 'string' || path.startsWith('tools/development/') || path === 'package.json' || path === 'package-lock.json')) fail('Execution-control edits require separate review and verification');
    const packet = request.recipe ? call('workflow', ['generate', write('recipe.json', { ...source, version: 1, base })]).value : source;
    const verified = call('replay', [write('packet.json', packet)]).value;
    if (verified.status !== 'verified' || !clean() || head() !== base) fail('Preparation was not read-only');
    const review = { version: 1, base, packet, tree: verified.tree };
    // The exact JSON review bytes are emitted separately; the caller reviews and saves them.
    const reviewJson = JSON.stringify(review);
    emit({ status: 'awaiting-review', dispatch, reviewJson, reviewSha256: digest(reviewJson), testsVerified: false });
  } else if (mode === 'apply') {
    const packet = request.packet;
    if (packet?.base !== base || typeof request.tree !== 'string' || !/^[a-f0-9]{40,64}$/.test(request.tree) ||
        !Array.isArray(packet.changed) || packet.changed.some(path => typeof path !== 'string' || path.startsWith('tools/development/') || path === 'package.json' || path === 'package-lock.json')) fail('Invalid reviewed packet');
    const packetPath = write('packet.json', packet);
    // Replay validates the reviewed tree in its isolated index before applying.
    // Avoid a second identical read-tree/apply/diff verification process.
    const applied = call('replay', [packetPath, '--apply', '--expect-tree', request.tree]).value;
    if (!['applied', 'already-applied'].includes(applied.status) || applied.tree !== request.tree) fail('Unexpected replay result');
    verifyTree(request.tree);
    const { plan, tests } = planFor(packet);
    const result = call('recover', [base], true);
    verifyTree(request.tree);
    const success = result.status === 0 && result.value.recovery === 'not-needed';
    emit({ status: success ? 'verified' : 'failed', base, tree: request.tree, replay: applied.status, plan, tests, recovery: result.value, memory: memory(), testsVerified: success });
    process.exitCode = Number(!success);
  } else {
    // Recovery still requires a committed regression and reviewed exact repair.
    const manifest = request.manifest;
    if (manifest?.packet?.base !== base || !Array.isArray(manifest.packet.changed) ||
        manifest.packet.changed.some(path => typeof path !== 'string' || path.startsWith('tools/development/') || path === 'package.json' || path === 'package-lock.json')) fail('Invalid repair packet');
    const verifyBase = request.verificationBase;
    if (typeof verifyBase !== 'string' || !/^[a-f0-9]{40,64}$/.test(verifyBase) || verifyBase === base) fail('Repair requires an explicit earlier verification base');
    git('merge-base', '--is-ancestor', verifyBase, base);
    const check = call('replay', [write('packet.json', manifest.packet)]).value;
    if (check.tree !== request.tree) fail('Reviewed repair tree mismatch');
    const result = call('recover', [verifyBase, '--repair', write('repair.json', manifest)], true);
    const success = result.status === 0 && result.value.recovery === 'verified';
    if (success) verifyTree(request.tree);
    emit({ status: success ? 'verified' : 'not-verified', base, recovery: result.value, memory: memory(), testsVerified: success });
    process.exitCode = Number(!success);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
