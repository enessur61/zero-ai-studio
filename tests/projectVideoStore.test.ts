import assert from 'node:assert/strict';
import {
  isValidProjectVideoPayload,
  MAX_PROJECT_VIDEO_BYTES,
  MAX_PROJECT_VIDEO_COUNT,
  MAX_PROJECT_VIDEO_STORAGE_BYTES,
} from '../server/projectVideoStore.ts';

const mp4 = Buffer.alloc(2048);
mp4.write('ftyp', 4, 'ascii');
assert.equal(isValidProjectVideoPayload(mp4, 'video/mp4'), true);
const legacyLimitMp4 = Buffer.alloc(8 * 1024 * 1024 + 1);
legacyLimitMp4.write('ftyp', 4, 'ascii');
assert.equal(isValidProjectVideoPayload(legacyLimitMp4, 'video/mp4'), true, 'MP4 clips larger than the former 8 MB limit are accepted');
assert.equal(isValidProjectVideoPayload(mp4, 'video/webm'), false);

const webm = Buffer.alloc(2048);
Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).copy(webm);
assert.equal(isValidProjectVideoPayload(webm, 'video/webm'), true);
assert.equal(isValidProjectVideoPayload(webm, 'video/mp4'), false);

assert.equal(isValidProjectVideoPayload(Buffer.alloc(1023), 'video/mp4'), false);
assert.equal(isValidProjectVideoPayload(Buffer.alloc(MAX_PROJECT_VIDEO_BYTES + 1), 'video/mp4'), false);
assert.equal(isValidProjectVideoPayload(Buffer.alloc(2048), 'application/octet-stream'), false);
assert.equal(isValidProjectVideoPayload('not-a-buffer', 'video/mp4'), false);

assert.equal(MAX_PROJECT_VIDEO_BYTES, 100 * 1024 * 1024);
assert.equal(MAX_PROJECT_VIDEO_STORAGE_BYTES, 500 * 1024 * 1024);
assert.equal(MAX_PROJECT_VIDEO_COUNT, 120);

console.log('ZERO project video payload and retention policy tests passed.');

const { createProjectVideoAssetStore } = await import('../server/projectVideoStore.ts');
let archived: Record<string, unknown> | undefined;
let inserts = 0;
let repairs = 0;
let usage = { bytes: '0', count: '0' };
const client = {
  async query(sql: string, values: unknown[] = []) {
    if (sql.includes('UPDATE zero_project_video_assets SET payload')) {
      assert.ok(archived && archived.asset_id === values[0] && archived.sha256 === values[5]);
      repairs++;
      archived = { ...archived, payload: values[4] };
      return { rows: [archived] };
    }
    if (sql.includes('WHERE asset_id = $1 AND principal_hash')) return { rows: archived?.asset_id === values[0] ? [archived] : [] };
    if (sql.includes('COUNT(*)')) return { rows: [usage] };
    if (sql.includes('INSERT INTO zero_project_video_assets')) {
      inserts++;
      const [asset_id, project_id, scene_id, , job_id, content_type, size_bytes, sha256, payload] = values;
      archived = { asset_id, project_id, scene_id, job_id, content_type, size_bytes, sha256, payload, created_at: new Date() };
      return { rows: [archived] };
    }
    return { rows: [] };
  },
  release() {},
};
const store = createProjectVideoAssetStore({ connect: async () => client } as never);
const input = { projectId: 'project', sceneId: 'scene', principalHash: 'b'.repeat(64),
  productionSignature: 'a'.repeat(64), contentType: 'video/mp4' as const, payload: mp4 };
const first = await store.put(input);
const replay = await store.put({ ...input, payload: legacyLimitMp4 });
assert.deepEqual(replay, first);
assert.equal(inserts, 1, 'a retried signed upload must preserve the first complete clip');
// A known damaged payload must not be acknowledged as a successful retry.
const changed = Buffer.from(mp4); changed[100] = 7;
archived = { ...archived, payload: changed };
await assert.rejects(store.put(input), {name:'ProjectVideoIntegrityConflictError'});
await assert.rejects(store.put({...input, payload:changed, repairSha256:first.sha256}), {name:'ProjectVideoIntegrityConflictError'});
assert.equal(repairs,0);
assert.deepEqual(await store.put({...input,repairSha256:first.sha256}),first);
assert.deepEqual(archived?.payload,mp4);
assert.equal(repairs,1);
assert.deepEqual(await store.put({...input,repairSha256:first.sha256}),first);
assert.equal(repairs,1,'healthy retry never rewrites bytes');
assert.equal(inserts,1,'repair does not consume an archive slot');
const retained = archived; archived=undefined;
await assert.rejects(store.put({...input,repairSha256:first.sha256}), {name:'ProjectVideoIntegrityConflictError'});
assert.equal(inserts,1,'repair must not recreate a removed archive');
archived=retained;
console.log('ZERO exact signed clip repair, healthy replay and missing-archive refusal passed.');

