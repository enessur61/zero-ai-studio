import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TLSSocket } from 'node:tls';
import type { ClientBase, Pool } from 'pg';
import { restrictedConnectionGuard } from '../server/restrictedDatabaseRuntime.ts';
import { ZERO_SCHEMA_MIGRATIONS, getZeroSchemaMigrationChecksum } from '../server/schemaMigrations.ts';
import {
  confirmedPostgresTlsProtocol,
  readConfirmedPostgresRuntimeIdentity,
} from '../server/postgresRuntimeIdentity.ts';

const expected = {
  host: 'preview.example.test',
  database: 'zero_preview_recovery',
  role: 'zero_preview_app',
  schema: 'public',
};

function tlsFixture({ authorized = true, protocol = 'TLSv1.3', host = expected.host } = {}) {
  return Object.assign(Object.create(TLSSocket.prototype), {
    encrypted: true,
    authorized,
    getProtocol: () => protocol,
    getPeerCertificate: () => ({ subjectaltname: `DNS:${host}`, raw: Buffer.from([1]) }),
  });
}

test('requires a trusted client TLS session and a certificate matching the pinned host', () => {
  assert.equal(confirmedPostgresTlsProtocol(tlsFixture(), expected.host), 'TLSv1.3');
  assert.throws(() => confirmedPostgresTlsProtocol({}, expected.host), /TLS/);
  assert.throws(() => confirmedPostgresTlsProtocol(tlsFixture({ authorized: false }), expected.host), /TLS/);
  assert.throws(() => confirmedPostgresTlsProtocol(tlsFixture({ protocol: 'TLSv1.1' }), expected.host), /TLS/);
  assert.throws(() => confirmedPostgresTlsProtocol(tlsFixture({ host: 'other.example.test' }), expected.host), /TLS/);
});

test('measures SQL identity and TLS on the same connection and always releases the client', async () => {
  const valid = { database: expected.database, login: expected.role, role: expected.role, schema: expected.schema };
  let releaseCount = 0;
  const pool = (row: typeof valid, stream = tlsFixture()) => ({
    connect: async () => ({
      connection: { stream },
      query: async () => ({ rows: [row] }),
      release: () => { releaseCount += 1; },
    }),
  }) as unknown as Pool;
  assert.deepEqual(await readConfirmedPostgresRuntimeIdentity(pool(valid), expected),
    { host: expected.host, ...valid, tlsProtocol: 'TLSv1.3', tlsVerified: true });
  await assert.rejects(readConfirmedPostgresRuntimeIdentity(pool({ ...valid, login: 'neondb_owner' }), expected),
    /Sitzungsidentität/);
  await assert.rejects(readConfirmedPostgresRuntimeIdentity(pool({ ...valid, database: 'neondb' }), expected),
    /Sitzungsidentität/);
  await assert.rejects(readConfirmedPostgresRuntimeIdentity(pool(valid, tlsFixture({ authorized: false })), expected), /TLS/);
  assert.equal(releaseCount, 4);
});

test('every restricted physical connection verifies its own TLS, principal, privileges and migration ledger', async () => {
  assert.equal(restrictedConnectionGuard({}), undefined);
  const guard = restrictedConnectionGuard({
    ZERO_DEPLOYMENT_ROLE: 'preview', ZERO_DB_RESTRICTED_RUNTIME: 'true', ZERO_DB_EXPECTED_HOST: expected.host,
    ZERO_DB_EXPECTED_NAME: expected.database, ZERO_DB_EXPECTED_ROLE: expected.role,
    ZERO_DB_EXPECTED_SCHEMA: 'public', ZERO_PREVIEW_PRODUCTION_DB_NAME: 'neondb',
  });
  assert.ok(guard);
  const ledger = ZERO_SCHEMA_MIGRATIONS.map(m => ({ version: m.version, name: m.name, checksum: getZeroSchemaMigrationChecksum(m) }));
  const calls: string[] = [];
  const connection = (id: string, change = '') => ({
    connection: { stream: tlsFixture({ authorized: change !== 'tls' }) },
    query: async (sql: string) => {
      calls.push(id);
      if (sql.includes('AS login')) return { rows: [{ database: expected.database, login: change === 'session' ? 'other' : expected.role,
        role: expected.role, schema: 'public' }] };
      if (sql.includes('AS safe')) return { rows: [{ safe: change !== 'rights', database_name: expected.database }] };
      if (sql.includes('AS privileges_ok')) return { rows: [{ privileges_ok: change !== 'column' }] };
      if (sql.includes('AS principal')) return { rows: [{ principal: change === 'binding' ? 'other' : 'admin:primary' }] };
      if (sql.includes('FROM public.zero_schema_migrations')) return {
        rows: change === 'old' ? ledger.slice(0,-1) : change === 'duplicate' ? [...ledger,ledger[0]] :
          change === 'checksum' ? ledger.map(m => m.version === 13 ? {...m,checksum:'x'} : m) : ledger,
      };
      throw new Error('Unexpected SQL');
    },
  }) as unknown as ClientBase;
  await guard(connection('initial'));
  for (const change of ['tls','session','rights','column','binding','old','duplicate','checksum']) {
    await assert.rejects(guard(connection(change, change)), /ZERO/);
  }
  await guard(connection('reopened'));
  assert.equal(calls.filter(id => id === 'initial').length,5);
  assert.equal(calls.filter(id => id === 'reopened').length,5);
  assert.equal(calls.includes('tls'),false);
});
