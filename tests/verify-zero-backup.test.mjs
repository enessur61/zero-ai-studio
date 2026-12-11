import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const audit = fileURLToPath(new URL('../deploy/verify-zero-backup.sh', import.meta.url));
const originalHash = (s) => createHash('sha256').update(s).digest('hex');
const toc = `; Archive created at 2026-12-11 16:05:09 UTC
;     dbname: zero_preview_recovery
;
2; 1259 1 TABLE public zero_app_state neondb_owner
3; 1259 2 TABLE public zero_project_video_assets neondb_owner
4; 1259 3 TABLE zero_final_checkpoint_20261211 checkpoint_manifest neondb_owner
5; 1259 4 TABLE zero_final_checkpoint_20261211 zero_app_state neondb_owner
6; 1259 5 TABLE zero_cutover_backup_20261211 previous_video_assets neondb_owner
`;
function setup(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'zero-audit-test-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const bin = join(root, 'bin'); mkdirSync(bin);
  const data = join(root, 'ZERO_NEON_FINAL_TEST.age');
  const key = join(root, 'backup-key.txt');
  const tempfileParent = join(root, 'tmp');mkdirSync(tempfileParent);
  const content = 'FAKE-PG-ARCHIVE-FOR-EXECUTION-CONTRACT-TEST\n'.repeat(200);
  writeFileSync(data, content, {mode:0o600}); writeFileSync(key,'FAKE-AGE-SECRET-KEY\n',{mode:0o600});
  const age = `#!/bin/sh
if [ "\${ZERO_TEST_AGE_FAIL:-}" = 'yes' ]; then
  for arg do last=$arg; done
  exit 17
fi
[ "$1" = '-d' ] && [ "$2" = '-i' ] && [ "$4" = '-o' ] || exit 21
[ -r "$3" ] && [ -r "$6" ] || exit 22
cp "$6" "$5" || exit 23
`;
  // --list must not write database; --file=/dev/null must not perform restore.
  const pgRestore = `#!/bin/sh
case "$1" in
  --list)
    [ $# -eq 2 ] || exit 30
    [ -s "$2" ] || exit 31
    if [ "\${ZERO_TEST_LIST_FAIL:-}" = 'yes' ]; then exit 32; fi
    if [ "\${ZERO_TEST_WRONG_DB:-}" = 'yes' ]; then
      printf '%s\\n' '; dbname: dangerous_production_database'
    else
      printf '%s\\n' '; dbname: zero_preview_recovery'
    fi
    cat <<'TOC'
${toc.split('\n').filter(x=>!x.includes('dbname:')).join('\n')}
TOC
    ;;
  --file=/dev/null)
    [ $# -eq 2 ] && [ -s "$2" ] || exit 40
    [ "\${ZERO_TEST_RESTORE_FAIL:-}" != 'yes' ] || exit 41
    ;;
  *) echo "unexpected database execution: $*" >&2; exit 99;;
esac
`;
  writeFileSync(join(bin,'age'),age,{mode:0o700});
  writeFileSync(join(bin,'pg_restore'),pgRestore,{mode:0o700});
  const run = (opts = {}, args = [data,key]) => spawnSync('sh',[audit,...args],{
    env: { ...process.env,PATH:bin+':'+process.env.PATH,ZERO_BACKUP_AUDIT_TMP_PARENT:tempfileParent,...opts },
    encoding:'utf8',timeout:15000
  });
  return {run,data,key,root,bin,tempfileParent,content};
}
function noPlaintextLeft(f) {
  assert.deepEqual(readdirSync(f.tempfileParent), [],'temporary plaintext or directory must not remain');
}