const unsigned = { ...input, productionSignature: undefined };
usage = { bytes: String(MAX_PROJECT_VIDEO_STORAGE_BYTES - mp4.length), count: '119' };
await store.put(unsigned);
assert.equal(inserts, 2, 'clip 120 fits exactly within the archive byte budget');
usage = { bytes: '0', count: '120' };
await assert.rejects(store.put(unsigned), /120 gespeicherten Clips/);
usage = { bytes: String(MAX_PROJECT_VIDEO_STORAGE_BYTES - mp4.length + 1), count: '119' };
await assert.rejects(store.put(unsigned), /Speicherlimit/);
assert.equal(inserts, 2, 'count or byte overflow never writes an asset');

// Transaction protocol fixture; no real PostgreSQL server is used here.
const { PersistentStateConflictError } = await import('../server/persistenceErrors.ts');
const { createHash } = await import('node:crypto');
function backupReadFixture(options: {
  revision?: string | null;
  summary?: { count: string; bytes: string; oversized: string };
  readError?: Error;
  missingPayload?: boolean;
} = {}) {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  let releases = 0, connections = 0;
  const row = { asset_id: 'c41a7e30-927e-4e8d-aad3-48eb01186fd2', project_id: 'project', scene_id: 'scene', job_id: null,
    content_type: 'video/mp4', size_bytes: String(mp4.length), sha256: createHash('sha256').update(mp4).digest('hex'),
    created_at: '2026-12-10T12:00:00.000Z', payload: options.missingPayload ? undefined : mp4 };
  const backupClient = {
    async query(sql: string, values: unknown[] = []) {
      const normalized = sql.replace(/\s+/gu, ' ').trim();
      queries.push({ sql: normalized, values });
      if (normalized.includes('FROM zero_app_state')) {
        return { rows: options.revision === null ? [] : [{ revision: options.revision ?? '7' }] };
      }
      if (normalized.startsWith('SELECT COUNT(*)')) {
        return { rows: [options.summary ?? { count: '1', bytes: String(mp4.length), oversized: '0' }] };
      }
      if (normalized.startsWith('SELECT * FROM zero_project_video_assets')) {
        if (options.readError) throw options.readError;
        return { rows: [row] };
      }
      if (/^(?:BEGIN|SET LOCAL|COMMIT|ROLLBACK)/u.test(normalized)) return { rows: [] };
      throw new Error(`Unexpected backup SQL: ${normalized}`);
    },
    release() { releases++; },
  };
  return { queries, releases: () => releases, connections: () => connections,
    store: createProjectVideoAssetStore({ connect: async () => { connections++; return backupClient; } } as never) };
}

