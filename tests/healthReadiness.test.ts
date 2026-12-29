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
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the in-process HTTP fixture cannot bind a port, inherit a deployment or open a database', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'zero-http-fixture-'));
  const run = (extra: Record<string, string>) => spawnSync(process.execPath, [
    '--import', import.meta.resolve('tsx'), '--input-type=module', '--eval',
    `import { Server } from 'node:net';
     Server.prototype.listen = () => { throw Error('unexpected network listener') };
     const api = await import(${JSON.stringify(import.meta.resolve('../server.ts'))});
     if (typeof api.localTestHandler !== 'function') throw Error('missing test handler');`,
  ], {
    cwd, timeout: 15_000, encoding: 'utf8',
    env: { NODE_ENV: 'test', ZERO_HTTP_TEST_HANDLER: '1', ZERO_OPENCODE_ENABLED: 'false', ...extra },
  });
  try {
    const isolated = run({});
    assert.equal(isolated.status, 0, isolated.stderr.slice(0, 500));
    for (const extra of [{ NODE_ENV: 'production' }, { DATABASE_URL: 'unusable' }, { RENDER_SERVICE_NAME: 'zero-preview' }]) {
      const result = run(extra);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /isolierten HTTP-Test/);
    }
    assert.deepEqual(readdirSync(cwd), []);
  } finally { rmSync(cwd, { force: true, recursive: true }); }
});
import { assertStartupDatabaseTarget, databaseTargetPolicy } from '../server/databaseTargetGuard.ts';

const previewEnv = {
  RENDER_SERVICE_NAME: 'zero-ai-studio-pr115-preview',
  DATABASE_URL: 'postgresql://test.invalid/zero_preview',
  ZERO_DB_EXPECTED_NAME: 'zero_preview',
  ZERO_PREVIEW_PRODUCTION_DB_NAME: 'zero_main',
  ZERO_DB_EXPECTED_ROLE: 'zero_preview_writer',
  ZERO_DB_EXPECTED_SCHEMA: 'public',
};
const previewIdentity = { database: 'zero_preview', role: 'zero_preview_writer', schema: 'public' };

test('legacy main startup remains compatible; explicit binding requires a valid name', async () => {
  assert.equal(databaseTargetPolicy({ RENDER_SERVICE_NAME: 'zero-ai-studio' }), undefined);
  await assertStartupDatabaseTarget({}, async () => { throw new Error('unexpected query'); });
  assert.throws(() => databaseTargetPolicy({ ZERO_DEPLOYMENT_ROLE: 'production' }), /Datenbankname/);
  assert.throws(() => databaseTargetPolicy({ ZERO_DB_EXPECTED_NAME: 'postgres://secret' }), /Datenbankname/);
  await assertStartupDatabaseTarget({ ZERO_DEPLOYMENT_ROLE: 'production', ZERO_DB_EXPECTED_NAME: 'zero_main', DATABASE_URL: 'postgresql://test.invalid/zero_main' }, async () => ({ ...previewIdentity, database: 'zero_main' }));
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
  for (const change of [{ role: 'zero_main_writer' }, { schema: 'unexpected' }, { schema: null }]) {
    await assert.rejects(assertStartupDatabaseTarget(previewEnv, async () => ({ ...previewIdentity, ...change })), /Rolle oder Schema/);
  }
});

test('database identity failure does not expose credentials', async () => {
  await assert.rejects(assertStartupDatabaseTarget(previewEnv, async () => {
    throw new Error('postgres://super-secret@example.com/zero_preview');
  }), error => error instanceof Error && !error.message.includes('super-secret') && /nicht geprueft/.test(error.message));
});

