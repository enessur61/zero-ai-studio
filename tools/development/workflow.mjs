import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// A portable, read-only coordination interface. No provider calls or test-cache imports.
const root = fileURLToPath(new URL('../..', import.meta.url));
const git = (args, options = {}) => execFileSync('git', args, {
  cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  ...options,
});
const fail = message => { throw new Error(message); };
const head = () => git(['rev-parse', 'HEAD']).trim();
const sha = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const id = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,79}$/.test(value);
const pathOK = value => typeof value === 'string' && /^[\w./-]{1,240}$/.test(value) && !value.startsWith('/') && value.split('/').every(part => part && part !== '.' && part !== '..' && part !== '.git');
const bounded = (path, limit = 512 * 1024) => {
  if (statSync(path).size > limit) fail('Input exceeds limit');
  return JSON.parse(readFileSync(path, 'utf8'));
};
const emit = value => console.log(JSON.stringify(value));
const unique = values => [...new Set(values)];
const phases = ['initial', 'after-repair', 'repair'];
const statuses = ['passed', 'failed', 'unverified', 'not-matched', 'replay-rejected', 'applied', 'verified', 'not-verified'];
const categories = ['regression', 'typescript', 'dependency', 'execution', 'interrupted'];
const label = v => typeof v === 'string' && /^(?:tests\/[\w.-]{1,200}\.(?:ts|mjs)|tools\/development\/turbo\.test\.mjs|TypeScript|Production build)$/.test(v);
function portableEvents(history, base) {
  if (!Array.isArray(history) || history.length > 50) fail('Invalid recovery history');
  return history.filter(e => e?.head === base && sha(e.base) && phases.includes(e.phase) && statuses.includes(e.status)).map(e => {
    const out = { base: e.base, head: e.head, phase: e.phase, status: e.status };
    if (Array.isArray(e.failures)) out.failures = e.failures.filter(f => label(f?.label) && categories.includes(f.category)).slice(0, 100).map(f => ({ label: f.label, category: f.category }));
    for (const k of ['passed', 'reused', 'elapsedMs']) if (Number.isSafeInteger(e[k]) && e[k] >= 0) out[k] = e[k];
    if (sha(e.tree)) out.tree = e.tree;
    return out;
  });
}
const [mode, input, ...extra] = process.argv.slice(2);
if (!input || extra.length || !['dispatch', 'generate', 'memory', 'skills', 'qualify'].includes(mode)) fail('Use workflow.mjs dispatch|generate|memory|skills|qualify <json-file>');
const request = bounded(input);
const base = head();
if (request?.version !== 1 || request.base !== base) fail('Request requires exact current HEAD');

function registry() {
  const tasks = JSON.parse(git(['show', 'HEAD:tools/development/tasks.json'])).tasks;
  if (!Array.isArray(tasks) || !tasks.length || tasks.length > 200) fail('Invalid task registry');
  const map = new Map(), owners = new Set();
  for (const t of tasks) {
    if (!id(t.id) || map.has(t.id) || !Array.isArray(t.files) || !Array.isArray(t.tests) || !t.tests.length ||
        !Array.isArray(t.after ?? []) || ![...t.files, ...t.tests].every(pathOK) ||
        t.after?.some(dep => !id(dep)) || (t.priority !== undefined && !Number.isSafeInteger(t.priority))) fail('Invalid task registry');
    for (const p of t.files) { if (owners.has(p)) fail('Overlapping task ownership'); owners.add(p); }
    map.set(t.id, t);
  }
  const seen = new Set(), visiting = new Set();
  function visit(key) {
    if (visiting.has(key) || !map.has(key)) fail('Missing or cyclic task dependency');
    if (seen.has(key)) return;
    visiting.add(key); for (const dep of map.get(key).after ?? []) visit(dep);
    visiting.delete(key); seen.add(key);
  }
  for (const key of map.keys()) visit(key);
  return map;
}
function infos(paths, deferInvalid = false) {
  const wanted = new Set(paths);
  const files = new Map();
  if (!wanted.size) return files;
  // Git's long tree listing supplies the exact blob size with the object ID.
  // Metadata only; a dispatch window may defer validation until a task is visited.
  const listing = git(['--literal-pathspecs', 'ls-tree', '-l', '-z', base, '--', ...wanted]);
  for (const entry of listing.split('\0').filter(Boolean)) {
    const match = /^(100644|100755) blob ([a-f0-9]{40}|[a-f0-9]{64}) +(\d+)\t([^\0]+)$/.exec(entry);
    if (!match || !wanted.has(match[4]) || files.has(match[4])) {
      if (deferInvalid) continue;
      fail('Expected tracked regular file in requested paths');
    }
    const bytes = Number(match[3]);
    if (!Number.isSafeInteger(bytes) || bytes < 0) fail('Invalid blob size');
    files.set(match[4], { path: match[4], mode: match[1], blob: match[2], bytes });
  }
  if (!deferInvalid && files.size !== wanted.size) fail('Expected tracked regular file: ' + [...wanted].filter(path => !files.has(path)).join(', '));
  return files;
}
/** Read bounded, already validated blob IDs in one native Git process.
 * The length-framed output is binary: source bytes may contain newlines. */
