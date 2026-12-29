import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { inflateSync } from 'node:zlib';
import { appZipStateFiles, readAppZipState } from '../server/appZipState.ts';
import { createVersionedZipBackupService, signAppZip } from '../server/versionedZipBackup.ts';
import { createVerifiedZipRestoreService, validateProjectVideoBackup } from '../server/verifiedZipRestore.ts';
import { assertRestorableDatabase } from '../server/store.ts';
import { createPostgresStateStore, PersistentStateConflictError } from '../server/persistence.ts';
import { buildFullProjectZip, verifyZipBuffer, EXCLUDED_SECRETS_DOC } from '../server/zipExporter.ts';

// Complete 0.25-second 32x32 AVC/AAC MP4, generated once with offline FFmpeg and
// decoded by FFmpeg before embedding. This suite checks exact archive bytes and
// orchestration, not visual quality, live PostgreSQL or device playback.
const video = inflateSync(Buffer.from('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', 'base64'));
assert.equal(video.length, 3086);
assert.equal(createHash('sha256').update(video).digest('hex'), '0f51fdaa202bb5fcd59c444b84246156f9ae4e07efcfda8df2ef5348bf68bdd8');
const principalHash = 'a'.repeat(64);
const firstId = 'c41a7e30-927e-4e8d-aad3-48eb01186fd2';
const secondId = '64299c27-193f-4f69-83c4-b197c823457f';
const createdAt = '2026-12-10T12:00:00.000Z';

