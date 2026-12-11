import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { Pool } from 'pg';
import { createProjectVideoAssetStore } from '../server/projectVideoStore.ts';
import { readBackupFile } from '../server/persistence.ts';
import { signAppZip } from '../server/versionedZipBackup.ts';
import { buildFullProjectZip, verifyZipBuffer } from '../server/zipExporter.ts';

const databaseUrl = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid');
assert.equal(process.env.ZERO_POSTGRES_TESTS, 'true', 'Explicit local PostgreSQL test opt-in is required');
assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'Use isolated loopback PostgreSQL');

test('external App-ZIP through the production HTTP server and PostgreSQL', { timeout: 120_000 }, async () => {
  const legacyState = {
    models: [], memories: [], characters: [], projects: [], chatHistory: [], automationRuns: [], backups: [],
    budgetGuard: { auditLog: [], freeQuotaUsage: {} },
    backupConfig: { currentVersion: '1.0.0', changelogHistory: [], zipBackups: [] },
    settings: { preferredVideoDurationSec: 80, offlineFirstPreferLocal: true },
  };
  const legacy = (await buildFullProjectZip(process.cwd(), {
    'data/zero-studio-db.json': Buffer.from(JSON.stringify(legacyState)),
    'data/project-video-manifest.json': Buffer.from('{"version":1,"assets":[]}'),
  })).buffer;
  const schema = 'zero_zip_import_test_' + randomBytes(8).toString('hex');
  const admin = new Pool({ connectionString: databaseUrl.href });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  databaseUrl.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: databaseUrl.href });
  const principalHash = createHash('sha256').update('zero-admin').digest('hex');
  const key = randomBytes(32).toString('hex');
  const password = randomBytes(18).toString('hex');
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production', PORT: String(port), DATABASE_URL: databaseUrl.href,
      ZERO_ADMIN_PASSWORD: password, ZERO_SESSION_SECRET: key, ZERO_OPENCODE_ENABLED: 'false',
      ZERO_APP_ZIP_TRUSTED_SHA256: createHash('sha256').update(legacy).digest('hex'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stopped = once(child, 'close');
  let logs = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { logs = (logs + chunk).slice(-6000); });
  }

  try {
    let ready = false;
    for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) {
      if ((await fetch(origin + '/api/live').catch(() => undefined))?.ok) {
        ready = true;
        break;
      }
      await delay(100);
    }
    assert.ok(ready, logs);
    const login = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const request = (path, options = {}) => fetch(origin + '/api/' + path, {
      ...options, headers: { origin, cookie, ...options.headers },
    });
    const read = async (response, status = 200) => {
      const body = await response.json();
      assert.equal(response.status, status, JSON.stringify(body));
      return body;
    };
    const upload = (action, bytes, headers = {}) => request('system/zip-import/' + action, {
      method: 'POST', body: bytes, headers: { 'content-type': 'application/zip', ...headers },
    });
    const snapshot = async () => (await pool.query('SELECT payload, revision FROM zero_app_state')).rows[0];
    const projectResponse = await request('projects', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Archived project', scenes: [{ id: 'import-scene', title: 'Scene', durationSec: 10 }] }),
    });
    const { project } = await read(projectResponse);
    const sceneId = project.scenes[0].id;
    const videos = createProjectVideoAssetStore(pool);
    const oldBytes = Buffer.alloc(2048, 41);
    oldBytes.write('ftyp', 4, 'ascii');
    const original = await videos.put({ principalHash, projectId: project.id, sceneId, contentType: 'video/mp4', payload: oldBytes });
    const exported = await request('system/export-zip');
    assert.equal(exported.status, 200);
    const archive = Buffer.from(await exported.arrayBuffer());
    const zipped = verifyZipBuffer(archive);
    assert.ok(zipped.result.valid);
    const originalManifest = JSON.parse(zipped.extractedFiles.get('data/project-video-manifest.json').toString());
    assert.equal(originalManifest.assets[0].id, original.id);

    const unsignedFiles = Object.fromEntries(zipped.extractedFiles);
    const malformedFiles = { ...unsignedFiles };
    delete malformedFiles['data/project-video-manifest.json'];
    const foreign = signAppZip(await buildFullProjectZip(process.cwd(), unsignedFiles), key, 'f'.repeat(64)).buffer;
    const incomplete = signAppZip(await buildFullProjectZip(process.cwd(), malformedFiles), key, principalHash).buffer;
    const foreignState = JSON.parse(unsignedFiles['data/zero-studio-db.json'].toString());
    foreignState.projects[0].ownerId = 'user:' + randomUUID();
    const wrongOwner = signAppZip(await buildFullProjectZip(process.cwd(), {
      ...unsignedFiles, 'data/zero-studio-db.json': Buffer.from(JSON.stringify(foreignState)),
    }), key, principalHash).buffer;
    const tampered = Buffer.from(archive);
    tampered[tampered.length - 1] ^= 1;
    const beforePreview = await snapshot();
    await read(await upload('preview', archive, { cookie: '' }), 401);
    await read(await upload('preview', archive, { origin: 'https://other.invalid' }), 403);
    assert.equal((await read(await upload('preview', legacy))).version, '1.0.0');
    for (const rejected of [foreign, wrongOwner, incomplete, tampered, archive.subarray(0, -22)]) {
      await read(await upload('preview', rejected), 400);
    }
    await read(await upload('restore', archive), 400);
    assert.deepEqual(await snapshot(), beforePreview);
    assert.equal((await pool.query('SELECT count(*) FROM zero_backup_files')).rows[0].count, '0');

    const stale = await read(await upload('preview', archive));
    await pool.query(`UPDATE zero_app_state SET revision = revision + 1,
      payload = jsonb_set(payload, '{projects,0,title}', '"Newer title"')`);
    await read(await upload('restore', archive, { 'x-zero-zip-confirmation': stale.confirmation }), 409);
    assert.equal((await pool.query('SELECT count(*) FROM zero_backup_files')).rows[0].count, '0');

    const newBytes = Buffer.from(oldBytes).fill(45, 16);
    const newer = await videos.put({ principalHash, projectId: project.id, sceneId, contentType: 'video/mp4', payload: newBytes });
    const preview = await read(await upload('preview', archive));
    assert.equal(preview.videos, 1);
    await read(await upload('restore', tampered, { 'x-zero-zip-confirmation': preview.confirmation }), 400);
    const attempts = await Promise.all([0, 1].map(() => upload('restore', archive, {
      'x-zero-zip-confirmation': preview.confirmation,
    })));
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    const { safetyBackup } = await read(attempts.find(r => r.ok));
    assert.equal((await pool.query('SELECT count(*) FROM zero_backup_files')).rows[0].count, '1');

    const restored = await snapshot();
    assert.equal(restored.payload.projects.find(p => p.id === project.id).title, 'Archived project');
    assert.deepEqual((await videos.get(original.id, project.id, principalHash)).payload, oldBytes);
    assert.equal(await videos.get(newer.id, project.id, principalHash), null);
    const safety = verifyZipBuffer(await readBackupFile(safetyBackup.id, undefined, pool));
    assert.ok(safety.result.valid);
    assert.deepEqual(safety.extractedFiles.get(`media/project-videos/${newer.id}.mp4`), newBytes);
  } finally {
    child.kill('SIGTERM');
    await stopped;
    await pool.end();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});
