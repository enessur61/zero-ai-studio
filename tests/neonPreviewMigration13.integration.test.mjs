import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectOrApplyPreviewMigration13 } from '../deploy/neon-preview-migration-13.ts';
import { getZeroSchemaMigrationChecksum, ZERO_SCHEMA_MIGRATIONS } from '../server/schemaMigrations.ts';

const engine = process.env.ZERO_ISOLATED_POSTGRES_MODULE;
const v12 = ZERO_SCHEMA_MIGRATIONS.find(migration => migration.version === 12);
const v13 = ZERO_SCHEMA_MIGRATIONS.find(migration => migration.version === 13);
const originalGuard = v12.sql.match(/CREATE OR REPLACE FUNCTION zero_trust\.guard_verification_record_insert\(\)[\s\S]*?\$function\$;/)[0];

test('Preview applies the original v13 transactionally, verifies both ledgers and never fills a partial ledger',
  { skip: !engine }, async () => {
    const { PGlite } = await import(engine);
    const bootstrap = new PGlite();
    let data;
    try {
      await bootstrap.exec('CREATE ROLE neondb_owner LOGIN BYPASSRLS');
      await bootstrap.exec('CREATE DATABASE zero_preview_recovery OWNER neondb_owner');
      data = await bootstrap.dumpDataDir('none');
    } finally {
      await bootstrap.close();
    }

    const db = new PGlite({ database: 'zero_preview_recovery', loadDataDir: data });
    const client = {
      query: (sql, params) => sql === v13.sql ? db.exec(sql) : db.query(sql, params),
    };
    const entries = async () => (await db.query(`
      SELECT (SELECT count(*)::int FROM zero_schema_migrations WHERE version=13) AS local,
        (SELECT count(*)::int FROM zero_schema_global_migrations WHERE version=13) AS global
    `)).rows[0];
    try {
      await db.exec(`
        SET SESSION AUTHORIZATION neondb_owner;
        CREATE TABLE zero_app_state (id text PRIMARY KEY, payload jsonb, revision bigint);
        INSERT INTO zero_app_state VALUES ('primary', '{"projects":[],"characters":[]}', 90);
        CREATE TABLE zero_schema_migrations (version integer PRIMARY KEY, name text, checksum char(64));
        CREATE TABLE zero_schema_global_migrations (LIKE zero_schema_migrations INCLUDING ALL);
        CREATE SCHEMA zero_trust;
        CREATE FUNCTION zero_trust.current_workload_identity() RETURNS text LANGUAGE sql AS $$ SELECT 'fixture-verifier'::text $$;
        CREATE FUNCTION zero_trust.current_service_role() RETURNS text LANGUAGE sql AS $$ SELECT 'RESULT_VERIFIER'::text $$;
        CREATE TABLE zero_trust.evidence_register (evidence_id integer, content_digest bytea, verification_status text);
        CREATE TABLE zero_trust.receipts (receipt_id integer, dsse_pae_digest bytea, status text);
        CREATE TABLE zero_trust.evidence_verification_records (evidence_id integer, content_digest bytea, verifier_identity text, attestation_digest bytea);
        CREATE TABLE zero_trust.receipt_verification_records (receipt_id integer, payload_digest bytea, verifier_identity text, attestation_digest bytea);
        INSERT INTO zero_trust.evidence_register VALUES (1, '\\x01', 'PENDING');
        INSERT INTO zero_trust.receipts VALUES (1, '\\x02', 'PENDING_VERIFICATION');
        DO $$ BEGIN
          FOR i IN 1..29 LOOP EXECUTE format('CREATE TABLE zero_trust.fixture_%s(id integer)',i); END LOOP;
        END $$;
        DO $$ DECLARE n name; BEGIN
          FOR n IN SELECT tablename FROM pg_tables WHERE schemaname='zero_trust' LOOP
            EXECUTE format('ALTER TABLE zero_trust.%I ENABLE ROW LEVEL SECURITY',n);
            EXECUTE format('ALTER TABLE zero_trust.%I FORCE ROW LEVEL SECURITY',n);
          END LOOP;
        END $$;
        ${originalGuard}
        CREATE TRIGGER zero_trust_evidence_verification_record_ingest BEFORE INSERT
          ON zero_trust.evidence_verification_records FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_verification_record_insert();
        CREATE TRIGGER zero_trust_receipt_verification_record_ingest BEFORE INSERT
          ON zero_trust.receipt_verification_records FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_verification_record_insert();
      `);
      for (const migration of ZERO_SCHEMA_MIGRATIONS.filter(migration => migration.version < 13)) {
        const values = [migration.version, migration.name, getZeroSchemaMigrationChecksum(migration)];
        await db.query('INSERT INTO zero_schema_migrations VALUES ($1,$2,$3)', values);
        if (migration.scope === 'database') await db.query('INSERT INTO zero_schema_global_migrations VALUES ($1,$2,$3)', values);
      }

      assert.deepEqual(await inspectOrApplyPreviewMigration13(client, 'inspect'),
        { status: 'pending', publicExecuteBefore: true, revision: 90 });
      assert.deepEqual(await entries(), { local: 0, global: 0 });

      let replacementExecuted = false;
      const failedVerification = { async query(sql, params) {
        if (sql === v13.sql) replacementExecuted = true;
        const result = await client.query(sql, params);
        if (replacementExecuted && sql.includes("p.prorettype = 'trigger'")) result.rows[0].compatible = false;
        return result;
      } };
      await assert.rejects(inspectOrApplyPreviewMigration13(failedVerification, 'apply'), /Guard, Trigger/);
      assert.equal(replacementExecuted, true);
      assert.deepEqual(await entries(), { local: 0, global: 0 });
      assert.equal((await inspectOrApplyPreviewMigration13(client, 'inspect')).publicExecuteBefore, true);

      assert.equal((await inspectOrApplyPreviewMigration13(client, 'apply')).status, 'applied');
      assert.deepEqual(await entries(), { local: 1, global: 1 });
      await db.exec(`
        INSERT INTO zero_trust.evidence_verification_records VALUES (1,'\\x01','fixture-verifier',decode(repeat('00',32),'hex'));
        INSERT INTO zero_trust.receipt_verification_records VALUES (1,'\\x02','fixture-verifier',decode(repeat('00',32),'hex'));
      `);
      const noReplay = { query(sql, params) {
        assert.notEqual(sql, v13.sql, 'already applied migration must not run again');
        return db.query(sql, params);
      } };
      assert.deepEqual(await inspectOrApplyPreviewMigration13(noReplay, 'apply'),
        { status: 'applied', publicExecuteBefore: false, revision: 90 });
      await db.query('DELETE FROM zero_schema_global_migrations WHERE version=13');
      await assert.rejects(inspectOrApplyPreviewMigration13(noReplay, 'apply'), /nur in einem Ledger/);
      assert.deepEqual(await entries(), { local: 1, global: 0 });
      assert.deepEqual((await db.query("SELECT revision::int FROM zero_app_state WHERE id='primary'")).rows, [{ revision: 90 }]);
    } finally {
      await db.close();
    }
  });
