import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { createApplicationPool, ZERO_RUNTIME_GRANTS } from '../server/databaseRuntime.ts';

const url = new URL(process.env.DATABASE_URL || 'postgresql://invalid');
assert.equal(process.env.ZERO_POSTGRES_TESTS, 'true', 'Explicit local PostgreSQL test opt-in is required');
assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname) && !url.search && url.protocol === 'postgresql:',
  'Only use an isolated loopback PostgreSQL cluster without URL overrides');

test('existing schema with a dedicated runtime login, real server, reconnect and migration fence', { timeout: 90000 }, async () => {
  const nonce = randomBytes(9).toString('hex');
  const role = 'zero_dml_' + nonce;
  const schema = 'zero_runtime_' + nonce;
  const password = randomBytes(24).toString('hex');
  const session = randomBytes(32).toString('hex');
  const admin = new Pool({ connectionString: url.href });
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = String(probe.address().port);
  await new Promise(resolve => probe.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  let child, close, output, createdRole = false, createdSchema = false;
  async function start(env) {
    output = '';
    child = spawn(process.execPath, ['--import','tsx','server.ts'], {
      env: { PATH: process.env.PATH, NODE_ENV: 'production', PORT: port,
        ZERO_ADMIN_PASSWORD: password, ZERO_SESSION_SECRET: session, ZERO_OPENCODE_ENABLED: 'false',
        ZERO_COST_GUARD_DAILY_REQUEST_LIMIT: '5', ...env },
      stdio: ['ignore','pipe','pipe'],
    });
    close = once(child, 'close');
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', chunk => { output = (output + chunk).slice(-4096); });
    }
    for (let i = 0; i < 160 && child.exitCode === null; i++) {
      if ((await fetch(origin + '/api/live').catch(() => undefined))?.ok) return true;
      await delay(65);
    }
    return false;
  }
  async function stop() {
    if (child && child.exitCode === null) child.kill();
    await close;
    child = undefined;
  }
  const fixture = new URL(url);
  fixture.searchParams.set('options', '-c search_path=' + schema);
  const login = new URL(fixture);
  login.username = role;
  login.password = randomBytes(20).toString('hex');
  const env = {
    DATABASE_URL: login.href, ZERO_DEPLOYMENT_ROLE: 'preview', ZERO_DB_EXPECTED_NAME: url.pathname.slice(1),
    ZERO_PREVIEW_PRODUCTION_DB_NAME: 'separate_main', ZERO_DB_EXPECTED_HOST: url.hostname,
    ZERO_DB_EXPECTED_ROLE: role, ZERO_DB_EXPECTED_SCHEMA: schema,
  };
  const runtime = createApplicationPool(env, { max: 1, maxUses: 1 });
  try {
    await admin.query('CREATE SCHEMA ' + schema);
    createdSchema = true;
    assert.ok(await start({ DATABASE_URL: fixture.href }), output);
    await stop();
    await admin.query("CREATE ROLE " + role + " LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '" + login.password + "'");
    createdRole = true;
    await admin.query('GRANT USAGE ON SCHEMA ' + schema + ' TO ' + role);
    await admin.query('GRANT SELECT ON public.zero_schema_global_migrations TO ' + role);
    await admin.query('GRANT USAGE ON SEQUENCE ' + schema + '.zero_cost_audit_events_id_seq TO ' + role);
    for (const [grants, tables] of Object.entries(ZERO_RUNTIME_GRANTS)) {
      await admin.query('GRANT ' + grants + ' ON ' + tables.map(t => schema + '.' + t).join(',') + ' TO ' + role);
    }
    const identity = await runtime.query('SELECT session_user AS login,current_user AS effective');
    assert.deepEqual(identity.rows[0], { login: role, effective: role });
    await assert.rejects(runtime.query('CREATE TABLE disallowed_ddl (id int)'), {code:'42501'});
    await assert.rejects(runtime.query('UPDATE zero_schema_migrations SET checksum = checksum'), {code:'42501'});
    await admin.query('GRANT UPDATE ON ' + schema + '.zero_schema_migrations TO ' + role);
    await assert.rejects(runtime.query('SELECT 1'), /Tabellenrechte/);
    await admin.query('REVOKE UPDATE ON ' + schema + '.zero_schema_migrations FROM ' + role);
    const removed = await admin.query('DELETE FROM ' + schema + '.zero_schema_migrations WHERE version=13 RETURNING *');
    assert.equal(removed.rowCount, 1);
    assert.equal(await start(env), false, 'must stop before app boot with pending migration 13');
    await stop();
    assert.match(output, /Migrationen fehlen/);
    assert.ok(!output.includes(login.password));
    assert.equal((await admin.query('SELECT 1 FROM ' + schema + '.zero_schema_migrations WHERE version=13')).rowCount, 0);
    const migration = removed.rows[0];
    await admin.query('INSERT INTO ' + schema + '.zero_schema_migrations(version,name,checksum,applied_at) VALUES (13,$1,$2,$3)',
      [migration.name,migration.checksum,migration.applied_at]);
    assert.ok(await start(env), output);
    const read = async response => {
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body) + output);
      return body;
    };
    assert.equal((await read(await fetch(origin + '/api/health'))).ok, true);
    const headers = { origin,'content-type':'application/json' };
    const auth = await fetch(origin + '/api/auth/login', { method:'POST', headers, body: JSON.stringify({ password }) });
    await read(auth);
    headers.cookie = auth.headers.get('set-cookie').split(';')[0];
    const post = async (path, body) => read(await fetch(origin + '/api/' + path, { method:'POST', headers, body:JSON.stringify(body) }));
    const project = (await post('projects', {title:'Runtime only', scenes:[]})).project;
    assert.equal((await post('system/cost-guard/pause', {paused:true})).paused, true);
    await stop();
    assert.ok(await start(env), output);
    const reloaded = await read(await fetch(origin + '/api/projects', { headers }));
    assert.ok(reloaded.projects.some(p => p.id === project.id));
    assert.equal((await read(await fetch(origin + '/api/system/cost-guard', { headers }))).paused, true);
    await post('auth/logout', {});
    assert.equal((await fetch(origin + '/api/projects', { headers })).status, 401);
  } finally {
    await stop();
    await runtime.end();
    if (createdRole) {
      await admin.query('REVOKE SELECT ON public.zero_schema_global_migrations FROM ' + role);
    }
    if (createdSchema) await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    if (createdRole) await admin.query('DROP ROLE ' + role);
    await admin.end();
  }
});
