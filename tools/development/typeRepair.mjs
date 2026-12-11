import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Generate a reviewable repair, not permission to apply or skip verification.
const root = fileURLToPath(new URL('../..', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const fail = message => { throw new Error(message); };
const [ownersArg, ...extra] = process.argv.slice(2);
const owners = (ownersArg ?? '').split(',');
if (extra.length || owners.some(id => !/^[a-z][a-z0-9-]*$/.test(id)) || new Set(owners).size !== owners.length) fail('Specify unique registered repair owners');
const base = git('rev-parse', 'HEAD');
const clean = () => !git('status', '--porcelain=v1', '--untracked-files=all');
if (!clean()) fail('Repair proposal requires an isolated clean checkout');
const registry = JSON.parse(git('show', 'HEAD:tools/development/tasks.json')).tasks;
if (owners.some(id => !registry.some(task => task.id === id))) fail('Unknown repair owner');
const allowed = new Set(registry.filter(task => owners.includes(task.id)).flatMap(task => task.files));
const require = createRequire(import.meta.url);
const compiler = process.env.ZERO_DEV_TYPESCRIPT_PATH;
if (!compiler || !isAbsolute(compiler)) fail('Specify an absolute installed JavaScript compiler via ZERO_DEV_TYPESCRIPT_PATH');
const ts = require(compiler);
if (!/^5\./.test(ts.version ?? '') || typeof ts.createLanguageService !== 'function') fail('Unsupported repair compiler; requires TypeScript 5 JavaScript language service');
const config = ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile);
if (config.error) fail('Cannot read TypeScript configuration');
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
if (parsed.errors.length || parsed.options.plugins?.length || parsed.projectReferences?.length) fail('Unsupported or invalid TypeScript configuration');
const options = { ...parsed.options, noEmit: true };
const overlay = new Map();
const host = {
  ...ts.sys,
  useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
  getScriptFileNames: () => parsed.fileNames,
  getScriptVersion: file => overlay.has(file) ? '1' : '0',
  getScriptSnapshot: file => {
    const source = overlay.get(file) ?? ts.sys.readFile(file);
    return source === undefined ? undefined : ts.ScriptSnapshot.fromString(source);
  },
  getCurrentDirectory: () => root,
  getCompilationSettings: () => options,
  getDefaultLibFileName: opts => ts.getDefaultLibFilePath(opts),
};
const service = ts.createLanguageService(host);
try {
  const diagnostics = () => ts.getPreEmitDiagnostics(service.getProgram());
  const before = diagnostics();
  if (!before.length || before.length > 32) fail('No bounded compiler failure to repair');
  const changes = new Map();
  for (const d of before) {
    if (![2551, 2552].includes(d.code) || !d.file || d.start === undefined || !d.length) fail('Compiler failure is not an allowed spelling correction');
    const file = d.file.fileName;
    const path = relative(root, file);
    if (!allowed.has(path)) fail('Compiler failure outside selected task ownership');
    const fixes = service.getCodeFixesAtPosition(file, d.start, d.start + d.length, [d.code], {}, {}).filter(f => f.fixName === 'spelling');
    if (fixes.length !== 1 || fixes[0].changes.length !== 1 || fixes[0].changes[0].fileName !== file || fixes[0].changes[0].textChanges.length !== 1) fail('No unique compiler spelling fix');
    const change = fixes[0].changes[0].textChanges[0];
    if (change.span.start !== d.start || change.span.length !== d.length || !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(change.newText)) fail('Unexpected compiler edit');
    if (!changes.has(file)) changes.set(file, []);
    changes.get(file).push(change);
  }
  const edits = [];
  for (const [file, replacements] of changes) {
    const path = relative(root, file);
    const original = readFileSync(file, 'utf8');
    if (!original.length || Buffer.byteLength(original) > 120 * 1024 || original.startsWith('\ufeff')) fail('Unsupported repair source size or encoding');
    let next = original, boundary = original.length;
    for (const change of replacements.sort((a, b) => b.span.start - a.span.start)) {
      const { start, length } = change.span;
      if (start + length > boundary) fail('Overlapping compiler edits');
      next = next.slice(0, start) + change.newText + next.slice(start + length);
      boundary = start;
    }
    overlay.set(file, next);
    edits.push({ path, blob: git('rev-parse', base + ':' + path), replacements: [{ find: original, replace: next }] });
  }
  if (diagnostics().length) fail('Compiler repair did not clear all project diagnostics');
  if (git('rev-parse', 'HEAD') !== base || !clean()) fail('Workspace changed during repair generation');
  const dir = mkdtempSync(join(tmpdir(), 'zero-type-repair-'));
  try {
    const request = join(dir, 'recipe.json');
    writeFileSync(request, JSON.stringify({ version: 1, base, owners, edits }), { mode: 0o600 });
    const packet = JSON.parse(execFileSync(process.execPath, ['tools/development/workflow.mjs', 'generate', request], { cwd: root, encoding: 'utf8', maxBuffer: 1024 * 1024 }));
    console.log(JSON.stringify({ version: 1, failure: { label: 'TypeScript', category: 'typescript' }, packet, compiler: ts.version, diagnosticsBefore: before.length, diagnosticsAfter: 0, reviewRequired: true, testsVerified: false }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
} finally { service.dispose(); }
