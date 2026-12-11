import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const validPath = p => typeof p === 'string' && /^[\w./-]{1,240}$/.test(p) && p.split('/').every(s => s && !['.', '..', '.git'].includes(s));
const validSha = s => typeof s === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s);
const licenses = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC']);
const validId = s => typeof s === 'string' && /^[a-z][a-z0-9-]{0,79}$/.test(s);
const validPackage = s => typeof s === 'string' && /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]{0,100}$/.test(s);

/** Offline preliminary qualification only. No imports, installations, execution or approval. */
export function qualifyComponents(root, request) {
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const head = () => git(['rev-parse', 'HEAD']).trim();
  const base = head();
  if (request?.version !== 1 || request.base !== base || !Array.isArray(request.candidates) || request.candidates.length < 1 || request.candidates.length > 100 ||
      (request.checkpoint !== undefined && typeof request.checkpoint !== 'boolean')) throw new Error('Invalid qualification request');
  const ids = new Set(), paths = new Set(['package.json', 'package-lock.json']);
  for (const c of request.candidates) {
    if (!validId(c?.id) || ids.has(c.id) || !validPath(c.path) || !validSha(c.blob) || !validPath(c.license?.path) || !validSha(c.license?.blob) ||
        typeof c.license.spdx !== 'string' || c.license.spdx.length > 100 || c.path === c.license.path ||
        !/^[\w.-]+\/[\w.-]+$/.test(c.source?.repository ?? '') || !validSha(c.source?.commit) || !validPath(c.source?.path) || c.source.blob !== c.blob ||
        !['browser', 'server', 'development'].includes(c.target) || !Array.isArray(c.dependencies) || c.dependencies.length > 32 ||
        new Set(c.dependencies.map(d => d?.name)).size !== c.dependencies.length || c.dependencies.some(d => !validPackage(d?.name) || typeof d.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(d.version))) throw new Error('Invalid qualification candidate');
    ids.add(c.id); paths.add(c.path); paths.add(c.license.path);
  }
  // One metadata operation for all candidates, including duplicated license files.
  const meta = new Map();
  for (const line of git(['--literal-pathspecs', 'ls-tree', '-l', '-z', base, '--', ...paths]).split('\0').filter(Boolean)) {
    const m = /^(100644|100755) blob ([a-f0-9]{40}|[a-f0-9]{64}) +(\d+)\t([^\0]+)$/.exec(line);
    if (m && paths.has(m[4])) meta.set(m[4], { blob: m[2], bytes: Number(m[3]) });
  }
  const readJson = path => {
    const file = meta.get(path);
    if (!file || file.bytes > 4 * 1024 * 1024) throw new Error('Missing or oversized committed manifest');
    return JSON.parse(git(['cat-file', 'blob', file.blob]));
  };
  const manifest = readJson('package.json'), lock = readJson('package-lock.json');
  if (lock.lockfileVersion !== 3 || !lock.packages?.['']) throw new Error('Unsupported lockfile');
  const results = request.candidates.map(c => {
    const reasons = [];
    if (meta.get(c.path)?.blob !== c.blob || !meta.get(c.path)?.bytes) reasons.push('source-pin');
    if (meta.get(c.license.path)?.blob !== c.license.blob || !meta.get(c.license.path)?.bytes) reasons.push('license-pin');
    if (!licenses.has(c.license.spdx)) reasons.push('license-review');
    for (const d of c.dependencies) {
      const section = Object.hasOwn(manifest.dependencies ?? {}, d.name) ? 'dependencies' : c.target === 'development' && Object.hasOwn(manifest.devDependencies ?? {}, d.name) ? 'devDependencies' : null;
      if (!section || manifest[section][d.name] !== lock.packages[''][section]?.[d.name] || lock.packages['node_modules/' + d.name]?.version !== d.version) reasons.push('dependency:' + d.name);
    }
    return { id: c.id, path: c.path, blob: c.blob, source: c.source, license: c.license, target: c.target, dependencies: c.dependencies, status: reasons.length ? 'blocked' : 'review-ready', reasons };
  });
  if (head() !== base) throw new Error('HEAD changed during qualification');
  const report = { version: 1, base, results, reviewRequired: true, permitsExecution: false, permitsTestReuse: false, actualAgentsStarted: 0, creditsMeasured: false };
  if (request.checkpoint) {
    const dir = git(['rev-parse', '--path-format=absolute', '--git-path', 'zero-development']).trim();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = mkdtempSync(join(dir, '.qualification-'));
    try {
      const file = join(temp, 'report.json');
      writeFileSync(file, JSON.stringify(report) + '\n', { flag: 'wx', mode: 0o600 });
      if (head() !== base) throw new Error('HEAD changed before qualification checkpoint');
      renameSync(file, join(dir, 'qualification.json'));
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }
  return report;
}