function makeDb(title = 'archived project') {
  return {
    models: [], budgetGuard: { auditLog: [], freeQuotaUsage: {} }, memories: [], characters: [],
    projects: [{ id: 'backup-project', ownerId: 'admin:primary', title,
      scenes: [{ id: 'backup-scene' }], assets: [], characterIds: [] }],
    chatHistory: [], automationRuns: [], backups: [],
    backupConfig: { currentVersion: '1.2.0', autoZipOnChange: false,
      lastVerifiedAt: createdAt, zipBackups: [], changelogHistory: [] },
    settings: { targetDevice: 'iPhone 16 Pro Max', maxVideoDurationSec: 1200,
      preferredVideoDurationSec: 80, language: 'de-DE', offlineFirstPreferLocal: false },
  };
}
function clip(id = firstId, payload = video) {
  return { id, projectId: 'backup-project', sceneId: 'backup-scene', jobId: null,
    contentType: 'video/mp4', payload, sizeBytes: payload.length,
    sha256: createHash('sha256').update(payload).digest('hex'), createdAt };
}
function metadata({ payload, ...entry }) {
  return { ...entry, sizeBytes: payload?.length ?? entry.sizeBytes };
}
function mediaFiles(assets) {
  const files = {};
  const manifest = assets.map(({ payload, ...asset }) => {
    const file = `media/project-videos/${asset.id}.mp4`;
    files[file] = payload;
    return { ...asset, path: file };
  });
  files['data/project-video-manifest.json'] = Buffer.from(JSON.stringify({ version: 1, assets: manifest }));
  return files;
}
function assertArchive(buffer, title, assets) {
  const verified = verifyZipBuffer(buffer);
  assert.equal(verified.result.valid, true, verified.result.errors.join('; '));
  const json = JSON.parse(verified.extractedFiles.get('data/zero-studio-db.json').toString('utf8'));
  assert.equal(json.projects[0].title, title);
  const manifestBytes = verified.extractedFiles.get('data/project-video-manifest.json');
  assert.ok(manifestBytes, 'every new ZIP must carry the complete project-video manifest');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(manifest.version, 1);
  assert.equal(manifest.assets.length, assets.length);
  for (const asset of assets) {
    const saved = manifest.assets.find(item => item.id === asset.id);
    assert.ok(saved);
    assert.equal(saved.projectId, asset.projectId);
    assert.equal(saved.sceneId, asset.sceneId);
    assert.equal(saved.sizeBytes, asset.payload.length);
    assert.equal(saved.sha256, asset.sha256);
    assert.deepEqual(verified.extractedFiles.get(saved.path), asset.payload);
  }
  return json;
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zero-versioned-zip-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  // Only verifier-required application files; no repository tree or secrets.
  await Promise.all(['package.json', 'server.ts', 'index.html', 'App.tsx'].map(name =>
    fs.writeFile(path.join(root, name), name === 'package.json' ? '{}' : `fixture ${name}\n`)));
  const state = { db: makeDb(), revision: 7, assets: [clip()], published: new Map(),
    events: [], writes: [], readZipIds: [], mediaError: undefined, raceOnSave: false,
    afterSafetyBackup: undefined, persistRestore: undefined };
  const revisions = new WeakMap([[state.db, state.revision]]);
  const backupRevisions = new WeakMap();
  const saveDb = async (db, options = {}) => {
    if (state.raceOnSave) { state.raceOnSave = false; state.revision++; }
    if (options.expectedRevision !== state.revision) throw new PersistentStateConflictError(options.expectedRevision, state.revision);
    // A deterministic persistence boundary: both fields are accepted together.
    // No claim that this fake store exercises PostgreSQL transactions.
    if (options.backupFile) {
      state.events.push('publish-backup');
      state.published.set(options.backupFile.id, options.backupFile.payload);
    } else {
      await state.persistRestore?.(db, options);
      state.events.push(options.projectVideoRestore ? 'restore-state-and-media' : 'restore-state');
      if (options.projectVideoRestore) {
        assert.equal(options.projectVideoRestore.principalHash, principalHash);
        state.assets = options.projectVideoRestore.assets;
      }
    }
    state.writes.push({ db, options });
    state.db = db; state.revision++;
    revisions.set(db, state.revision);
  };
  const dependencies = {
    loadDb: async () => state.db,
    getDbRevision: db => {
      assert.ok(revisions.has(db), 'only the originally loaded snapshot has a revision');
      return revisions.get(db);
    },
    getProjectVideoBackupFiles: async db => {
      state.events.push('read-media');
      assert.equal(db, state.db, 'media must use the original loaded object, before detached version changes');
      assert.ok(revisions.has(db));
      if (state.mediaError) throw state.mediaError;
      return mediaFiles(state.assets);
    },
    saveDb,
    deleteBackupFile: async id => { state.events.push('delete-old-backup'); state.published.delete(id); },
    buildFullProjectZip: async (...args) => { state.events.push('build'); return buildFullProjectZip(...args); },
    verifyZipBuffer: buffer => { state.events.push('verify'); return verifyZipBuffer(buffer); },
    excludedSecrets: EXCLUDED_SECRETS_DOC, isPersistent: () => true,
    rootDir: () => root, zipBackupDir: path.join(root, 'exports'),
    rememberBackupRevision: (record, revision) => backupRevisions.set(record, revision),
  };
  const backup = createVersionedZipBackupService(dependencies);
  const signingKey = 'synthetic-zip-key-for-this-test-only';
  const restore = createVerifiedZipRestoreService({
    external: { getContext: () => ({ key: signingKey, ownerId: 'admin:primary', principalHash: state.signer ?? principalHash, mediaPrincipalHash: state.mediaOwner }), getDbRevision: dependencies.getDbRevision },
    getZipBackupFilePath: async id => {
      state.readZipIds.push(id);
      const record = state.db.backupConfig.zipBackups.find(item => item.id === id);
      assert.ok(record); return { record, buffer: state.published.get(id) };
    },
    verifyZipBuffer, assertRestorableDatabase,
    createSafetyBackup: async source => {
      const safety = await backup({ trigger: 'pre_restore', changelog: `Safety before ${source.id}` });
      await state.afterSafetyBackup?.(safety);
      return safety;
    },
    loadDb: dependencies.loadDb,
    getZipBackupRevision: record => { assert.ok(backupRevisions.has(record)); return backupRevisions.get(record); },
    saveDb, enrichModelMetadata: model => model, getRestorePrincipalHash: () => principalHash,
  });
  return { root, state, revisions, backup, restore, signingKey };
}

for (const trigger of ['manual', 'auto', 'pre_restore']) {
  test(`${trigger} ZIP publishes exact MP4 bytes, manifest and matching JSON snapshot`, async t => {
    const f = await fixture(t), original = f.state.db;
    const before = structuredClone(original);
    const record = await f.backup({ trigger, changelog: 'Complete media snapshot', recordAutoBackupSuccess: trigger === 'auto' });
    const saved = f.state.published.get(record.id);
    assert.ok(saved);
    const snapshot = assertArchive(saved, original.projects[0].title, [clip()]);
    assert.equal(snapshot.backupConfig.currentVersion, '1.2.1');
    assert.equal(record.version, '1.2.1');
    assert.equal(record.trigger, trigger);
    assert.equal(record.sizeBytes, saved.length);
    assert.equal(record.verified, true);
    assert.equal(record.protected, trigger !== 'auto');
    assert.deepEqual(f.state.events, ['read-media', 'build', 'verify', 'publish-backup']);
    assert.equal(f.state.writes.length, 1);
    assert.equal(f.state.writes[0].options.expectedRevision, 7);
    assert.equal(f.state.writes[0].options.recordAutoBackupSuccess, trigger === 'auto');
    assert.deepEqual(original, before, 'versioning must not mutate the loaded source snapshot');
  });
}