function readBlobs(files) {
  if (files.length === 1) return [git(['cat-file', 'blob', files[0].blob], { encoding: 'buffer' })];
  const raw = git(['cat-file', '--batch'], {
    input: Buffer.from(files.map(file => file.blob + '\n').join('')), encoding: 'buffer', maxBuffer: 9 * 1024 * 1024,
  });
  let offset = 0;
  const sources = files.map(file => {
    const newline = raw.indexOf(10, offset);
    if (newline < 0 || raw.subarray(offset, newline).toString('ascii') !== `${file.blob} blob ${file.bytes}`) fail('Unexpected source blob response');
    const start = newline + 1, end = start + file.bytes;
    if (end >= raw.length || raw[end] !== 10) fail('Incomplete source blob response');
    offset = end + 1;
    return raw.subarray(start, end);
  });
  if (offset !== raw.length) fail('Unexpected trailing source blob data');
  return sources;
}

function ids(values, tasks) {
  if (!Array.isArray(values) || values.length !== unique(values).length || values.some(key => !tasks.has(key))) fail('Invalid task identifiers');
  return values;
}
if (mode === 'qualify') {
  const { qualifyComponents } = await import('./qualification.mjs');
  emit(qualifyComponents(root, request));
} else if (mode === 'dispatch') {
  const tasks = registry();
  const requested = ids(request.requested, tasks);
  const done = new Set(ids(request.completed ?? [], tasks));
  const running = new Set(ids(request.running ?? [], tasks));
  const slots = request.slots, budget = request.contextBytes;
  if (!Number.isInteger(slots) || slots < 0 || slots > 32 || !Number.isSafeInteger(budget) || budget < 0 || budget > 8 * 1024 * 1024) fail('Invalid capacity');
  const scope = new Set();
  function add(key) { if (scope.has(key)) return; scope.add(key); for (const dep of tasks.get(key).after ?? []) add(dep); }
  requested.forEach(add);
  for (const key of [...done, ...running]) {
    if (!scope.has(key) || (done.has(key) && running.has(key)) || (tasks.get(key).after ?? []).some(dep => !done.has(dep))) fail('Inconsistent completion or running state');
  }
  const pending = [...scope].filter(key => !done.has(key) && !running.has(key));
  // Imported observations influence ordering only; never grant completion, reuse or execution.
  const recent = new Set();
  if (request.memory !== undefined) {
    const memory = request.memory;
    if (memory?.version !== 1 || memory.base !== base) fail('Stale portable memory');
    const last = portableEvents(memory.events, base).filter(e => e.phase !== 'repair').at(-1);
    if (last?.status === 'failed') for (const f of last.failures ?? []) recent.add(f.label);
  }
  const urgent = key => Number(tasks.get(key).tests.some(test => recent.has(test)));
  const ready = pending.filter(key => (tasks.get(key).after ?? []).every(dep => done.has(dep)))
    .sort((a, b) => urgent(b) - urgent(a) || (tasks.get(a).priority ?? 100) - (tasks.get(b).priority ?? 100) || (a < b ? -1 : a > b ? 1 : 0));
  let used = 0;
  const assignments = [], deferred = [];
  const meta = new Map();
  const attempted = new Set();
  const taskPaths = key => unique([...tasks.get(key).files, ...tasks.get(key).tests]);
  for (const [index, key] of ready.entries()) {
    const task = tasks.get(key);
    if (assignments.length >= Math.max(0, slots - running.size)) { deferred.push({ id: key, reason: 'capacity' }); continue; }
    const paths = taskPaths(key);
    if (paths.some(path => !attempted.has(path))) {
      // Batch at most the free assignment slots. A budget rejection replenishes
      // the window on demand; tasks deferred by capacity are never validated.
      const remainingSlots = slots - running.size - assignments.length;
      const window = unique(ready.slice(index, index + remainingSlots).flatMap(taskPaths))
        .filter(path => !attempted.has(path));
      // Bound the command argument size even for unusual task registries.
      let batch = [], bytes = 0;
      const flush = () => {
        for (const [path, file] of infos(batch, true)) meta.set(path, file);
        batch.forEach(path => attempted.add(path));
        batch = []; bytes = 0;
      };
      for (const path of window) {
        if (bytes + Buffer.byteLength(path) + 1 > 64 * 1024) flush();
        batch.push(path); bytes += Buffer.byteLength(path) + 1;
      }
      if (batch.length) flush();
    }
    if (paths.some(path => !meta.has(path))) fail('Expected tracked regular file: ' + paths.filter(path => !meta.has(path)).join(', '));
    const files = paths.map(path => meta.get(path));
    // Each agent gets its own context: shared files still count once per assignment.
    const bytes = files.reduce((total, file) => total + file.bytes, 0);
    if (used + bytes > budget) { deferred.push({ id: key, reason: 'context-budget', bytes }); continue; }
    used += bytes;
    assignments.push({ id: key, writable: task.files, files, bytes });
  }
  emit({ version: 1, base, assignments, deferred, requested, completed: [...done], running: [...running], blocked: pending.filter(key => !ready.includes(key)).map(key => ({ id: key, waitingFor: (tasks.get(key).after ?? []).filter(dep => !done.has(dep)) })), contextBytes: used, availableSlots: Math.max(0, slots - running.size), actualAgentsStarted: 0, creditsMeasured: false });
} else if (mode === 'generate') {
  const tasks = registry();
  const owners = ids(request.owners, tasks);
  const allowed = new Set(owners.flatMap(key => tasks.get(key).files));
  if (!owners.length || !Array.isArray(request.edits) || !request.edits.length || request.edits.length > 32 || unique(request.edits.map(e => e?.path)).length !== request.edits.length) fail('Invalid edit recipe');
  for (const edit of request.edits) {
    if (!allowed.has(edit?.path) || !sha(edit.blob) || !Array.isArray(edit.replacements) || !edit.replacements.length || edit.replacements.length > 32) fail('Invalid edit scope');
  }
  const metadata = infos(request.edits.map(edit => edit.path));
  const files = request.edits.map(edit => {
    const file = metadata.get(edit.path);
    if (file.blob !== edit.blob || file.bytes > 256 * 1024) fail('Stale or oversized source blob');
    return file;
  });
  const sources = readBlobs(files);
  const dir = mkdtempSync(join(tmpdir(), 'zero-generate-'));
  try {
    const isolated = { env: { ...process.env, GIT_INDEX_FILE: join(dir, 'index') } };
    if (/[\r\n]/.test(dir)) fail('Invalid temporary directory');
    const paths = [];
    let singleText;
    for (const [index, edit] of request.edits.entries()) {
      let text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sources[index]);
      if (text.includes('\0')) fail('Binary edits are not supported');
      for (const r of edit.replacements) {
        if (typeof r?.find !== 'string' || !r.find.length || typeof r.replace !== 'string' || r.replace.includes('\0')) fail('Invalid replacement');
        const at = text.indexOf(r.find);
        if (at < 0 || text.indexOf(r.find, at + 1) >= 0) fail('Anchor must occur exactly once');
        text = text.slice(0, at) + r.replace + text.slice(at + r.find.length);
        if (Buffer.byteLength(text) > 256 * 1024) fail('Generated file exceeds limit');
      }
      if (files.length === 1) singleText = text;
      else {
        // Only private temporary files: no clean filters or worktree mutation.
        const path = join(dir, 'content-' + index);
        writeFileSync(path, text, { flag: 'wx', mode: 0o600 });
        paths.push(path);
      }
    }
    // A one-file recipe retains the original no-spool fast path.
    const blobs = files.length === 1
      ? [git(['hash-object', '-w', '--stdin'], { input: singleText }).trim()]
      : git(['hash-object', '-w', '--no-filters', '--stdin-paths'], { input: paths.join('\n') + '\n' }).trim().split('\n');
    if (blobs.length !== files.length || blobs.some(blob => !sha(blob))) fail('Unexpected generated blob response');
    if (blobs.some((blob, index) => blob === files[index].blob)) fail('Recipe did not change file');
    git(['read-tree', base], isolated);
    git(['update-index', '-z', '--index-info'], {
      ...isolated, input: files.map((file, index) => `${file.mode} ${blobs[index]}\t${file.path}\0`).join(''),
    });
    const patch = git(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '--full-index', '--binary', base, '--'], isolated);
    if (Buffer.byteLength(patch) > 48 * 1024) fail('Patch exceeds context budget');
    if (head() !== base) fail('HEAD changed during generation');
    emit({ base, owners, changed: request.edits.map(e => e.path).sort(), omitted: [], patch });
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else if (mode === 'skills') {
  // Progressive disclosure for the existing task registry. A reviewed local
  // catalog is reference data only; it cannot grant commands, model access,
  // completion, or test reuse. Never read uncommitted skill content.
  const tasks = registry();
  const requested = ids(request.requested, tasks);
  const purposes = ['implementation', 'debug', 'verification', 'benchmark', 'goal', 'browser', 'animation', 'skill-authoring'];
  const purpose = request.purpose ?? 'implementation';
  const budget = request.contextBytes;
  if (!requested.length || !purposes.includes(purpose) || !Number.isSafeInteger(budget) || budget < 0 || budget > 64 * 1024 ||
      (request.syntaxCheck !== undefined && typeof request.syntaxCheck !== 'boolean')) fail('Invalid skill context request');
  const catalogPath = 'tools/development/skillCatalog.json';
  const catalogFile = infos([catalogPath]).get(catalogPath);
  if (catalogFile.mode !== '100644' || catalogFile.bytes > 64 * 1024) fail('Invalid skill catalog file');
  const decode = bytes => {
    const value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (value.includes('\0')) fail('Binary skill content');
    return value;
  };
  const catalog = JSON.parse(decode(readBlobs([catalogFile])[0]));
  if (catalog?.version !== 1 || !Array.isArray(catalog.skills) || catalog.skills.length > 100) fail('Invalid skill catalog');
  const seenIds = new Set(), licensesByBlob = new Map();
  const selected = [];
  for (const skill of catalog.skills) {
    const source = skill?.source, license = skill?.license;
    if (!id(skill?.id) || seenIds.has(skill.id) || !pathOK(skill.path) || !skill.path.startsWith('docs/development/skills/') || !skill.path.endsWith('.md') || !sha(skill.blob) ||
        !source || typeof source.repository !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(source.repository) || !sha(source.commit) || !pathOK(source.path) || source.blob !== skill.blob ||
        !license || !['MIT', 'Apache-2.0'].includes(license.spdx) || !pathOK(license.path) || !license.path.startsWith('docs/licenses/') || !sha(license.blob) ||
        !Array.isArray(skill.tasks) || !skill.tasks.length || unique(skill.tasks).length !== skill.tasks.length ||
        (skill.tasks.includes('*') ? skill.tasks.length !== 1 : skill.tasks.some(key => !tasks.has(key))) ||
        !Array.isArray(skill.purposes) || !skill.purposes.length || unique(skill.purposes).length !== skill.purposes.length || skill.purposes.some(key => !purposes.includes(key))) fail('Invalid skill catalog entry');
    seenIds.add(skill.id);
    const licenseKey = `${license.spdx}:${license.blob}`;
    if (licensesByBlob.has(skill.blob) && licensesByBlob.get(skill.blob) !== licenseKey) fail('Conflicting skill license');
    licensesByBlob.set(skill.blob, licenseKey);
    if (skill.purposes.includes(purpose) && (skill.tasks.includes('*') || requested.some(key => skill.tasks.includes(key)))) selected.push(skill);
  }
  const meta = infos(selected.flatMap(skill => [skill.path, skill.license.path]));
  const checked = (path, blob) => {
    const file = meta.get(path);
    if (!file || file.mode !== '100644' || file.blob !== blob || file.bytes < 1 || file.bytes > 64 * 1024) fail('Skill or license pin mismatch');
    return file;
  };
  let used = 0;
  const chosen = [], deferred = [], deduplicated = [], seenBlobs = new Map();
  for (const skill of selected) {
    const file = checked(skill.path, skill.blob);
    checked(skill.license.path, skill.license.blob);
    if (seenBlobs.has(skill.blob)) { deduplicated.push({ id: skill.id, sameAs: seenBlobs.get(skill.blob) }); continue; }
    if (used + file.bytes > budget) { deferred.push({ id: skill.id, reason: 'context-budget', bytes: file.bytes }); continue; }
    seenBlobs.set(skill.blob, skill.id);
    used += file.bytes;
    chosen.push({ skill, file });
  }
  const contents = chosen.length ? readBlobs(chosen.map(entry => entry.file)) : [];
  const skills = chosen.map(({ skill, file }, index) => {
    if (contents[index].length !== file.bytes) fail('Skill content length mismatch');
    return { id: skill.id, path: file.path, blob: file.blob, bytes: file.bytes, source: skill.source, license: skill.license, text: decode(contents[index]) };
  });
  const syntaxChecked = [];
  if (request.syntaxCheck === true) {
    const targets = skills.filter(skill => skill.path.endsWith('/SKILL.md'));
    if (targets.length) {
      // Exact reviewed Codex validator; optional Python/PyYAML must already
      // exist. Execute the pinned Git object in a private temp directory,
      // never a working-tree script or an arbitrary script from the catalog.
      const scriptPath = 'tools/development/vendor/codex/quick_validate.py';
      const licensePath = 'docs/licenses/codex-skill-creator-APACHE-2.0.txt';
      const files = infos([scriptPath, licensePath]);
      const script = files.get(scriptPath), license = files.get(licensePath);
      if (script.mode !== '100644' || script.blob !== '0547b4041a5f58fa19892079a114a1df98286406' ||
          license.mode !== '100644' || license.blob !== 'd645695673349e3947e8e5ae42332d0ac3164cd7') fail('Unreviewed skill validator');
      const dir = mkdtempSync(join(tmpdir(), 'zero-skill-check-'));
      try {
        const scriptFile = join(dir, 'quick_validate.py');
        writeFileSync(scriptFile, readBlobs([script])[0], { flag: 'wx', mode: 0o600 });
        for (const skill of targets) {
          const skillDir = join(dir, skill.id);
          mkdirSync(skillDir, { mode: 0o700 });
          writeFileSync(join(skillDir, 'SKILL.md'), skill.text, { flag: 'wx', mode: 0o600 });
          try { execFileSync('python3', ['-I', '-B', scriptFile, skillDir], { cwd: dir, timeout: 5000, stdio: 'pipe' }); }
          catch { fail('Skill syntax check failed (requires existing Python3 and PyYAML): ' + skill.id); }
          syntaxChecked.push(skill.id);
        }
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }
  if (head() !== base) fail('HEAD changed during skill selection');
  emit({ version: 1, base, purpose, requested, skills, deferred, deduplicated, syntaxChecked, contextBytes: used,
    referenceOnly: true, permitsExecution: false, permitsTestReuse: false, actualAgentsStarted: 0, creditsMeasured: false });
} else {
  // Export only allowlisted metadata; do not export raw logs, source, cache keys or environment.
  const path = git(['rev-parse', '--path-format=absolute', '--git-path', 'zero-development/recovery-history.json']).trim();
  const history = bounded(path);
  const events = portableEvents(history, base);
  emit({ version: 1, base, events, evidence: 'local-reported', permitsTestReuse: false, permitsExecution: false });
}
