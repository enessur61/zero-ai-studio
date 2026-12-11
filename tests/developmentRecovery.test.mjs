import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A deterministic fixture for the existing runner's checkpoint protocol. Replay
// uses the real production script and real Git; no provider or npm install.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-recovery-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'repo');
  mkdirSync(join(root, 'tools/development'), { recursive: true });
  mkdirSync(join(root, 'tests'));
  const put = (file, value) => writeFileSync(join(root, file), value);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  for (const name of ['recover.mjs', 'replay.mjs']) copyFileSync(new URL('../tools/development/' + name, import.meta.url), join(root, 'tools/development', name));
  put('tools/development/tasks.json', JSON.stringify({ tasks: [{ id: 'a', files: ['a.mjs'] }] }));
  put('tests/a.test.mjs', "import assert from 'node:assert/strict'; import { value } from '../a.mjs'; assert.equal(value, 1);\n");
  put('tools/development/turbo.mjs', `import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const base = process.argv[3];
if (process.env.FIXTURE_NO_CHECKPOINT) process.exit(1);
const dir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-path', 'zero-development'], { encoding: 'utf8' }).trim();
mkdirSync(dir, { recursive: true });
const result = spawnSync(process.execPath, ['tests/a.test.mjs'], { encoding: 'utf8' });
const passed = result.status === 0;
const results = process.env.FIXTURE_SKIP_FIXED && passed ? [] : [{ label: 'tests/a.test.mjs', passed, ...(!passed && { failure: 'regression' }) }];
writeFileSync(join(dir, 'tmp.json'), JSON.stringify({ plan: { base }, results }));
renameSync(join(dir, 'tmp.json'), join(dir, 'latest.json'));
process.exitCode = Number(!passed);
`);
  git('init', '-q'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  put('a.mjs', 'export const value = 1; // original\n'); git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  put('a.mjs', 'export const value = 2;\n'); git('commit', '-qam', 'regression');
  const head = git('rev-parse', 'HEAD');
  put('a.mjs', 'export const value = 1;\n'); git('add', 'a.mjs');
  const patch = execFileSync('git', ['--literal-pathspecs', 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '--full-index', '--binary', head, '--'], { cwd: root, encoding: 'utf8' });
  const tree = git('write-tree'); git('reset', '--hard', head);
  const manifest = { version: 1, failure: { label: 'tests/a.test.mjs', category: 'regression' }, packet: { base: head, owner: 'a', changed: ['a.mjs'], omitted: [], patch } };
  const state = join(root, '.git/zero-development');
  const history = () => JSON.parse(readFileSync(join(state, 'recovery-history.json'), 'utf8'));
  function run(repair, env = {}) {
    const path = join(dir, 'manifest.json');
    if (repair) writeFileSync(path, JSON.stringify(repair));
    return spawnSync(process.execPath, ['tools/development/recover.mjs', base, ...(repair ? ['--repair', path] : [])], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
  }
  return { git, put, run, manifest, tree, history, state, root };
}

test('diagnoses a real failing assertion, persists history, replays a reviewed fix, and verifies the repaired test', t => {
  const f = fixture(t);
  let r = f.run(); assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /"recovery":"diagnosed"/);
  assert.equal(f.history()[0].failures[0].category, 'regression');
  r = f.run(f.manifest); assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /"recovery":"verified"/);
  assert.equal(f.git('write-tree'), f.tree);
  assert.deepEqual(f.history().map(e => e.status), ['failed', 'failed', 'applied', 'passed', 'verified']);
  assert.equal(JSON.stringify(f.history()).includes('export const'), false);
});

test('wrong failure, dirty checkout, wrong HEAD and stale checkpoint cannot authorize a repair', t => {
  const f = fixture(t);
  let r = f.run({ ...f.manifest, failure: { label: 'TypeScript', category: 'typescript' } });
  assert.equal(r.status, 1); assert.match(r.stdout, /"recovery":"blocked"/);
  r = f.run(f.manifest, { FIXTURE_NO_CHECKPOINT: '1' });
  assert.equal(r.status, 1); assert.match(r.stderr, /No fresh completed verification checkpoint/);
  r = f.run({ ...f.manifest, packet: { ...f.manifest.packet, base: 'bad' } });
  assert.equal(r.status, 1); assert.match(r.stderr, /stale HEAD/);
  assert.equal(f.git('status', '--porcelain'), '');
  f.put('a.mjs', 'user work\n'); r = f.run(f.manifest); assert.equal(r.status, 1);
  assert.equal(readFileSync(join(f.root, 'a.mjs'), 'utf8'), 'user work\n');
});

test('bounded persistent memory and a still-failing repair do not trigger repeated patch attempts', t => {
  const f = fixture(t);
  assert.equal(f.run().status, 1);
  writeFileSync(join(f.state, 'recovery-history.json'), JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ index: i }))));
  f.put('a.mjs', 'export const value = 3;\n');
  f.git('add', 'a.mjs');
  const patch = execFileSync('git', ['diff', '--cached', '--full-index', '--binary', 'HEAD', '--'], { cwd: f.root, encoding: 'utf8' });
  f.git('reset', '--hard', 'HEAD');
  const r = f.run({ ...f.manifest, packet: { ...f.manifest.packet, patch } });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /"recovery":"not-verified"/);
  const h = f.history(); assert.equal(h.length, 50);
  assert.deepEqual(h.slice(-4).map(e => e.status), ['failed', 'applied', 'failed', 'not-verified']);
});

test('a successful runner exit without fresh execution of the repaired check is not repair verification', t => {
  const f = fixture(t);
  const r = f.run(f.manifest, { FIXTURE_SKIP_FIXED: '1' });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /"recovery":"not-verified"/);
  assert.equal(f.history().at(-1).status, 'not-verified');
});