test('a broken local state is preserved and production never falls back to local writes', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'zero-file-recovery-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const file = path.join(cwd, 'data', 'zero-studio-db.json');
  await fs.mkdir(path.dirname(file));
  const broken = '{"projects":[{"id":"preserve-me"}]';
  await fs.writeFile(file, broken);
  // The module binds its storage directories at import time. Start it with an
  // isolated cwd and without any inherited provider or database configuration.
  const exercise = script => promisify(execFile)(process.execPath, [
    '--import', import.meta.resolve('tsx'), '--input-type=module', '--eval',
    `import assert from 'node:assert/strict';
     import { loadDb, saveDb } from '${import.meta.resolve('../server/store.ts')}';
     ${script}`,
  ], { cwd, env: { NODE_ENV: 'test' } });
  await exercise('await assert.rejects(loadDb(), SyntaxError);');
  assert.equal(await fs.readFile(file, 'utf8'), broken);
  await fs.rm(file);
  await exercise(`
    const db = await loadDb();
    assert.equal(await loadDb(), db);
    db.settings.preferredVideoDurationSec = 61;
    db.projects = [];
    await saveDb(db);
    process.env.NODE_ENV = 'production';
    await assert.rejects(loadDb(), /DATABASE_URL fehlt/);
    await assert.rejects(saveDb({ ...db, projects: [{ id: "unexpected" }] }), /DATABASE_URL fehlt/);
    process.env.ZERO_ALLOW_EPHEMERAL_DB = 'true';
    process.env.ZERO_DB_RESTRICTED_RUNTIME = 'true';
    await assert.rejects(loadDb(), /DATABASE_URL fehlt/);
    await assert.rejects(saveDb(db), /DATABASE_URL fehlt/);
  `);
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(saved.settings.preferredVideoDurationSec, 61);
  assert.deepEqual(saved.projects, []);
});

test('a failed media read publishes no ZIP, version change, auto-success marker or cleanup', async t => {
  const f = await fixture(t), original = f.state.db;
  const before = structuredClone(original), failure = new Error('archive read failed');
  f.state.mediaError = failure;
  await assert.rejects(f.backup({ trigger: 'auto', changelog: 'Must fail closed', recordAutoBackupSuccess: true }), error => error === failure);
  assert.equal(f.state.db, original);
  assert.deepEqual(original, before);
  assert.equal(f.state.revision, 7);
  assert.equal(f.state.published.size, 0);
  assert.deepEqual(f.state.writes, []);
  assert.deepEqual(f.state.events, ['read-media']);
});

test('malformed version stops before media reads and archive construction', async t => {
  const f = await fixture(t);
  f.state.db.backupConfig.currentVersion = '1.2';
  const before = structuredClone(f.state.db);
  await assert.rejects(f.backup({ trigger: 'manual', changelog: 'Invalid version' }), /Ungültige ZIP-Backup-Version/);
  assert.deepEqual(f.state.db, before);
  assert.deepEqual(f.state.events, []);
  assert.equal(f.state.published.size, 0);
});

test('media revision conflicts and publication races retain the current state without partial ZIP publication', async t => {
  for (const phase of ['media', 'save']) {
    const f = await fixture(t), original = f.state.db;
    const before = structuredClone(original);
    if (phase === 'media') f.state.mediaError = new PersistentStateConflictError(7, 8);
    else f.state.raceOnSave = true;
    await assert.rejects(f.backup({ trigger: 'manual', changelog: 'Revision conflict' }), PersistentStateConflictError);
    assert.equal(f.state.db, original);
    assert.deepEqual(original, before);
    assert.equal(f.state.published.size, 0);
    assert.deepEqual(f.state.writes, []);
    assert.deepEqual(f.state.events, phase === 'media' ? ['read-media'] : ['read-media', 'build', 'verify']);
  }
});

