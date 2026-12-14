import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { test } from 'node:test';
import { Pool } from 'pg';
import { createPostgresAuthStore } from '../server/postgresAuthStore.ts';
import { createPostgresStateStore } from '../server/persistence.ts';
import { createProjectVideoAssetStore } from '../server/projectVideoStore.ts';
import { ZERO_SCHEMA_MIGRATIONS } from '../server/schemaMigrations.ts';
import { assertRuntimePrivileges, restrictedConnectionGuard } from '../server/restrictedDatabaseRuntime.ts';
import { insertPiperCachedResult } from '../server/piperTtsHandler.ts';
import { runWithZeroPrincipal, createZeroPrincipalHash, projectVideoPrincipalHash } from '../server/zeroPrincipalContext.ts';

const database = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid');
assert.equal(process.env.ZERO_POSTGRES_TESTS, 'true', 'Explicit local PostgreSQL test opt-in required');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) && !database.search, 'Local isolated test database only');
const spec = await readFile(new URL('../deploy/neon-owner-isolation.sql', import.meta.url), 'utf8');

test('existing minimal grants allow auth, immutable backup, TTS result and session-bound media', async () => {
  const name = 'zero_acl_' + randomBytes(8).toString('hex');
  const login = name + '_app';
  const admin = new Pool({ connectionString: database.href, options: '-c search_path=' + name, max: 1 });
  const url = new URL(database);
  url.username = login;
  url.password = '';
  const limited = new Pool({ connectionString: url.href, options: '-c search_path=' + name, max: 2 });
  // Only schema preparation uses the test owner. All runtime queries go to a
  // separate physical pool with the login and rights verified below.
  let active = admin;
  const connection = { connect: () => active.connect(), query: (...args) => active.query(...args) };
  const auth = createPostgresAuthStore(connection);
  const state = createPostgresStateStore(connection);
  const videos = createProjectVideoAssetStore(limited);
  let roleCreated = false, schemaCreated = false;
  try {
    await admin.query('CREATE SCHEMA ' + name);
    schemaCreated = true;
    await admin.query('CREATE ROLE ' + login + ' LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION');
    roleCreated = true;
    await state.ensureSchema();
    await auth.ensureSchema();
    await admin.query(ZERO_SCHEMA_MIGRATIONS.find(item => item.version === 3).sql);
    await admin.query(`
      CREATE TABLE zero_piper_tts_results (reservation_id uuid PRIMARY KEY, principal_id text NOT NULL,
        payload jsonb NOT NULL, expires_at timestamptz NOT NULL);
      GRANT USAGE ON SCHEMA ${name} TO ${login};
      GRANT SELECT, INSERT, UPDATE ON zero_app_state, zero_backup_auto_state TO ${login};
      GRANT SELECT, INSERT, DELETE ON zero_auth_sessions, zero_piper_tts_results, zero_backup_files TO ${login};
      GRANT SELECT, INSERT, UPDATE, DELETE ON zero_project_video_assets TO ${login};
      CREATE TABLE login_bindings (login_role name PRIMARY KEY, principal_id text NOT NULL);
      INSERT INTO login_bindings VALUES ('${login}', 'admin:primary');
      ALTER TABLE zero_project_video_assets ENABLE ROW LEVEL SECURITY;
      ALTER TABLE zero_project_video_assets FORCE ROW LEVEL SECURITY;
      ALTER TABLE zero_piper_tts_results ENABLE ROW LEVEL SECURITY;
      ALTER TABLE zero_piper_tts_results FORCE ROW LEVEL SECURITY;
    `);
    // Reuse the reviewed SESSION_USER function and policies in a private
    // namespace. No public object, database, ACL or deployment is changed.
    for (const expression of [
      /CREATE FUNCTION zero_owner_security\.principal\(\)[\s\S]*?\$fn\$;/,
      /CREATE POLICY zero_media_owner[\s\S]*?;/,
      /CREATE POLICY zero_piper_owner[\s\S]*?;/,
    ]) {
      const sql = spec.match(expression)[0].replaceAll('zero_owner_security.',name+'.').replaceAll('public.',name+'.');
      await admin.query(sql);
    }
    await admin.query('REVOKE ALL ON FUNCTION principal() FROM PUBLIC');
    await admin.query('GRANT EXECUTE ON FUNCTION principal() TO ' + login);
    active = limited;
    const {rows:[identity]} = await limited.query(`SELECT session_user, current_user, current_schema(), principal(),
      row_security_active('zero_project_video_assets') AS rls, current_setting('server_version') AS pg`);
    assert.equal(identity.session_user, login);
    assert.equal(identity.current_user, login);
    assert.equal(identity.current_schema, name);
    assert.equal(identity.principal, 'admin:primary');
    assert.equal(identity.rls, true);
    for (const table of ['zero_auth_sessions','zero_backup_files','zero_piper_tts_results']) {
      assert.equal((await limited.query("SELECT has_table_privilege($1,'UPDATE') AS allowed",[table])).rows[0].allowed,false);
    }
    const precheck = await readFile(new URL('../deploy/neon-preview-activation-precheck.sql', import.meta.url), 'utf8');
    const grantSpec = precheck.split('intended_rights(name, privileges) AS (')[1].split('), right_diffs')[0];
    const rights = [...grantSpec.matchAll(/\('(zero_[a-z_]+)','([A-Z ]*)'\)/gu)];
    assert.equal(rights.length, 23);
    for (const [, table, actions] of rights) {
      if (table === 'zero_user_app_state') continue;
      await admin.query('CREATE TABLE IF NOT EXISTS ' + table + ' (id int)');
      if (actions) await admin.query('GRANT ' + actions.replaceAll(' ', ',') + ' ON ' + table + ' TO ' + login);
    }
    await admin.query('CREATE SEQUENCE zero_cost_audit_events_id_seq');
    await admin.query('GRANT USAGE ON SEQUENCE zero_cost_audit_events_id_seq TO ' + login);
    await assertRuntimePrivileges(limited);
    for (const [give, take] of [
      ['GRANT DELETE ON zero_app_state TO ', 'REVOKE DELETE ON zero_app_state FROM '],
      ['GRANT UPDATE (payload) ON zero_backup_files TO ', 'REVOKE UPDATE (payload) ON zero_backup_files FROM '],
      ['REVOKE SELECT ON zero_auth_sessions FROM ', 'GRANT SELECT ON zero_auth_sessions TO '],
      ['GRANT SELECT ON zero_schema_global_migrations TO ', 'REVOKE SELECT ON zero_schema_global_migrations FROM '],
      ['GRANT UPDATE ON SEQUENCE zero_cost_audit_events_id_seq TO ', 'REVOKE UPDATE ON SEQUENCE zero_cost_audit_events_id_seq FROM '],
    ]) {
      await admin.query(give + login);
      await assert.rejects(assertRuntimePrivileges(limited), /Datenbankrechte/);
      await admin.query(take + login);
    }
    await assertRuntimePrivileges(limited);
    const token = '7'.repeat(64);
    const file = { id: 'backup-id', filename: 'app.zip', contentType: 'application/zip', payload: Buffer.from('synthetic') };
    const reservation = randomUUID();
    const pcm = {audioDataUrl:'synthetic', voice:'voice', modelUsed:'local', costEur:0, paidFallback:false, resourceReservation:reservation};
    const video = Buffer.alloc(2048,21);
    video.write('ftyp',4);
    const input = {projectId:'owned',sceneId:'scene',payload:video,contentType:'video/mp4'};
    const legacy = runWithZeroPrincipal('zero-admin','test-identity',createZeroPrincipalHash);
    const guarded = new Pool({ connectionString: url.href, max: 1, onConnect: restrictedConnectionGuard({
      ZERO_DEPLOYMENT_ROLE: 'preview', ZERO_DB_RESTRICTED_RUNTIME: 'true', ZERO_DB_EXPECTED_HOST: 'preview.example.test',
      ZERO_DB_EXPECTED_NAME: 'zero_preview_recovery', ZERO_DB_EXPECTED_ROLE: 'zero_preview_app',
      ZERO_DB_EXPECTED_SCHEMA: 'public', ZERO_PREVIEW_PRODUCTION_DB_NAME: 'neondb',
    }) });
    try {
      // The isolated non-TLS cluster must never pass the protected pool hook.
      for (let attempt = 0; attempt < 2; attempt++) {
        await assert.rejects(guarded.query('SELECT 1'), /PostgreSQL-TLS/);
        assert.equal(guarded.totalCount, 0);
      }
    } finally { await guarded.end(); }
    const expires = new Date(Date.now()+60_000);
    await auth.createSession(token, expires);
    assert.ok(await auth.hasSession(token));
    await assert.rejects(auth.createSession(token, new Date(Date.now()+3600_000)), { code: '23505' });
    assert.equal(await auth.hasSession(token, new Date(expires.getTime()+1)), false);
    assert.equal(await state.writeWithBackup({ projects: [] }, 0, file), 1);
    await assert.rejects(state.writeWithBackup({ projects: ['uncommitted'] }, 1,
      { ...file, payload: Buffer.from('overwritten') }), { code: '23505' });
    assert.deepEqual(await state.read(), { revision: 1, payload: { projects: [] } });
    assert.deepEqual((await limited.query('SELECT payload FROM zero_backup_files WHERE id=$1', [file.id])).rows[0].payload, file.payload);
    await insertPiperCachedResult(limited, 'admin:primary', reservation, pcm);
    const expiry = async () => (await limited.query('SELECT expires_at, payload FROM zero_piper_tts_results')).rows;
    const saved = await expiry();
    await insertPiperCachedResult(limited, 'admin:primary', reservation, pcm);
    await assert.rejects(insertPiperCachedResult(limited, 'admin:primary', reservation, { ...pcm, voice: 'other' }), /Piper-Ergebnis/);
    await assert.rejects(insertPiperCachedResult(limited, 'other', reservation, pcm), { code: '42501' });
    assert.deepEqual(await expiry(), saved);
    assert.equal(saved[0].payload.voice, 'voice');
    assert.equal(runWithZeroPrincipal('zero-admin','test-identity',()=>projectVideoPrincipalHash(false)), legacy);
    assert.throws(()=>runWithZeroPrincipal('zero-development','test-identity',()=>projectVideoPrincipalHash(true)));
    const principalHash = runWithZeroPrincipal('zero-admin','test-identity',()=>projectVideoPrincipalHash(true));
    assert.equal(principalHash,createHash('sha256').update(identity.principal).digest('hex'));
    assert.notEqual(principalHash, legacy);
    await assert.rejects(videos.put({...input, principalHash:legacy}), { code: '42501' });
    const asset = await videos.put({...input, principalHash});
    assert.deepEqual((await videos.get(asset.id, input.projectId, principalHash)).payload, video);
    assert.equal((await videos.list(input.projectId, legacy)).length, 0);
    const snapshot = await videos.listForBackup(principalHash, undefined, 1);
    assert.equal(snapshot.length, 1);
    assert.deepEqual(snapshot[0].payload, video);
    const {payload, ...metadata} = snapshot[0];
    assert.equal(await state.write({projects:[]},1,undefined,false,{
      principalHash, expectedAssets:[metadata], assets:[{...metadata,payload}],
    }),2);
    assert.deepEqual((await videos.get(asset.id,input.projectId,principalHash)).payload,video);
    console.log('PostgreSQL', identity.pg, 'session_user bound, RLS enforced, no UPDATE for logins, backups or TTS, exact media restored');
  } finally {
    await limited.end();
    try {
      if (schemaCreated) await admin.query('DROP SCHEMA ' + name + ' CASCADE');
      if (roleCreated) await admin.query('DROP ROLE ' + login);
    } finally { await admin.end(); }
  }
});
