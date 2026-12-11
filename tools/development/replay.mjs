import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Consume a TURBO context packet without reconstructing code or executing tests.
// First verify in an isolated index; only explicit --apply may stage local edits.
const root = fileURLToPath(new URL('../..', import.meta.url));
const [file, flag, treeFlag, expectedTree, ...rest] = process.argv.slice(2);
const apply = flag === '--apply';
if (!file || rest.length || (flag !== undefined && !apply) ||
    (treeFlag !== undefined && (!apply || treeFlag !== '--expect-tree' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(expectedTree ?? '')))) {
  throw new Error('Use replay.mjs <context.json> [--apply [--expect-tree <sha>]]');
}
const git = (args, options = {}) => execFileSync('git', args, {
  cwd: root, encoding: 'utf8', maxBuffer: 1024 * 1024, ...options,
});
const split = value => value.split('\0').filter(Boolean);

// Adapted integration of HyperFrames scripts/check-symlinks.mjs at
// f5b57c46a5a8514ab4d3a26066c535a6865afd0e. Copyright 2026 HeyGen, Inc.
// SPDX-License-Identifier: Apache-2.0 (the function below).
// License: docs/licenses/hyperframes-APACHE-2.0.txt.
// ZERO scopes the check to changed paths in the isolated index, with no exceptions.
/** Paths of `git ls-files -s -z` entries with the symlink mode (120000). */
function symlinkPaths(stagedListing) {
  return stagedListing
    .split("\0")
    .filter(Boolean)
    .filter((entry) => entry.startsWith("120000 "))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1));
}

const fail = message => { throw new Error(message); };
if (statSync(file).size > 512 * 1024) fail('Context packet exceeds size limit');
const packet = JSON.parse(readFileSync(file, 'utf8'));
const head = () => git(['rev-parse', 'HEAD']).trim();
const base = head();
if (packet.base !== base) fail('Context base does not match HEAD');
if (typeof packet.patch !== 'string' || Buffer.byteLength(packet.patch) > 48 * 1024 ||
    packet.reason || !Array.isArray(packet.omitted) || packet.omitted.length) fail('Incomplete context patch');
const owners = packet.owners ?? [packet.owner];
const tasks = JSON.parse(git(['show', 'HEAD:tools/development/tasks.json'])).tasks;
const selected = new Set(owners);
if (!Array.isArray(owners) || !owners.length || selected.size !== owners.length ||
    owners.some(id => !tasks.some(task => task.id === id))) fail('Invalid context owners');
const allowed = new Set(tasks.filter(task => selected.has(task.id)).flatMap(task => task.files));
if (!Array.isArray(packet.changed) || !packet.changed.length ||
    new Set(packet.changed).size !== packet.changed.length ||
    packet.changed.some(path => typeof path !== 'string' || !allowed.has(path))) fail('Invalid context scope');
const paths = JSON.stringify([...packet.changed].sort());
const diff = ['--literal-pathspecs', 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color',
  '--no-renames', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '--full-index', '--binary', base, '--'];
const names = ['diff', '--cached', '--name-only', '--no-renames', '-z', base, '--'];
const matches = options => JSON.stringify(split(git(names, options)).sort()) === paths &&
  git(diff, options) === packet.patch;
const cleanUnstaged = () => !git(['diff', '--name-only', '-z', '--']) &&
  !git(['ls-files', '-z', '--others', '--exclude-standard']);
const clean = () => !git(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
const patch = { input: packet.patch };
const applyArgs = ['-c', 'apply.ignoreWhitespace=no', 'apply', '--whitespace=nowarn'];
const dir = mkdtempSync(join(tmpdir(), 'zero-replay-'));
try {
  const isolated = { env: { ...process.env, GIT_INDEX_FILE: join(dir, 'index') } };
  git(['read-tree', base], isolated);
  git([...applyArgs, '--cached', '-'], { ...isolated, ...patch });
  if (!matches(isolated)) fail('Patch scope or full-index Git diff mismatch');
  const stagedListing = git(['--literal-pathspecs', 'ls-files', '-s', '-z', '--', ...packet.changed], isolated);
  if (symlinkPaths(stagedListing).length) fail('Symbolic links are not allowed in replay');
  const tree = git(['write-tree'], isolated).trim();
  if (expectedTree !== undefined && tree !== expectedTree) fail('Reviewed tree mismatch');
  if (head() !== base) fail('HEAD changed during replay');
  let status = 'verified';
  if (apply) {
    if (cleanUnstaged() && matches({})) status = 'already-applied';
    else {
      if (!clean()) fail('Refusing to overwrite local changes');
      git([...applyArgs, '--index', '--check', '-'], patch);
      if (head() !== base || !clean()) fail('Workspace changed during preflight');
      git([...applyArgs, '--index', '-'], patch);
      if (head() !== base || !cleanUnstaged() || !matches({})) fail('Replay changed unexpectedly; inspect local index');
      status = 'applied';
    }
  }
  console.log(JSON.stringify({ status, base, tree, changed: packet.changed, testsVerified: false }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