test('verified ZIP restore first commits a complete safety ZIP, then passes restored JSON and clips in one save', async t => {
  const f = await fixture(t);
  const source = await f.backup({ trigger: 'manual', changelog: 'Archived project and clip' });
  // A valid trailing MP4 free box distinguishes the live copy without changing
  // its encoded samples. Both complete byte sequences must survive independently.
  const liveClip = { ...clip(secondId, Buffer.concat([video, Buffer.from('00000010667265650000000000000000', 'hex')])), projectId: 'live-project', sceneId: 'live-scene' };
  const liveDb = makeDb('live before restore');
  liveDb.projects[0].id = liveClip.projectId;
  liveDb.projects[0].scenes[0].id = liveClip.sceneId;
  liveDb.backupConfig = structuredClone(f.state.db.backupConfig);
  f.state.db = liveDb; f.state.assets = [liveClip]; f.state.revision++;
  f.revisions.set(liveDb, f.state.revision);
  f.state.events.length = 0; f.state.writes.length = 0;
  const result = await f.restore(source.id);
  assert.equal(result.restoredVersion, source.version);
  assert.equal(result.safetyBackup.trigger, 'pre_restore');
  assertArchive(f.state.published.get(result.safetyBackup.id), 'live before restore', [liveClip]);
  assert.equal(f.state.db.projects[0].title, 'archived project');
  assert.deepEqual(f.state.assets.map(asset => [asset.id, asset.payload]), [[firstId, video]]);
  assert.equal(f.state.writes.length, 2, 'one safety publication and one atomic restore boundary');
  assert.ok(f.state.writes[0].options.backupFile);
  assert.equal(f.state.writes[1].options.projectVideoRestore.assets.length, 1);
  assert.deepEqual(f.state.writes[1].options.projectVideoRestore.assets[0].payload, video);
  assert.deepEqual(f.state.writes[1].options.projectVideoRestore.expectedAssets, [metadata(liveClip)], 'the saved safety ZIP, with its own project and scene identities, owns the expected media snapshot');
  assert.equal(f.state.writes[1].options.expectedRevision, 10);
  assert.deepEqual(f.state.readZipIds, [source.id, result.safetyBackup.id], 'the actual published safety ZIP must be read back and verified');
  assert.deepEqual(f.state.events, ['read-media', 'build', 'verify', 'publish-backup', 'restore-state-and-media']);
  assert.ok(f.state.db.backupConfig.zipBackups.some(item => item.id === source.id));
  assert.ok(f.state.db.backupConfig.zipBackups.some(item => item.id === result.safetyBackup.id));
});

test('restore stops before overwriting state or clips when the mandatory safety media snapshot fails', async t => {
  const f = await fixture(t);
  const source = await f.backup({ trigger: 'manual', changelog: 'Source ZIP' });
  const liveDb = f.state.db, before = structuredClone(liveDb), liveAssets = f.state.assets;
  const failure = new Error('safety media unavailable');
  f.state.mediaError = failure; f.state.events.length = 0; f.state.writes.length = 0;
  await assert.rejects(f.restore(source.id), error => error === failure);
  assert.equal(f.state.db, liveDb);
  assert.deepEqual(f.state.db, before);
  assert.equal(f.state.assets, liveAssets);
  assert.equal(f.state.published.size, 1);
  assert.deepEqual(f.state.writes, []);
  assert.deepEqual(f.state.events, ['read-media']);
});

for (const defect of ['missing-manifest', 'corrupt-manifest', 'foreign-project', 'corrupt-zip']) {
  test(`restore rejects a ${defect} safety ZIP before the restored state or media is saved`, async t => {
    const f = await fixture(t);
    const source = await f.backup({ trigger: 'manual', changelog: 'Source ZIP' });
    const currentProject = structuredClone(f.state.db.projects[0]);
    const liveAssets = f.state.assets;
    f.state.events.length = 0; f.state.writes.length = 0;
    f.state.afterSafetyBackup = async record => {
      const files = Object.fromEntries(verifyZipBuffer(f.state.published.get(record.id)).extractedFiles);
      if (defect === 'missing-manifest') {
        delete files['data/project-video-manifest.json'];
        for (const name of Object.keys(files)) if (name.startsWith('media/project-videos/')) delete files[name];
      } else if (defect === 'corrupt-manifest') {
        files['data/project-video-manifest.json'] = Buffer.from('{"version":1,"assets":["invalid"]}');
      } else if (defect === 'foreign-project') {
        const db = JSON.parse(files['data/zero-studio-db.json'].toString('utf8'));
        db.projects[0].id = 'unrelated-project';
        files['data/zero-studio-db.json'] = Buffer.from(JSON.stringify(db));
      }
      const damaged = defect === 'corrupt-zip' ? Buffer.from('not a zip') : (await buildFullProjectZip(f.root, files)).buffer;
      f.state.published.set(record.id, damaged);
      record.sizeBytes = damaged.length;
    };
    await assert.rejects(f.restore(source.id), Error);
    assert.deepEqual(f.state.db.projects[0], currentProject);
    assert.equal(f.state.assets, liveAssets);
    assert.equal(f.state.writes.length, 1, 'only safety publication may have happened; no restore write');
    assert.ok(f.state.writes[0].options.backupFile);
    assert.equal(f.state.events.includes('restore-state-and-media'), false);
    assert.equal(f.state.readZipIds.length, 2);
  });
}

