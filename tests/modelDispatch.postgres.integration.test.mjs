import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { routingEnvironment } from './modelRoutingFixture.ts';

const modelId = 'gemini-3.8-flash';

// Real API, SDK, database, session and quota ledger. Only the provider's
// transport is a fixture. No provider credentials or network access required.
function installFixture() {
  globalThis.fetch = async (target, init) => {
    const url = new URL(target instanceof Request ? target.url : target);
    if (url.hostname !== 'generativelanguage.googleapis.com' || !url.pathname.endsWith(':streamGenerateContent')) {
      console.log('UNEXPECTED_TEST_DISPATCH');
      throw new Error('Unapproved provider route');
    }
    console.log('TEST_GEMINI_STREAM');
    const interrupted = String(init.body).includes('unterbrochen');
    const candidate = (text, finishReason) => 'data: ' + JSON.stringify({
      candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason }],
    }) + '\n\n';
    return new Response(candidate('ZE') + (interrupted ? '' : candidate('RO', 'STOP')), {
      headers: { 'content-type': 'text/event-stream' },
    });
  };
}

test('current receipts gate dispatch and only completed chat streams reach history, including after restore', async () => {
  if (process.env.ZERO_POSTGRES_TESTS !== 'true') throw new Error('Local PostgreSQL test flag required');
  const database = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname));
  const schema = 'zero_dispatch_test_' + randomBytes(8).toString('hex');
  const admin = new Pool({ connectionString: database.href });
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = String(listener.address().port);
  const origin = 'http://127.0.0.1:' + port;
  await new Promise(resolve => listener.close(resolve));
  await admin.query('CREATE SCHEMA ' + schema);
  database.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: database.href });
  const password = randomUUID();
  const preloader = 'data:text/javascript,' + encodeURIComponent('(' + installFixture.toString() + ')()');
  const child = spawn(process.execPath, ['--import', preloader, '--import', 'tsx', 'server.ts'], {
    env: { ...routingEnvironment, PATH: process.env.PATH, NODE_ENV: 'production', PORT: port, DATABASE_URL: database.href,
      ZERO_ADMIN_PASSWORD: password, ZERO_SESSION_SECRET: randomBytes(32).toString('hex'), ZERO_OPENCODE_ENABLED: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stopped = once(child, 'close');
  let logs = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { logs = (logs + chunk).slice(-6000); });
  try {
    let ready = false;
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      if ((await fetch(origin + '/api/live').catch(() => undefined))?.ok) { ready = true; break; }
      await delay(100);
    }
    assert.ok(ready, logs);
    let cookie = '';
    async function request(path, body, status = 200, key = randomUUID()) {
      const response = await fetch(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET', headers: { origin, cookie, 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify(body),
      });
      if (path === 'auth/login') cookie = response.headers.get('set-cookie')?.split(';')[0];
      const data = await response.json();
      assert.equal(response.status, status, path + ' ' + JSON.stringify(data).slice(0, 250));
      return data;
    }
    const current = async () => (await pool.query('SELECT payload FROM zero_app_state')).rows[0].payload;
    const seed = async (id, patch) => {
      const db = await current();
      const model = db.models.find(m => m.id === id);
      Object.assign(model, { enabled: true, status: 'FUNKTIONIERT', testPassed: true, lastTestedAt: new Date().toISOString() }, patch);
      if (db.budgetGuard.freeQuotaUsage[id]) db.budgetGuard.freeQuotaUsage[id].lastResetDate = new Date().toISOString().slice(0, 10);
      await pool.query('UPDATE zero_app_state SET payload=$1, revision=revision+1', [db]);
    };
    await request('brain/chat', { message: 'Test' }, 401);
    await request('auth/login', { password });
    await request('models');
    const old = { lastTestedAt: new Date(Date.now() - 90_000_000).toISOString() };
    await seed('cloudflare-glm-4.7-flash', old);
    await seed('flux-1-schnell-free', old);
    await seed('cloudflare-moondream-3.1-9b-a2b', { license: 'Apache 2.0' });
    await seed(modelId, { version: 'previous-deployment' });
    assert.ok((await request('models')).models.filter(m => m.executionMode === 'FREE CLOUD').every(m => !m.enabled));
    await request('models/cloudflare-glm-4.7-flash/toggle', {}, 409);
    await request('brain/chat', { message: 'Gib Code aus.' }, 503);
    await request('image/generate', { prompt: 'Rote Vase' }, 503);
    await request('characters', { name: 'Nina', generateReference: true });
    assert.doesNotMatch(logs, /TEST_DISPATCH|TEST_GEMINI_STREAM/);
    await seed(modelId);
    const checkpoint = (await request('system/backup', {})).backup.id;
    const zip = (await request('system/zip-backups', {})).backup.id;
    const originalCount = (await current()).chatHistory.length;
    const key = randomUUID();
    const short = { message: 'unterbrochen', modelId };
    await request('brain/chat', short, 400, key);
    await request('brain/chat', short, 400, key);
    assert.equal((await current()).chatHistory.length, originalCount);
    assert.equal((logs.match(/TEST_GEMINI_STREAM/g) ?? []).length, 1, logs);
    const success = await request('brain/chat', { message: 'Hallo', modelId });
    assert.equal(success.reply, 'ZERO');
    assert.equal(success.modelUsed, modelId);
    assert.equal((await current()).chatHistory.length, originalCount + 2);
    assert.equal((logs.match(/TEST_GEMINI_STREAM/g) ?? []).length, 2);
    assert.doesNotMatch(logs, /UNEXPECTED_TEST_DISPATCH/);
    const operations = await pool.query('SELECT status FROM zero_cost_operations WHERE model_id=$1 ORDER BY status', [modelId]);
    assert.deepEqual(operations.rows.map(r => r.status), ['SUCCEEDED', 'UNKNOWN']);
    assert.equal((await pool.query('SELECT requests_used FROM zero_cost_daily_budget')).rows[0].requests_used, 2);
    await request('models/' + modelId + '/toggle', {});
    const quota = (await current()).budgetGuard.freeQuotaUsage[modelId];
    assert.equal(quota.requestsToday, 2);
    for (const [path, body] of [['system/restore', { backupId: checkpoint }], ['system/zip-backups/' + zip + '/restore', {}]]) {
      await request(path, body);
      const restored = await current();
      assert.deepEqual(restored.budgetGuard.freeQuotaUsage[modelId], quota);
      assert.equal(restored.models.find(m => m.id === modelId).enabled, false);
      await request('brain/chat', { message: 'Hallo', modelId }, 503);
    }
    assert.equal((logs.match(/TEST_GEMINI_STREAM/g) ?? []).length, 2);
  } finally {
    child.kill();
    await stopped;
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  }
});