{
  const f = backupReadFixture();
  const assets = await f.store.listForBackup(input.principalHash, 128 * 1024 * 1024, 7);
  assert.equal(assets.length, 1);
  assert.deepEqual(assets[0].payload, mp4);
  assert.equal(f.queries[0].sql, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const revisionIndex = f.queries.findIndex(item => item.sql.includes('FROM zero_app_state'));
  const summaryIndex = f.queries.findIndex(item => item.sql.startsWith('SELECT COUNT(*)'));
  const payloadIndex = f.queries.findIndex(item => item.sql.startsWith('SELECT * FROM zero_project_video_assets'));
  assert.ok(revisionIndex > 0 && summaryIndex > revisionIndex && payloadIndex > summaryIndex);
  assert.equal(f.queries.at(-1)?.sql, 'COMMIT');
  assert.deepEqual(f.queries[summaryIndex].values, [input.principalHash]);
  assert.deepEqual(f.queries[payloadIndex].values, [input.principalHash]);
  assert.equal(f.releases(), 1);
  assert.equal(f.connections(), 1, 'state revision and clips must share one client snapshot');
}
for (const revision of ['8', null]) {
  const f = backupReadFixture({ revision });
  await assert.rejects(f.store.listForBackup(input.principalHash, 128 * 1024 * 1024, 7), (error: unknown) =>
    error instanceof PersistentStateConflictError && error.expectedRevision === 7 && error.actualRevision === (revision === null ? null : 8));
  assert.equal(f.queries.some(item => item.sql.includes('FROM zero_project_video_assets')), false, 'revision conflict stops before summary or payload reads');
  assert.equal(f.queries.at(-1)?.sql, 'ROLLBACK');
  assert.equal(f.queries.some(item => item.sql === 'COMMIT'), false);
  assert.equal(f.releases(), 1);
}
{
  const f = backupReadFixture();
  assert.equal((await f.store.listForBackup(input.principalHash)).length, 1);
  assert.equal(f.queries.some(item => item.sql.includes('FROM zero_app_state')), false, 'legacy media-only reads retain the optional revision contract');
  assert.equal(f.queries.at(-1)?.sql, 'COMMIT');
  assert.equal(f.releases(), 1);
}
{
  const f = backupReadFixture({ summary: { count: '1', bytes: String(mp4.length), oversized: '0' } });
  await assert.rejects(f.store.listForBackup(input.principalHash, mp4.length - 1, 7), /ZIP-Backup-Limit/);
  assert.equal(f.queries.some(item => item.sql.startsWith('SELECT *')), false, 'size rejection precedes allocating clip payloads');
  assert.equal(f.queries.at(-1)?.sql, 'ROLLBACK');
  assert.equal(f.releases(), 1);
}
for (const failure of [new Error('payload read failed'), undefined]) {
  const f = backupReadFixture(failure ? { readError: failure } : { missingPayload: true });
  await assert.rejects(f.store.listForBackup(input.principalHash, 128 * 1024 * 1024, 7), (error: unknown) =>
    failure ? error === failure : error instanceof Error && /incomplete/u.test(error.message));
  assert.equal(f.queries.at(-1)?.sql, 'ROLLBACK');
  assert.equal(f.queries.some(item => item.sql === 'COMMIT'), false);
  assert.equal(f.releases(), 1);
}
for (const revision of [0, -1, 1.5, NaN, Infinity]) {
  const f = backupReadFixture();
  await assert.rejects(f.store.listForBackup(input.principalHash, 128 * 1024 * 1024, revision), /state revision/u);
  assert.equal(f.connections(), 0, 'invalid revision fails before opening a database connection');
}
console.log('ZERO project video backup snapshot revision, bounds and rollback protocol tests passed.');

function writerLockFixture(failLock = false) {
  const events: string[] = [];
  let releases = 0;
  const failure = new Error('writer table lock unavailable');
  const writerClient = {
    async query(sql: string, values: unknown[] = []) {
      const normalized = sql.replace(/\s+/gu, ' ').trim();
      events.push(normalized);
      if (normalized === 'LOCK TABLE zero_project_video_assets IN ROW EXCLUSIVE MODE' && failLock) throw failure;
      if (normalized.includes('COUNT(*)')) return { rows: [{ bytes: '0', count: '0' }] };
      if (normalized.startsWith('INSERT INTO zero_project_video_assets')) {
        const [asset_id, project_id, scene_id, , job_id, content_type, size_bytes, sha256] = values;
        return { rows: [{ asset_id, project_id, scene_id, job_id, content_type, size_bytes, sha256, created_at: new Date() }] };
      }
      if (normalized.startsWith('DELETE FROM zero_project_video_assets')) return { rows: [], rowCount: 1 };
      if (/^(?:BEGIN|SET LOCAL|LOCK TABLE|SELECT pg_advisory_xact_lock|COMMIT|ROLLBACK)/u.test(normalized)) return { rows: [] };
      throw new Error(`Unexpected writer SQL: ${normalized}`);
    },
    release() { releases++; },
  };
  const writerStore = createProjectVideoAssetStore({ connect: async () => writerClient } as never);
  return { events, failure, releases: () => releases,
    operations: {
      put: () => writerStore.put({ ...unsigned, isProjectActive: async () => { events.push('authoritative-project-read'); return true; } }),
      remove: () => writerStore.remove('c41a7e30-927e-4e8d-aad3-48eb01186fd2', input.projectId, input.principalHash),
      removeProject: () => writerStore.removeProject(input.projectId, input.principalHash),
    } };
}
for (const operation of ['put', 'remove', 'removeProject'] as const) {
  const f = writerLockFixture();
  await f.operations[operation]();
  const tableLock = f.events.indexOf('LOCK TABLE zero_project_video_assets IN ROW EXCLUSIVE MODE');
  const projectLock = f.events.findIndex(event => event.startsWith('SELECT pg_advisory_xact_lock'));
  const mutation = f.events.findIndex(event => /^(?:INSERT INTO|DELETE FROM) zero_project_video_assets/u.test(event));
  assert.ok(tableLock > 0 && projectLock > tableLock && mutation > projectLock,
    `${operation} must take the table lock before project locks and media writes to avoid restore/writer lock inversion`);
  if (operation === 'put') assert.ok(f.events.indexOf('authoritative-project-read') > projectLock,
    'an upload waiting for a restore must recheck the project only after its writer lock is acquired');
  assert.equal(f.events.at(-1), 'COMMIT');
  assert.equal(f.releases(), 1);

  const blocked = writerLockFixture(true);
  await assert.rejects(blocked.operations[operation](), error => error === blocked.failure);
  assert.equal(blocked.events.some(event => event.startsWith('SELECT pg_advisory_xact_lock')), false);
  assert.equal(blocked.events.includes('authoritative-project-read'), false);
  assert.equal(blocked.events.some(event => /^(?:INSERT INTO|DELETE FROM) zero_project_video_assets/u.test(event)), false);
  assert.equal(blocked.events.at(-1), 'ROLLBACK');
  assert.equal(blocked.releases(), 1);
}
console.log('ZERO project video upload/delete writer lock ordering and failure cleanup tests passed.');