test('a legacy target ZIP without a manifest restores JSON while retaining current clips', async t => {
  const f = await fixture(t);
  const source = await f.backup({ trigger: 'manual', changelog: 'Historical source' });
  const legacy = await buildFullProjectZip(f.root, { 'data/zero-studio-db.json':
    verifyZipBuffer(f.state.published.get(source.id)).extractedFiles.get('data/zero-studio-db.json') });
  source.sizeBytes = legacy.buffer.length;
  f.state.published.set(source.id, legacy.buffer);
  const liveAssets = [clip(secondId)];
  f.state.assets = liveAssets; f.state.writes.length = 0;
  await f.restore(source.id);
  assert.equal(f.state.writes.length, 2);
  assert.equal(f.state.writes[1].options.projectVideoRestore, undefined);
  assert.equal(f.state.assets, liveAssets, 'legacy JSON-only backup is not authority to replace live clips');
});

// SQL protocol fixture only: the production persistence function chooses the
// statements and guards, but this test does not run a PostgreSQL server.
function persistenceFixture({ liveAssets = [], revision = 1 } = {}) {
  const connections = [];
  const state = { liveAssets, revision };
  const database = { connect: async () => {
    const connection = { statements: [], releases: 0,
      async query(sql, values = []) {
        const normalized = sql.replace(/\s+/gu, ' ').trim();
        this.statements.push({ sql: normalized, values });
        if (normalized.startsWith('SELECT revision FROM zero_app_state')) return { rows: [{ revision: String(state.revision) }] };
        if (normalized.startsWith('UPDATE zero_app_state')) return { rows: [{ revision: String(state.revision + 1) }] };
        if (normalized.startsWith('SELECT ') && normalized.includes('FROM zero_project_video_assets')) {
          assert.deepEqual(values, [principalHash], 'the locked snapshot must be principal-scoped');
          return { rows: state.liveAssets.map(asset => ({ asset_id: asset.id, project_id: asset.projectId,
            scene_id: asset.sceneId, job_id: asset.jobId, content_type: asset.contentType,
            size_bytes: String(asset.sizeBytes ?? asset.payload.length), sha256: asset.sha256, created_at: new Date(asset.createdAt) })) };
        }
        if (/^(?:BEGIN|SET LOCAL|LOCK TABLE|COMMIT|ROLLBACK|CREATE |ALTER |SELECT pg_advisory_xact_lock|DELETE FROM zero_project_video_assets|INSERT INTO zero_project_video_assets)/u.test(normalized)) return { rows: [] };
        throw new Error(`Unexpected persistence SQL in fixture: ${normalized}`);
      },
      release() { this.releases++; },
    };
    connections.push(connection); return connection;
  } };
  return { store: createPostgresStateStore(database), connections, state };
}

function assertRestoreLockOrder(connection) {
  const sql = connection.statements.map(item => item.sql);
  const timeout = sql.findIndex(item => /^SET LOCAL lock_timeout\s*=\s*'5s'/u.test(item));
  const tableLock = sql.findIndex(item => item === 'LOCK TABLE zero_project_video_assets IN SHARE ROW EXCLUSIVE MODE');
  const read = sql.findIndex(item => item.startsWith('SELECT ') && item.includes('FROM zero_project_video_assets'));
  const firstWrite = sql.findIndex(item => /^(?:UPDATE zero_app_state|INSERT INTO zero_app_state|DELETE FROM zero_project_video_assets)/u.test(item));
  assert.ok(timeout > 0 && tableLock > timeout && read > tableLock);
  if (firstWrite !== -1) assert.ok(firstWrite > read, 'media comparison precedes both JSONB and clip mutations');
}

test('restore retains the existing 120-clip project capacity and rejects clip 121 before deleting live clips', async () => {
  const assets = Array.from({ length: 121 }, (_, i) => clip(`00000000-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}`));
  const f = persistenceFixture();
  assert.equal(await f.store.write(makeDb(), 1, undefined, false, { principalHash, assets: assets.slice(0, 120), expectedAssets: [] }), 2);
  const successful = f.connections.at(-1);
  assertRestoreLockOrder(successful);
  assert.equal(successful.statements.filter(item => item.sql.startsWith('DELETE FROM zero_project_video_assets')).length, 1);
  assert.equal(successful.statements.filter(item => item.sql.startsWith('INSERT INTO zero_project_video_assets')).length, 120);
  assert.equal(successful.statements.at(-1).sql, 'COMMIT');
  assert.equal(successful.releases, 1);
  const failed = persistenceFixture();
  await assert.rejects(failed.store.write(makeDb(), 1, undefined, false, { principalHash, assets, expectedAssets: [] }), /Wiederherstellungsgrenzen/);
  const rejected = failed.connections.at(-1);
  assert.equal(rejected.statements.some(item => /^(?:DELETE FROM|INSERT INTO) zero_project_video_assets/u.test(item.sql)), false);
  assert.equal(rejected.statements.at(-1).sql, 'ROLLBACK');
  assert.equal(rejected.statements.some(item => item.sql === 'COMMIT'), false);
  assert.equal(rejected.releases, 1);
});