test('a pinned production connection checks the host before connecting and verifies role and schema', async () => {
  const env = {
    ZERO_DEPLOYMENT_ROLE: 'production',
    ZERO_DB_EXPECTED_NAME: 'neondb',
    ZERO_DB_EXPECTED_ROLE: 'zero_app',
    ZERO_DB_EXPECTED_SCHEMA: 'public',
    ZERO_DB_EXPECTED_HOST: 'production.example.test',
    DATABASE_URL: 'postgresql://zero_app@production.example.test/neondb?sslmode=verify-full',
  };
  const identity = { database: 'neondb', role: 'zero_app', schema: 'public' };
  await assertStartupDatabaseTarget(env, async () => identity);
  for (const change of [{ role: 'neondb_owner' }, { schema: 'zero_trust' }]) {
    await assert.rejects(assertStartupDatabaseTarget(env, async () => ({ ...identity, ...change })), /Rolle oder Schema/);
  }
  for (const url of [
    'postgresql://zero_app@recovery.example.test/neondb',
    'postgresql://zero_app@production.example.test/neondb?host=recovery.example.test',
    'postgresql://zero_app@production.example.test/neondb?hostaddr=127.0.0.1',
    'invalid-secret-address',
  ]) {
    await assert.rejects(assertStartupDatabaseTarget({ ...env, DATABASE_URL: url }, async () => {
      assert.fail('database connection attempted');
    }), /bestaetigten Host|Verbindungsadresse ist ungueltig/);
  }
  for (const query of ['', '?sslmode=require', '?sslmode=verify-full&sslmode=disable', '?sslmode=verify-full&ssl=false']) {
    await assert.rejects(assertStartupDatabaseTarget({
      ...env, DATABASE_URL: `postgresql://zero_app@production.example.test/neondb${query}`,
    }, async () => assert.fail('database connection attempted')), /TLS verify-full/);
  }
});

test('server invokes the identity fence before schema initialization or listening', () => {
  const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const boot = source.slice(source.indexOf('async function startServer()'));
  const guard = boot.indexOf('await assertStartupDatabaseTarget(');
  assert.ok(guard >= 0);
  assert.ok(boot.indexOf("SELECT current_database() AS database") > guard);
  assert.ok(boot.indexOf('if (process.env.DATABASE_URL)') > guard);
  for (const later of ['await ensureZeroCostResourceSchema', 'await ensurePostgresSchema', 'await authStore().ensureSchema', 'app.listen(']) {
    assert.ok(boot.indexOf(later) > guard, later);
  }
});

test('restricted recovery and main targets cannot be interchanged via labels, URL options or an opt-out', async () => {
  const recover = { ...previewEnv, ZERO_DEPLOYMENT_ROLE: 'preview', ZERO_DB_RESTRICTED_RUNTIME: 'true',
    ZERO_DB_EXPECTED_NAME: 'zero_preview_recovery', ZERO_DB_EXPECTED_ROLE: 'zero_preview_app',
    ZERO_DB_EXPECTED_HOST: 'preview.example.test', ZERO_PREVIEW_PRODUCTION_DB_NAME: 'neondb',
    DATABASE_URL: 'postgresql://zero_preview_app@preview.example.test/zero_preview_recovery?sslmode=verify-full' };
  const main = { ...recover, RENDER_SERVICE_NAME: 'studio', ZERO_DEPLOYMENT_ROLE: 'production',
    ZERO_DB_EXPECTED_NAME: 'neondb', ZERO_DB_EXPECTED_ROLE: 'zero_main_app', ZERO_DB_EXPECTED_HOST: 'main.example.test',
    DATABASE_URL: 'postgresql://zero_main_app@main.example.test/neondb?sslmode=verify-full' };
  for (const env of [recover,main]) {
    const identity = { database: env.ZERO_DB_EXPECTED_NAME, role: env.ZERO_DB_EXPECTED_ROLE, schema: 'public' };
    await assertStartupDatabaseTarget(env, async () => identity);
    for (const change of [
      { ZERO_DB_EXPECTED_ROLE: 'neondb_owner' },
      { ZERO_DB_RESTRICTED_RUNTIME: 'false' }, { ZERO_DB_RESTRICTED_RUNTIME: 'TRUE' },
      { ZERO_DB_EXPECTED_HOST: undefined }, { ZERO_DB_EXPECTED_SCHEMA: 'other' },
      { DATABASE_URL: env.DATABASE_URL + '&user=unconfirmed' },
      { DATABASE_URL: env.DATABASE_URL + '&options=unconfirmed' },
      { DATABASE_URL: env.DATABASE_URL.replace('/'+identity.database+'?', '/unconfirmed?') },
      { DATABASE_URL: env.DATABASE_URL.replace(identity.role+'@','other@') },
      env === recover ? { ZERO_DEPLOYMENT_ROLE:'production', RENDER_SERVICE_NAME:'studio' } :
        { ZERO_DEPLOYMENT_ROLE:'preview', ZERO_PREVIEW_PRODUCTION_DB_NAME:'different' },
    ]) {
      let queried = false;
      await assert.rejects(assertStartupDatabaseTarget({ ...env, ...change }, async () => {
        queried = true; return identity;
      }), /ZERO-Datenbankziel/);
      assert.equal(queried,false);
    }
  }
});
