import assert from 'node:assert/strict';
import { readinessForStage } from '../server/healthReadiness.ts';

assert.deepEqual(readinessForStage('not_configured'), {
  database: 'not_checked',
  authentication: 'not_configured',
  resourceGuard: 'not_checked',
});

assert.deepEqual(readinessForStage('database'), {
  database: 'unavailable',
  authentication: 'not_checked',
  resourceGuard: 'not_checked',
});

assert.deepEqual(readinessForStage('authentication'), {
  database: 'ready',
  authentication: 'unavailable',
  resourceGuard: 'not_checked',
});

assert.deepEqual(readinessForStage('resource_guard'), {
  database: 'ready',
  authentication: 'ready',
  resourceGuard: 'unavailable',
});

assert.deepEqual(readinessForStage('ready'), {
  database: 'ready',
  authentication: 'ready',
  resourceGuard: 'ready',
});

console.log('Health readiness stage tests passed.');

// The startup target check is intentionally read-only and has no pg dependency.
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertStartupDatabaseTarget, databaseTargetPolicy } from '../server/databaseTargetGuard.ts';

const previewEnv = {
  RENDER_SERVICE_NAME: 'zero-ai-studio-pr115-preview',
  DATABASE_URL: 'postgresql://zero_preview_writer@test.invalid/zero_preview?sslmode=verify-full',
  ZERO_DB_EXPECTED_HOST: 'test.invalid',
  ZERO_DB_EXPECTED_NAME: 'zero_preview',
  ZERO_PREVIEW_PRODUCTION_DB_NAME: 'zero_main',
  ZERO_DB_EXPECTED_ROLE: 'zero_preview_writer',
  ZERO_DB_EXPECTED_SCHEMA: 'public',
};
const previewIdentity = { database: 'zero_preview', role: 'zero_preview_writer', login: 'zero_preview_writer', schema: 'public' };

test('legacy main startup remains compatible; explicit binding requires a valid name', async () => {
  assert.equal(databaseTargetPolicy({ RENDER_SERVICE_NAME: 'zero-ai-studio' }), undefined);
  await assertStartupDatabaseTarget({}, async () => { throw new Error('unexpected query'); });
  assert.throws(() => databaseTargetPolicy({ ZERO_DEPLOYMENT_ROLE: 'production' }), /Datenbankname/);
  assert.throws(() => databaseTargetPolicy({ ZERO_DB_EXPECTED_NAME: 'postgres://secret' }), /Datenbankname/);
  await assertStartupDatabaseTarget({ ZERO_DB_EXPECTED_NAME: 'zero_main', DATABASE_URL: 'postgresql://test.invalid/zero_main' }, async () => ({ ...previewIdentity, database: 'zero_main' }));
  const main = { ...previewEnv, ZERO_DEPLOYMENT_ROLE: 'production', RENDER_SERVICE_NAME: 'main',
    ZERO_PREVIEW_PRODUCTION_DB_NAME: undefined, ZERO_DB_EXPECTED_NAME: 'zero_main',
    DATABASE_URL: previewEnv.DATABASE_URL.replace('/zero_preview?', '/zero_main?') };
  await assertStartupDatabaseTarget(main, async () => ({ ...previewIdentity, database: 'zero_main' }));
  await assert.rejects(assertStartupDatabaseTarget(main, async () => ({ ...previewIdentity, database: 'zero_main', login: 'owner' })), /Login/);
});

test('preview cannot start with missing, equal or invalid database identities', async () => {
  for (const env of [
    { RENDER_SERVICE_NAME: previewEnv.RENDER_SERVICE_NAME },
    { RENDER_EXTERNAL_HOSTNAME: 'zero-ai-studio-pr115-preview.onrender.com' },
    { ZERO_DEPLOYMENT_ROLE: 'preview' },
    { IS_PULL_REQUEST: 'true', ZERO_DEPLOYMENT_ROLE: 'production' },
    { ...previewEnv, ZERO_PREVIEW_PRODUCTION_DB_NAME: 'zero_preview' },
    { ...previewEnv, ZERO_PREVIEW_PRODUCTION_DB_NAME: '' },
    { ...previewEnv, ZERO_DB_EXPECTED_ROLE: undefined },
    { ...previewEnv, ZERO_DB_EXPECTED_HOST: 'other.invalid' },
    { ...previewEnv, ZERO_DB_EXPECTED_HOST: undefined },
    ...['host=foreign.invalid', 'sslmode=disable', 'options=-c%20role=owner', 'user=owner', 'database=zero_main'].map(
      option => ({ ...previewEnv, DATABASE_URL: previewEnv.DATABASE_URL + '&' + option })),
    { ...previewEnv, DATABASE_URL: previewEnv.DATABASE_URL.split('?')[0] },
    { ...previewEnv, ZERO_DB_EXPECTED_SCHEMA: 'https://secret' },
    { ...previewEnv, ZERO_DEPLOYMENT_ROLE: 'production' },
    { ...previewEnv, ZERO_DEPLOYMENT_ROLE: 'unknown' },
  ]) {
    let queries = 0;
    await assert.rejects(assertStartupDatabaseTarget(env, async () => { queries++; return previewIdentity; }), /ZERO-Datenbankziel/);
    assert.equal(queries, 0);
  }
});

test('a configured preview can never fall back to local-file storage', async () => {
  for (const url of [undefined, '', ' ']) {
    await assert.rejects(assertStartupDatabaseTarget({ ...previewEnv, DATABASE_URL: url }, async () => {
      assert.fail('database connection attempted');
    }), /DATABASE_URL fehlt/);
  }
  await assertStartupDatabaseTarget({ ...previewEnv, RENDER_SERVICE_NAME: 'branch-name', IS_PULL_REQUEST: 'true' }, async () => previewIdentity);
});

test('actual PostgreSQL identity is checked before accepting the target', async () => {
  let queries = 0;
  await assertStartupDatabaseTarget(previewEnv, async () => { queries++; return previewIdentity; });
  assert.equal(queries, 1);
  for (const actual of ['zero_main', 'ZERO_PREVIEW', undefined, null]) {
    await assert.rejects(assertStartupDatabaseTarget(previewEnv, async () => ({ ...previewIdentity, database: actual })), /nicht auf die bestaetigte Datenbank/);
  }
  for (const change of [{ login: 'owner' }, { role: 'zero_main_writer' }, { schema: 'unexpected' }, { schema: null }]) {
    await assert.rejects(assertStartupDatabaseTarget(previewEnv, async () => ({ ...previewIdentity, ...change })), /Rolle oder Schema/);
  }
});

test('database identity failure does not expose credentials', async () => {
  await assert.rejects(assertStartupDatabaseTarget(previewEnv, async () => {
    throw new Error('postgres://super-secret@example.com/zero_preview');
  }), error => error instanceof Error && !error.message.includes('super-secret') && /nicht geprueft/.test(error.message));
});

test('server invokes the identity fence before schema initialization or listening', () => {
  const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const boot = source.slice(source.indexOf('async function startServer()'));
  const guard = boot.indexOf('databaseTargetPolicy(process.env)');
  assert.ok(guard >= 0);
  const firstQuery = boot.indexOf("await database.query('SELECT 1')");
  assert.ok(firstQuery > guard);
  assert.ok(boot.indexOf('if (process.env.DATABASE_URL)') > guard);
  for (const later of ['await ensureZeroCostResourceSchema', 'await ensurePostgresSchema', 'await authStore().ensureSchema', 'app.listen(']) {
    assert.ok(boot.indexOf(later) > firstQuery, later);
  }
});
