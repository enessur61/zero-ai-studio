import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getPostgresPool, PersistentStateConflictError } from '../server/persistence.ts';
import { assertRestrictedDatabaseRuntime, usesRestrictedDatabaseRuntime } from '../server/restrictedDatabaseRuntime.ts';
import { getZeroSchemaMigrationChecksum, ZERO_SCHEMA_MIGRATIONS } from '../server/schemaMigrations.ts';
import { getDbRevision, loadDb, saveDb } from '../server/store.ts';

test('verified preview reads normalize in memory, never seed, and still protect explicit saves by revision', async t => {
  const original = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://test.invalid/fixture';
  const pool = getPostgresPool();
  t.after(async () => {
    if (original === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = original;
    await pool.end();
  });
  let visible = true;
  let trusted = true;
  let revision = 90;
  let database = 'zero_preview_recovery';
  const payload = {
    projects: [], characters: [], models: [],
    budgetGuard: { budgetLimitEur: 0, paidProvidersDisabled: true, freeQuotaUsage: {} },
  };
  const snapshot = structuredClone(payload);
  const ledger = ZERO_SCHEMA_MIGRATIONS.map(m => ({
    version: m.version, name: m.name, checksum: getZeroSchemaMigrationChecksum(m),
  }));
  t.mock.method(pool, 'query', async (sql: string) => {
    if (sql.includes('AS safe')) return { rows: [{ safe: trusted, database_name: database }] };
    if (sql.includes('AS privileges_ok')) return { rows: [{ privileges_ok: true }] };
    if (sql.includes('AS principal')) return { rows: [{ principal: 'admin:primary' }] };
    if (sql.includes('FROM public.zero_schema_migrations')) return { rows: ledger };
    if (sql.startsWith('SELECT payload, revision')) return { rows: visible ? [{ payload, revision }] : [] };
    assert.fail('Unexpected pool query');
  });
  const transactions: string[] = [];
  t.mock.method(pool, 'connect', async () => ({
    release() {},
    async query(sql: string, values: unknown[] = []) {
      if (sql.startsWith('SELECT revision FROM')) return { rows: [{ revision }] };
      if (sql.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [] };
      if (sql.startsWith('UPDATE zero_app_state')) {
        if (values[1] !== revision) return { rows: [] };
        transactions.push('UPDATE');
        return { rows: [{ revision: ++revision }] };
      }
      assert.ok(['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql), 'Unexpected state mutation');
      transactions.push(sql);
      return { rows: [] };
    },
  }));
  await assertRestrictedDatabaseRuntime(pool, 'zero_preview_app');
  const [a, b] = await Promise.all([loadDb(), loadDb()]);
  assert.notEqual(a, b);
  assert.ok(a.continuity && a.backupConfig && a.models.length > 0);
  assert.deepEqual(payload, snapshot);
  assert.deepEqual(transactions, []);
  assert.equal(getDbRevision(a), 90);
  assert.equal(getDbRevision(b), 90);
  visible = false;
  await assert.rejects(loadDb(), /Preview.*Datenstand/);
  assert.deepEqual(transactions, []);
  visible = true;
  await saveDb(a);
  assert.equal(getDbRevision(a), 91);
  await assert.rejects(saveDb(b), PersistentStateConflictError);
  assert.deepEqual(transactions, ['BEGIN', 'UPDATE', 'COMMIT', 'BEGIN', 'ROLLBACK']);

  // A subsequent verification for another target must not retain preview semantics.
  database = 'neondb';
  await assertRestrictedDatabaseRuntime(pool, 'zero_main_app');
  assert.equal(getDbRevision(await loadDb()), 92);
  trusted = false;
  await assert.rejects(assertRestrictedDatabaseRuntime(pool, 'zero_main_app'), /Datenbankrolle/);
  assert.equal(usesRestrictedDatabaseRuntime(pool), false);
});
