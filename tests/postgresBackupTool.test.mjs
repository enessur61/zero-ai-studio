import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const backupTool = fileURLToPath(new URL('../deploy/postgres-backup.sh', import.meta.url));
const hasGpg = spawnSync('gpg', ['--version'], { stdio: 'ignore' }).status === 0;

test('backup tool rejects a wrong target or partial dump and verifies the archive pipeline', () => {
  exerciseBackup(false);
});

test('backup tool encrypts and decrypts with GnuPG', {
  skip: !hasGpg && 'GnuPG unavailable',
}, context => {
  exerciseBackup(true, context);
});

function exerciseBackup(realGpg, context) {
  const root = mkdtempSync(join(tmpdir(), 'zero-backup-'));
  const bin = join(root, 'bin');
  const gpgHome = join(root, 'gnupg');
  const passphrase = join(root, 'passphrase');
  const wrongPassphrase = join(root, 'wrong-passphrase');
  const archive = join(root, 'backup.gpg');
  try {
    mkdirSync(bin);
    mkdirSync(gpgHome, { mode: 0o700 });
    writeFileSync(passphrase, 'correct-test-passphrase\n', { mode: 0o600 });
    writeFileSync(wrongPassphrase, 'different-test-passphrase\n', { mode: 0o600 });
    const commands = {
      psql: '[[ "$*" == *"SELECT current_database()" && "$PGOPTIONS" == "-c default_transaction_read_only=on" ]] || exit 2\nprintf "%s\\n" "${ACTUAL_DATABASE:-zero_preview}"',
      pg_dump: '[[ "$*" == "--no-password --format=custom --no-owner --no-acl" ]] || exit 2\nprintf "PGDMP-test-fixture"\nexit "${DUMP_EXIT:-0}"',
      pg_restore: '[[ "$*" == "--exit-on-error --file=/dev/null" && "$(cat)" == "PGDMP-test-fixture" ]]',
    };
    if (realGpg) {
      const session = spawnSync('gpg-agent', ['--homedir', gpgHome, '--daemon', '/bin/true'], {
        env: { ...process.env, GNUPGHOME: gpgHome }, encoding: 'utf8',
      });
      if (session.status !== 0 && /Operation not permitted|Permission denied/.test(session.stderr ?? '')) {
        context.skip('GnuPG agent IPC is unavailable');
        return;
      }
      assert.equal(session.status, 0, session.stderr);
    } else {
      commands.gpg = [
        'while [[ "$1" != "--passphrase-file" ]]; do shift; done',
        '[[ "$(cat "$2")" == "correct-test-passphrase" ]] || exit 1',
        'shift 2',
        'if [[ "$1" == "--decrypt" ]]; then tail -c +9 -- "$3"; else printf "fixture:"; cat; fi',
      ].join('\n');
    }
    for (const [command, body] of Object.entries(commands)) {
      writeFileSync(join(bin, command), '#!/usr/bin/env bash\n' + body + '\n', { mode: 0o700 });
    }
    const env = {
      ...process.env,
      PATH: bin + ':' + process.env.PATH,
      GNUPGHOME: gpgHome,
      PGHOST: 'test.invalid',
      PGDATABASE: 'zero_preview',
      PGSSLMODE: 'verify-full',
    };
    const run = (args, override = {}) => spawnSync('bash', [backupTool, ...args], {
      env: { ...env, ...override }, encoding: 'utf8', timeout: 10000,
    });
    const create = ['create', 'zero_preview', archive, passphrase];

    const mismatch = run(create, { ACTUAL_DATABASE: 'zero_production' });
    assert.equal(mismatch.status, 1);
    assert.match(mismatch.stderr, /target does not match/);
    const failedDump = run(create, { DUMP_EXIT: '1' });
    assert.equal(failedDump.status, 1);
    assert.match(failedDump.stderr, /export failed/);
    assert.ok(!readdirSync(root).some(name => name.startsWith('backup.gpg')));

    const success = run(create);
    assert.equal(success.status, 0, success.stderr);
    const checksum = success.stdout.match(/^SHA-256 ([a-f0-9]{64})$/m)?.[1];
    assert.ok(checksum);
    assert.equal(statSync(archive).mode & 0o777, 0o600);
    assert.equal(run(create).status, 1, 'existing backup is never replaced');
    assert.equal(run(['verify', archive, passphrase, checksum], { PGHOST: '' }).status, 0);
    assert.match(run(['verify', archive, passphrase, '0'.repeat(64)]).stderr, /checksum mismatch/);
    assert.match(run(['verify', archive, wrongPassphrase, checksum]).stderr, /verification failed/);
  } finally {
    if (realGpg) spawnSync('gpgconf', ['--kill', 'gpg-agent'], { env: { ...process.env, GNUPGHOME: gpgHome }, stdio: 'ignore' });
    rmSync(root, { force: true, recursive: true });
  }
}
