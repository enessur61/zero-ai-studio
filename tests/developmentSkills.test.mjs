import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const catalogPath = 'tools/development/skillCatalog.json';
const validatorPath = 'tools/development/vendor/codex/quick_validate.py';
const validatorLicense = 'docs/licenses/codex-skill-creator-APACHE-2.0.txt';
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'zero-skills-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, content) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content); };
  const copy = path => { mkdirSync(dirname(join(root, path)), { recursive: true }); copyFileSync(new URL('../' + path, import.meta.url), join(root, path)); };
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  copy('tools/development/workflow.mjs'); copy(validatorPath); copy(validatorLicense);
  put('tools/development/tasks.json', JSON.stringify({ tasks: [ {id:'media',files:['media.mjs'],tests:['media.test.mjs']}, {id:'voice',files:['voice.mjs'],tests:['voice.test.mjs']} ] }));
  for (const path of ['media.mjs', 'voice.mjs', 'media.test.mjs', 'voice.test.mjs']) put(path, '// fixture\n');
  const license = { spdx:'Apache-2.0', path:validatorLicense, blob:git('hash-object', validatorLicense) };
  const skill = (id, text, tasks, purposes) => {
    const path = `docs/development/skills/${id}/SKILL.md`;
    put(path,text);
    const blob = git('hash-object', path);
    return { id,path,blob,tasks,purposes,source:{repository:'example/skills',commit:'a'.repeat(40),path:`skills/${id}/SKILL.md`,blob},license:{...license} };
  };
  const content = '---\nname: example\ndescription: A reviewed reference\n---\nReference text only.\n';
  const catalog = {version:1,skills:[skill('camera',content,['media'],['animation']),skill('camera-copy',content,['media'],['animation']),skill('voice','---\nname: voice\ndescription: Voice reference\n---\nVoice guidance.\n',['voice'],['animation']),skill('debug',content+'Debugging.\n',['*'],['debug'])]};
  const save = () => { put(catalogPath,JSON.stringify(catalog)); git('add','.'); git('commit','-qm','fixture'); };
  save();
  const run = (options = {}, mode = 'skills') => {
    const request = join(root,'.git/request.json');
    writeFileSync(request,JSON.stringify({version:1,base:git('rev-parse','HEAD'),requested:['media'],purpose:'animation',contextBytes:4096,...options}));
    return spawnSync(process.execPath,['tools/development/workflow.mjs',mode,request],{cwd:root,encoding:'utf8'});
  };
  const ok = (...args) => { const result=run(...args); assert.equal(result.status,0,result.stderr); return JSON.parse(result.stdout); };
  return {root,put,git,catalog,save,run,ok};
}

test('select only requested task and purpose, deduplicate identical bytes, account for context', t => {
  const f=fixture(t), result=f.ok();
  assert.deepEqual(result.skills.map(s=>s.id),['camera']);
  assert.deepEqual(result.deduplicated,[{id:'camera-copy',sameAs:'camera'}]);
  assert.equal(result.contextBytes,Buffer.byteLength(result.skills[0].text));
  assert.equal(result.referenceOnly,true); assert.equal(result.permitsExecution,false); assert.equal(result.permitsTestReuse,false);
  assert.equal(result.actualAgentsStarted,0); assert.equal(result.creditsMeasured,false);
  assert.deepEqual(f.ok(),result);
  assert.deepEqual(f.ok({requested:['voice']}).skills.map(s=>s.id),['voice']);
  assert.deepEqual(f.ok({purpose:'debug'}).skills.map(s=>s.id),['debug']);
  assert.deepEqual(f.ok({purpose:'implementation'}).skills,[]);
  assert.deepEqual(f.ok({contextBytes:result.contextBytes-1}).skills,[]);
  assert.equal(f.ok({contextBytes:result.contextBytes-1}).deferred.length,2);
  assert.equal(f.git('status','--porcelain'),'');
});

test('skill selection reads committed bytes and does not change dispatch or grant write ownership', t => {
  const f=fixture(t), before=f.ok();
  f.put(f.catalog.skills[0].path,'UNCOMMITTED INSTRUCTIONS');
  assert.deepEqual(f.ok(),before);
  const dispatch=f.ok({slots:1,contextBytes:4096},'dispatch');
  assert.deepEqual(dispatch.assignments[0].writable,['media.mjs']);
  assert.equal(dispatch.actualAgentsStarted,0);
  assert.equal(dispatch.assignments[0].files.some(x=>x.path.includes('skills')),false);
  assert.notEqual(f.run({owners:['media'],edits:[{path:f.catalog.skills[0].path,blob:f.catalog.skills[0].blob,replacements:[{find:'Reference',replace:'Changed'}]}]},'generate').status,0);
});

test('reject stale requests, unknown tasks, invalid licenses and changed committed skills', t => {
  const f=fixture(t);
  for(const options of [{base:'stale'},{requested:['unknown']},{purpose:'arbitrary'},{contextBytes:65537},{syntaxCheck:'yes'}]) assert.notEqual(f.run(options).status,0);
  f.catalog.skills[0].source.blob='0'.repeat(40); f.save();
  assert.match(f.run().stderr,/Invalid skill catalog entry/);
  f.catalog.skills[0].source.blob=f.catalog.skills[0].blob;
  f.catalog.skills[0].license.spdx='AGPL-3.0'; f.save();
  assert.match(f.run().stderr,/Invalid skill catalog entry/);
  f.catalog.skills[0].license.spdx='Apache-2.0'; f.put(f.catalog.skills[0].path,'Changed skill'); f.save();
  assert.match(f.run().stderr,/Skill or license pin mismatch/);
});

test('reject traversal, linked skills and conflicting license metadata', t => {
  const f=fixture(t), entry=f.catalog.skills[0], path=entry.path;
  entry.path='docs/development/skills/../other.md'; f.save();
  assert.match(f.run().stderr,/Invalid skill catalog entry/);
  entry.path=path; entry.license.blob='0'.repeat(40); f.save();
  assert.match(f.run().stderr,/Conflicting skill license/);
  entry.license.blob=f.catalog.skills[1].license.blob;
  rmSync(join(f.root,path)); symlinkSync('missing.md',join(f.root,path)); f.save();
  assert.match(f.run().stderr,/Expected tracked regular file/);
});

const pythonReady = spawnSync('python3',['-I','-B','-c','import yaml'],{stdio:'ignore'}).status === 0;
test('optional pinned Codex validator executes offline, rejects invalid syntax and changed executable', {skip:!pythonReady}, t=>{
  const f=fixture(t);
  assert.deepEqual(f.ok({syntaxCheck:true}).syntaxChecked,['camera']);
  // Working-tree executable tampering must not be executed.
  f.put(validatorPath,'raise RuntimeError("untrusted")');
  assert.deepEqual(f.ok({syntaxCheck:true}).syntaxChecked,['camera']);
  f.save(); assert.match(f.run({syntaxCheck:true}).stderr,/Unreviewed skill validator/);
  f.git('checkout','HEAD~1','--',validatorPath);
  const entry=f.catalog.skills[0];
  f.put(entry.path,'---\nname: INVALID\ndescription: valid\n---\n');
  entry.blob=f.git('hash-object',entry.path); entry.source.blob=entry.blob; f.save();
  assert.match(f.run({syntaxCheck:true}).stderr,/Skill syntax check failed/);
});