test('media restore accepts a matching unordered snapshot, canonical dates and the explicitly empty snapshot', async () => {
  const live = [clip(), clip(secondId)];
  const f = persistenceFixture({ liveAssets: live });
  const expectedAssets = [metadata(live[1]), { ...metadata(live[0]), createdAt: '2026-12-10T13:00:00+01:00' }];
  assert.equal(await f.store.write(makeDb(), 1, undefined, false, { principalHash, assets: [], expectedAssets }), 2);
  assertRestoreLockOrder(f.connections.at(-1));
  const empty = persistenceFixture();
  assert.equal(await empty.store.write(makeDb(), 1, undefined, false, { principalHash, assets: [], expectedAssets: [] }), 2);
  assertRestoreLockOrder(empty.connections.at(-1));
});

test('new, removed or changed media since the safety snapshot abort before JSONB and media writes', async () => {
  const original = clip();
  for (const liveAssets of [[original, clip(secondId)], [],
    [{ ...original, sha256: 'b'.repeat(64) }], [{ ...original, sizeBytes: original.sizeBytes + 1 }],
    [{ ...original, createdAt: '2026-12-10T12:00:01.000Z' }], [{ ...original, sceneId: 'changed-scene' }]]) {
    const f = persistenceFixture({ liveAssets });
    await assert.rejects(f.store.write(makeDb(), 1, undefined, false, { principalHash, assets: [], expectedAssets: [metadata(original)] }), Error);
    const rejected = f.connections.at(-1);
    assertRestoreLockOrder(rejected);
    assert.equal(rejected.statements.some(item => /^(?:UPDATE zero_app_state|DELETE FROM|INSERT INTO) /u.test(item.sql)), false);
    assert.equal(rejected.statements.at(-1).sql, 'ROLLBACK');
    assert.equal(rejected.statements.some(item => item.sql === 'COMMIT'), false);
    assert.equal(rejected.releases, 1);
  }
});

test('missing expectedAssets is rejected instead of treating absent evidence as an empty archive', async () => {
  const f = persistenceFixture({ liveAssets: [clip()] });
  // Deliberately omit the required field at this untyped runtime boundary.
  await assert.rejects(f.store.write(makeDb(), 1, undefined, false, { principalHash, assets: [] }), Error);
  assert.equal(f.connections.some(connection => connection.statements.some(item =>
    /^(?:UPDATE zero_app_state|DELETE FROM|INSERT INTO) /u.test(item.sql))), false);
  assert.ok(f.connections.every(connection => connection.releases === 1));
});

test('a clip committed after safety publication survives the production restore guard', async t => {
  const f = await fixture(t);
  const source = await f.backup({ trigger: 'manual', changelog: 'Source ZIP' });
  const newClip = clip(secondId);
  let persistence;
  f.state.afterSafetyBackup = async () => {
    // This fixtures a committed concurrent insert visible to the production
    // SQL read. JSONB revision is deliberately unchanged by a clip-only write.
    f.state.assets = [...f.state.assets, newClip];
    persistence = persistenceFixture({ liveAssets: f.state.assets, revision: f.state.revision });
  };
  f.state.persistRestore = (db, options) => persistence.store.write(db, options.expectedRevision, undefined, false, options.projectVideoRestore);
  f.state.writes.length = 0;
  await assert.rejects(f.restore(source.id), Error);
  assert.deepEqual(f.state.assets.map(asset => asset.id), [firstId, secondId]);
  assert.equal(f.state.writes.length, 1, 'the safety backup remains committed; the restore was rejected');
  const rejected = persistence.connections.at(-1);
  assertRestoreLockOrder(rejected);
  assert.equal(rejected.statements.some(item => /^(?:UPDATE zero_app_state|DELETE FROM|INSERT INTO) /u.test(item.sql)), false);
  assert.equal(rejected.statements.at(-1).sql, 'ROLLBACK');
});

