import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { assertRestrictedDatabaseRuntime, usesRestrictedDatabaseRuntime } from '../server/restrictedDatabaseRuntime.ts';
import { getZeroSchemaMigrationChecksum, ZERO_SCHEMA_MIGRATIONS } from '../server/schemaMigrations.ts';
import { createPostgresStateStore } from '../server/persistence.ts';

const engine = process.env.ZERO_ISOLATED_POSTGRES_MODULE;
const migration = await readFile(new URL('../deploy/neon-owner-isolation.sql', import.meta.url), 'utf8');
const scout = await readFile(new URL('../deploy/neon-preview-role-preflight.sql', import.meta.url), 'utf8');
const activationCheck = await readFile(new URL('../deploy/neon-preview-activation-precheck.sql', import.meta.url), 'utf8');
const tenant = 'user:11111111-1111-4111-8111-111111111111';

for (const [databaseName, roleName] of [
  ['zero_preview_recovery', 'zero_preview_app'],
  ['neondb', 'zero_main_app'],
]) {
  test(`native owner restrictions in ${databaseName}`, { skip: !engine }, async () => {
    const { PGlite } = await import(engine);
    const bootstrap = new PGlite();
    let data;
    try {
      await bootstrap.exec(`CREATE DATABASE ${databaseName}`);
      await bootstrap.exec('CREATE DATABASE sibling');
      data = await bootstrap.dumpDataDir('none');
    } finally {
      await bootstrap.close();
    }
    const db = new PGlite({ database: databaseName, loadDataDir: data });
    try {
      await db.exec(`
        CREATE SCHEMA zero_trust;
        REVOKE ALL ON SCHEMA zero_trust FROM PUBLIC;
        CREATE TABLE zero_trust.audit_head (id integer);
        CREATE TABLE zero_app_state (id text PRIMARY KEY, payload jsonb, revision bigint DEFAULT 1);
        CREATE TABLE zero_user_app_state (user_id text PRIMARY KEY, payload jsonb);
        CREATE TABLE zero_project_video_assets (asset_id text PRIMARY KEY, principal_hash text);
        CREATE TABLE zero_piper_tts_results (id int, principal_id text);
        CREATE TABLE zero_project_deletion_idempotency (id int, principal_id text);
        CREATE TABLE zero_cost_audit_events (id bigserial PRIMARY KEY);
        CREATE TABLE zero_schema_migrations (version integer, name text, checksum text);
        CREATE TABLE zero_schema_global_migrations (version integer, name text, checksum text);
        INSERT INTO zero_app_state (id, payload) VALUES ('primary', '{"projects":[{"id":"legacy"}],"characters":[]}');
        INSERT INTO zero_user_app_state VALUES ('admin:primary', '{"projects":[],"characters":[]}'),
          ('${tenant}', '{"projects":[],"characters":[{"id":"private-character"}]}');
        INSERT INTO zero_project_video_assets VALUES
          ('admin-video', encode(sha256(convert_to('admin:primary','UTF8')),'hex')),
          ('tenant-video', encode(sha256(convert_to('${tenant}','UTF8')),'hex'));
        INSERT INTO zero_piper_tts_results VALUES (1,'admin:primary'), (2,'${tenant}');
      `);
      for (const name of [
        'zero_backup_files','zero_backup_auto_state','zero_auth_sessions',
        'zero_cost_resource_rate_events','zero_cost_daily_budget','zero_cost_resource_usage',
        'zero_cost_operations','zero_cost_active_leases','zero_cost_principal_resource_usage',
        'zero_login_attempts','zero_gemini_quota_reservations',
        'zero_resource_daily_usage','zero_resource_reservations','zero_resource_rate_windows',
        'zero_wan_job_reservations',
      ]) await db.exec(`CREATE TABLE ${name} (id integer);`);
      for (const entry of ZERO_SCHEMA_MIGRATIONS) {
        await db.query('INSERT INTO zero_schema_migrations VALUES ($1,$2,$3)',
          [entry.version, entry.name, getZeroSchemaMigrationChecksum(entry)]);
        if (entry.scope === 'database') {
          await db.query('INSERT INTO zero_schema_global_migrations VALUES ($1,$2,$3)',
            [entry.version, entry.name, getZeroSchemaMigrationChecksum(entry)]);
        }
      }

      await db.exec(`SET zero.deploy_database = 'sibling'; SET zero.deploy_app_role = '${roleName}';`);
      await assert.rejects(db.exec(migration), /Unexpected ZERO deployment target/);
      await db.exec('ROLLBACK');
      await db.exec(`SET zero.deploy_database = '${databaseName}';`);
      await db.exec(migration);
      const { rows: [staged] } = await db.query('SELECT rolcanlogin FROM pg_roles WHERE rolname=$1', [roleName]);
      assert.equal(staged.rolcanlogin, false);
      if (databaseName === 'zero_preview_recovery') {
        const checks = (await db.query(scout)).rows[0].app_role_checks;
        assert.equal(checks.limited_login, false);
        assert.equal(checks.cannot_connect_other_databases, false);
        assert.equal(checks.no_temporary_tables, false);
      }

      await db.exec(`ALTER ROLE ${roleName} LOGIN; REVOKE TEMPORARY ON DATABASE ${databaseName} FROM PUBLIC;`);
      const unsealed = new PGlite({ database: databaseName, loadDataDir: await db.dumpDataDir('none') });
      try {
        await unsealed.exec(`SET SESSION AUTHORIZATION ${roleName}`);
        await assert.rejects(assertRestrictedDatabaseRuntime(unsealed, roleName), /eingeschränkte Datenbankrolle/);
        assert.equal(usesRestrictedDatabaseRuntime(unsealed), false);
      } finally {
        await unsealed.close();
      }
      await db.exec(`REVOKE CONNECT ON DATABASE postgres, sibling, template1 FROM PUBLIC;
        CREATE ROLE zero_fixture_tenant NOLOGIN;
        INSERT INTO zero_owner_security.login_bindings VALUES ('zero_fixture_tenant','${tenant}');
        GRANT USAGE ON SCHEMA zero_owner_security TO zero_fixture_tenant;
        GRANT EXECUTE ON FUNCTION zero_owner_security.principal(), zero_owner_security.valid_state(jsonb,text) TO zero_fixture_tenant;
        GRANT SELECT, INSERT, UPDATE, DELETE ON zero_app_state, zero_user_app_state, zero_project_video_assets,
          zero_backup_files TO zero_fixture_tenant;
        INSERT INTO zero_backup_files VALUES (1);`);
      if (databaseName === 'zero_preview_recovery') {
        const inspect = async () => (await db.query(scout)).rows[0].app_role_checks;
        assert.ok(Object.values(await inspect()).every(value => value === true));
        await db.exec(`ALTER ROLE ${roleName} INHERIT`);
        assert.equal((await inspect()).limited_login, false);
        await db.exec(`ALTER ROLE ${roleName} NOINHERIT;
          CREATE SCHEMA fixture_extra;
          GRANT CREATE ON SCHEMA fixture_extra TO ${roleName}`);
        assert.equal((await inspect()).no_ownership_or_schema_creation, false);
        await db.exec(`REVOKE CREATE ON SCHEMA fixture_extra FROM ${roleName}`);
        assert.equal((await inspect()).no_temporary_tables, true);
        const { rows: [acl] } = await db.query(activationCheck);
        assert.deepEqual(acl.app_table_acl_diffs, []);
        assert.equal(acl.audit_sequence_rights_ok, true);
        assert.deepEqual(acl.verified_v13_ledgers, ['global', 'local']);
        await db.exec(`GRANT DELETE ON zero_app_state TO ${roleName}`);
        assert.deepEqual((await db.query(activationCheck)).rows[0].app_table_acl_diffs, [
          { name: 'zero_app_state', privilege: 'DELETE', difference: 'unexpected' },
        ]);
        await db.exec(`REVOKE DELETE ON zero_app_state FROM ${roleName}`);
        await db.exec(`GRANT UPDATE (id) ON zero_backup_files TO ${roleName};
          GRANT SELECT ON zero_app_state TO ${roleName} WITH GRANT OPTION;
          GRANT USAGE ON SEQUENCE zero_cost_audit_events_id_seq TO ${roleName} WITH GRANT OPTION`);
        const elevated = (await db.query(activationCheck)).rows[0];
        assert.deepEqual(elevated.app_table_acl_diffs, [
          { name: 'zero_app_state', privilege: 'SELECT', difference: 'grantable' },
          { name: 'zero_backup_files', privilege: 'UPDATE', difference: 'unexpected' },
        ]);
        assert.equal(elevated.audit_sequence_rights_ok, false);
        await db.exec(`REVOKE UPDATE (id) ON zero_backup_files FROM ${roleName};
          REVOKE GRANT OPTION FOR SELECT ON zero_app_state FROM ${roleName};
          REVOKE GRANT OPTION FOR USAGE ON SEQUENCE zero_cost_audit_events_id_seq FROM ${roleName};
          GRANT SELECT (id) ON zero_app_state TO ${roleName} WITH GRANT OPTION`);
        assert.deepEqual((await db.query(activationCheck)).rows[0].app_table_acl_diffs, [
          { name: 'zero_app_state', privilege: 'SELECT', difference: 'grantable' },
        ]);
        await db.exec(`REVOKE SELECT (id) ON zero_app_state FROM ${roleName}`);
        assert.deepEqual((await db.query(activationCheck)).rows[0].app_table_acl_diffs, []);
      }
      const sealed = await db.dumpDataDir('none');
      await db.exec(`CREATE POLICY incorrect_open_policy ON zero_app_state USING (true);
        SET SESSION AUTHORIZATION ${roleName};`);
      await assert.rejects(assertRestrictedDatabaseRuntime(db, roleName), /eingeschränkte Datenbankrolle/);
      const adminApp = new PGlite({ database: databaseName, loadDataDir: sealed });
      try {
        await adminApp.exec(`SET SESSION AUTHORIZATION ${roleName}`);
        assert.equal(await assertRestrictedDatabaseRuntime(adminApp, roleName), databaseName);
        assert.equal(usesRestrictedDatabaseRuntime(adminApp), true);
        assert.deepEqual(await createPostgresStateStore(adminApp).read(),
          { payload: { projects: [{ id: 'legacy' }], characters: [] }, revision: 1 });
        assert.equal((await adminApp.query('SELECT id FROM zero_app_state')).rows[0].id, 'primary');
        assert.deepEqual((await adminApp.query('SELECT user_id FROM zero_user_app_state')).rows, [{ user_id: 'admin:primary' }]);
        assert.deepEqual((await adminApp.query('SELECT asset_id FROM zero_project_video_assets')).rows, [{ asset_id: 'admin-video' }]);
        assert.deepEqual((await adminApp.query('SELECT id FROM zero_piper_tts_results')).rows, [{ id: 1 }]);
        await assert.rejects(adminApp.query('SELECT * FROM zero_trust.audit_head'), { code: '42501' });
        await assert.rejects(adminApp.exec('ALTER TABLE zero_app_state DISABLE ROW LEVEL SECURITY'), { code: '42501' });
        await assert.rejects(adminApp.exec('SET ROLE postgres'), { code: '42501' });
        await assert.rejects(adminApp.query(`UPDATE zero_app_state SET payload='{"projects":[],"characters":[{"ownerId":"${tenant}"}]}'`), { code: '42501' });
        await assert.rejects(adminApp.query(`UPDATE zero_app_state SET payload='{"projects":[{"ownerId":"${tenant}"}],"characters":[]}'`), { code: '42501' });
      } finally {
        await adminApp.close();
      }
      const tenantApp = new PGlite({ database: databaseName, loadDataDir: sealed });
      try {
        await tenantApp.exec('SET SESSION AUTHORIZATION zero_fixture_tenant');
        assert.deepEqual((await tenantApp.query('SELECT id FROM zero_app_state')).rows, []);
        assert.deepEqual((await tenantApp.query('SELECT id FROM zero_backup_files')).rows, []);
        assert.deepEqual((await tenantApp.query('SELECT asset_id FROM zero_project_video_assets')).rows, [{ asset_id: 'tenant-video' }]);
        assert.deepEqual((await tenantApp.query('SELECT user_id FROM zero_user_app_state')).rows, [{ user_id: tenant }]);
        const deleted = await tenantApp.query("DELETE FROM zero_project_video_assets WHERE asset_id='admin-video' RETURNING asset_id");
        assert.deepEqual(deleted.rows, []);
        await tenantApp.exec('SET row_security = off');
        await assert.rejects(tenantApp.query('SELECT asset_id FROM zero_project_video_assets'), { code: '42501' });
      } finally {
        await tenantApp.close();
      }
    } finally {
      await db.close();
    }
  });
}