test('valid encrypted archive workflow: read-only list and full read, SHA256, cleanup',t=>{
  const f=setup(t);const result=f.run();
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/ZERO_BACKUP_OFFLINE_VERIFIZIERT/);
  assert.match(result.stdout,/33 zero_trust-Tabellen/);
  assert.match(result.stdout,new RegExp(originalHash(f.content)));
  assert.ok(!result.stdout.includes('FAKE-AGE-SECRET-KEY'));
  assert.equal(readFileSync(f.data,'utf8'),f.content);
  assert.equal(readFileSync(f.key,'utf8'),'FAKE-AGE-SECRET-KEY\n');
  noPlaintextLeft(f);
});
test('wrong encrypted archive name refused before decryption',t=>{
  const f=setup(t),incorrect=join(f.root,'dump.tar');writeFileSync(incorrect,'not encrypted');
  const r=f.run({},[incorrect,f.key]);assert.notEqual(r.status,0);assert.match(r.stderr,/Nur verschluesselte/);noPlaintextLeft(f);
});
test('age failure remains failure and cleans temp dir',t=>{
  const f=setup(t),r=f.run({ZERO_TEST_AGE_FAIL:'yes'});
  assert.notEqual(r.status,0);assert.match(r.stderr,/age konnte nicht sicher entschluesseln/);noPlaintextLeft(f);
});
test('missing or empty archive fails closed',t=>{
  const f=setup(t);rmSync(f.data);const r=f.run();assert.notEqual(r.status,0);assert.match(r.stderr,/Archiv fehlt/);noPlaintextLeft(f);
});
test('wrong or missing identity refuses to proceed',t=>{
  const f=setup(t);rmSync(f.key);const r=f.run();assert.notEqual(r.status,0);assert.match(r.stderr,/Entschluesselungsschluessel fehlt/);noPlaintextLeft(f);
});
test('archive source database must exactly match recovery database',t=>{
  const f=setup(t);const r=f.run({ZERO_TEST_WRONG_DB:'yes'});assert.notEqual(r.status,0);assert.match(r.stderr,/nicht erkennbar aus zero_preview_recovery/);noPlaintextLeft(f);
});
test('pg_restore listing failure cannot report success',t=>{
  const f=setup(t);const r=f.run({ZERO_TEST_LIST_FAIL:'yes'});assert.notEqual(r.status,0);assert.match(r.stderr,/Archiv ungueltig/);noPlaintextLeft(f);
});
test('pg_restore full archive traversal failure cannot report success',t=>{
  const f=setup(t);const r=f.run({ZERO_TEST_RESTORE_FAIL:'yes'});assert.notEqual(r.status,0);assert.match(r.stderr,/Archivdaten koennen nicht vollstaendig/);noPlaintextLeft(f);
});
test('absence of required tables is detected even if TOC parser succeeds',t=>{
  const f=setup(t);
  const p=join(f.bin,'pg_restore');let s=readFileSync(p,'utf8');
  s=s.replace('6; 1259 5 TABLE zero_cutover_backup_20261211 previous_video_assets neondb_owner','6; 1259 5 TABLE zero_cutover_backup_20261211 unrelated_table neondb_owner');
  writeFileSync(p,s,{mode:0o700});
  const r=f.run();assert.notEqual(r.status,0);assert.match(r.stderr,/previous_video_assets/);noPlaintextLeft(f);
});
test('misleading similarly named tables in other schemas are not accepted',t=>{
  const f=setup(t);
  const p=join(f.bin,'pg_restore');let s=readFileSync(p,'utf8');
  s=s.replace('2; 1259 1 TABLE public zero_app_state neondb_owner','2; 1259 1 TABLE evil_public zero_app_state neondb_owner');
  writeFileSync(p,s,{mode:0o700});
  const r=f.run();assert.notEqual(r.status,0);assert.match(r.stderr,/public.zero_app_state/);noPlaintextLeft(f);
});
test('encrypted archive remains on disk and no script step deletes it',t=>{
  const f=setup(t);const before=statSync(f.data).size;f.run();assert.equal(statSync(f.data).size,before);noPlaintextLeft(f);
});
test('argument count is bounded',t=>{
  const f=setup(t),r=f.run({},[f.data,f.key,'extra']);assert.notEqual(r.status,0);assert.match(r.stderr,/NUTZUNG/);noPlaintextLeft(f);
});
test('hard size limit rejects huge sparse input without decryption or allocation',t=>{
  const f=setup(t);truncateSync(f.data,681574401);
  const r=f.run();assert.notEqual(r.status,0);assert.match(r.stderr,/zu gross/);noPlaintextLeft(f);
});