test('shared media validation rejects a clip whose scene exists only in historical snapshots, even in an intact ZIP', async t => {
  const f = await fixture(t), db = makeDb();
  db.projects[0].snapshots = [{ id: 'historical-cut', version: 1, note: 'Previous scene', createdAt,
    sceneCount: 1, totalDurationSec: .25, state: { scenes: structuredClone(db.projects[0].scenes) } }];
  db.projects[0].scenes = [{ id: 'current-scene' }];
  const zip = await buildFullProjectZip(f.root, { ...mediaFiles([clip()]),
    'data/zero-studio-db.json': Buffer.from(JSON.stringify(db)) });
  const verified = verifyZipBuffer(zip.buffer);
  assert.equal(verified.result.valid, true, 'container integrity alone does not establish a restorable media snapshot');
  const snapshot = JSON.parse(verified.extractedFiles.get('data/zero-studio-db.json').toString('utf8'));
  assert.throws(() => validateProjectVideoBackup(snapshot, verified.extractedFiles), /Projektzuordnung|Metadaten/u);
  snapshot.projects[0].scenes.push({ id: 'backup-scene' });
  assert.deepEqual(validateProjectVideoBackup(snapshot, verified.extractedFiles)[0].payload, video,
    'the same genuine media bytes are accepted when the scene exists in the current snapshot');
});

test('shared media validation allows 120 clips, refuses clip 121 and rejects duplicate jobs across projects', () => {
  const db = makeDb();
  const assets = Array.from({ length: 121 }, (_, i) => clip(`00000000-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}`));
  assert.equal(validateProjectVideoBackup(db, new Map(Object.entries(mediaFiles(assets.slice(0, 120))))).length, 120);
  assert.throws(() => validateProjectVideoBackup(db, new Map(Object.entries(mediaFiles(assets)))), /Wiederherstellungsgrenzen/u);

  db.projects.push({ ...structuredClone(db.projects[0]), id: 'second-project' });
  const jobId = 'c41a7e30-927e-4e8d-aad3-48eb01186fd2';
  const jobs = [{ ...clip(), jobId }, { ...clip(secondId), projectId: 'second-project', jobId: jobId.toUpperCase() }];
  for (const asset of jobs) assert.equal(validateProjectVideoBackup(db, new Map(Object.entries(mediaFiles([asset])))).length, 1);
  assert.throws(() => validateProjectVideoBackup(db, new Map(Object.entries(mediaFiles(jobs)))), /Metadaten/u,
    'job identity is unique across the principal archive, including different projects and UUID case');
});

test('shared media validation distinguishes a legacy absent manifest from an explicitly empty media snapshot', () => {
  const db = makeDb();
  assert.equal(validateProjectVideoBackup(db, new Map()), undefined);
  assert.deepEqual(validateProjectVideoBackup(db, new Map(Object.entries(mediaFiles([])))), []);
  const stray = [`media/project-videos/${firstId}.mp4`, video];
  assert.throws(() => validateProjectVideoBackup(db, new Map([stray])), /ohne Manifest/u);
  assert.throws(() => validateProjectVideoBackup(db, new Map([...Object.entries(mediaFiles([])), stray])), /zusätzliche Projektvideodateien/u);
});

test('external app import checks non-project owners on both sides before any safety write', async t => {
  const f = await fixture(t);
  const external = async db => signAppZip(await buildFullProjectZip(f.root,
    { ...appZipStateFiles(db), ...mediaFiles([clip()]) }), f.signingKey, principalHash).buffer;
  const mine = await external(makeDb());
  const foreign = { id: 'foreign-item', ownerId: 'user:2927a990-2047-4690-8896-3a95300c99c5' };
  const confirmation = (await f.restore.previewExternal(mine)).confirmation;
  for (const put of [
    db => db.characters.push(foreign),
    db => db.memories.push(foreign),
    db => db.chatHistory.push(foreign),
    db => db.automationRuns.push({ execution: foreign }),
    db => { db.continuity = { series: [{ ...foreign, projectIds: [] }] }; },
  ]) {
    const incoming = makeDb();
    put(incoming);
    await assert.rejects(f.restore.previewExternal(await external(incoming)), /fremde/);
    const current = f.state.db;
    const target = makeDb();
    put(target);
    f.state.db = target;
    f.revisions.set(target, f.state.revision);
    await assert.rejects(f.restore.previewExternal(mine), /anderer Benutzer/);
    await assert.rejects(f.restore.restoreExternal(mine, confirmation), /anderer Benutzer/);
    f.state.db = current;
    assert.equal(f.state.writes.length, 0);
  }
  const legacy = makeDb();
  legacy.characters.push({ id: 'unowned-character' });
  assert.equal((await f.restore.previewExternal(await external(legacy))).projects, 1);
});

