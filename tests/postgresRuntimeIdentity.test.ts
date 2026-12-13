import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TLSSocket } from 'node:tls';
import type { Pool } from 'pg';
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