test('large scene and snapshot media share one exact ZIP entry with bounded, typed readback', () => {
  const db = makeDb('Die Küste 🌊');
  const audio = 'data:audio/wav;base64,' + Buffer.alloc(3 * 1024 * 1024, 17).toString('base64');
  const image = 'data:image/png;base64,' + Buffer.alloc(2048, 41).toString('base64');
  const project = db.projects[0];
  project.assets.push({ type: 'music', url: audio });
  project.scenes[0].audioDataUrl = audio;
  project.scenes[0].imageUrl = image;
  project.snapshots = Array.from({ length: 7 }, () => ({ state: { scenes: project.scenes } }));
  db.characters.push({ id: 'hero', referenceImageUrl: image });
  const files = new Map(Object.entries(appZipStateFiles(db)));
  const statePath = 'data/zero-studio-db.json';
  assert.equal(files.size, 3);
  assert.ok(files.get(statePath).length < 16_384);
  assert.deepEqual(readAppZipState(files), db);
  assert.equal(project.assets[0].url, audio, 'the source stays untouched');
  const original = JSON.parse(files.get(statePath));
  const mediaPath = 'media/zero-inline/' + original.state.projects[0].assets[0].url.zeroInlineMediaSha256 + '.txt';
  const corrupt = new Map(files);
  corrupt.set(mediaPath, Buffer.from(audio.slice(0, -4) + 'AAAA'));
  assert.throws(() => readAppZipState(corrupt), /Medium/);
  corrupt.delete(mediaPath);
  assert.throws(() => readAppZipState(corrupt), /Medium/);
  const extra = new Map(files);
  extra.set('media/zero-inline/orphan.txt', Buffer.from('unused'));
  assert.throws(() => readAppZipState(extra), /Medienbestand/);
  const modified = (edit) => {
    const changed = structuredClone(original);
    edit(changed, changed.state.projects[0]);
    return new Map(files).set(statePath, Buffer.from(JSON.stringify(changed)));
  };
  for (const edit of [
    m => { m.zeroAppState = 'unknown'; },
    m => { m.sha256 = '0'.repeat(64); },
    m => { m.bytes = 128 * 1024 * 1024 + 1; },
    (_, p) => { p.scenes[0].audioDataUrl = p.scenes[0].imageUrl; },
    (_, p) => { p.title = p.scenes[0].imageUrl; },
    (_, p) => { p.assets[0].url.extra = true; },
    (_, p) => { p.assets[0].url.zeroInlineMediaSha256 = '../outside'; },
    (_, p) => { p.snapshots.push(...Array(100).fill(p.snapshots[0])); },
  ]) assert.throws(() => readAppZipState(modified(edit)), /ZIP|Manifest/);
  const expanded = new Map(files);
  const shared = files.get(mediaPath);
  for (let i = 0; i < 24; i++) expanded.set('other-' + i, shared);
  assert.throws(() => readAppZipState(expanded), /Gesamtlimit/);
  const orphan = new Map([[statePath, Buffer.from(JSON.stringify(original.state))]]);
  assert.throws(() => readAppZipState(orphan), /Manifest/);
  assert.throws(() => appZipStateFiles({ ...makeDb(), zeroInlineMediaSha256: 'ambiguous' }), /Reserviert/);
  assert.throws(() => appZipStateFiles(makeDb('x'.repeat(32 * 1024 * 1024))), /Größenlimit/);
});

test('a signed admin ZIP retains its signing identity across a verified media binding, with fresh confirmation', async t => {
  const f = await fixture(t);
  const signer = 'b'.repeat(64);
  f.state.signer = signer;
  const archive = signAppZip(await buildFullProjectZip(f.root,
    { ...appZipStateFiles(makeDb()), ...mediaFiles([clip()]) }), f.signingKey, signer).buffer;
  await assert.rejects(f.restore.previewExternal(archive), /Projektvideo-Manifest/);
  f.state.mediaOwner = principalHash;
  const preview = await f.restore.previewExternal(archive);
  f.state.mediaOwner = 'c'.repeat(64);
  await assert.rejects(f.restore.restoreExternal(archive, preview.confirmation), /Bestätigung/);
  assert.equal(f.state.writes.length,0);
  f.state.mediaOwner = principalHash;
  const result = await f.restore.restoreExternal(archive, preview.confirmation);
  assert.equal(result.safetyBackup.verified, true);
  assert.equal(f.state.writes.at(-1).options.projectVideoRestore.principalHash, principalHash);
});
