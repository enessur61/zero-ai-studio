import { checkServerIdentity, TLSSocket } from 'node:tls';
import type { Pool } from 'pg';

export function confirmedPostgresTlsProtocol(stream: unknown, host: string): string {
  if (!(stream instanceof TLSSocket) || stream.encrypted !== true || stream.authorized !== true) {
    throw new Error('ZERO: PostgreSQL-TLS konnte nicht bestätigt werden.');
  }
  const protocol = stream.getProtocol();
  const peer = stream.getPeerCertificate();
  if (!peer || !peer.raw || (protocol !== 'TLSv1.2' && protocol !== 'TLSv1.3') || checkServerIdentity(host, peer)) {
    throw new Error('ZERO: PostgreSQL-TLS-Identität stimmt nicht mit dem bestätigten Host überein.');
  }
  return protocol;
}

export async function readConfirmedPostgresRuntimeIdentity(pool: Pool, expected: {
  host: string;
  database: string;
  role: string;
  schema: string;
}) {
  const client = await pool.connect();
  try {
    // pg's JavaScript client owns the socket. Neon can terminate client TLS
    // before proxying to Postgres, so server-side pg_stat_ssl alone is insufficient.
    const stream = (client as unknown as { connection?: { stream?: unknown } }).connection?.stream;
    const tlsProtocol = confirmedPostgresTlsProtocol(stream, expected.host);
    const response = await client.query<{ database: string; login: string; role: string; schema: string }>(
      'SELECT current_database() AS database, session_user AS login, current_user AS role, current_schema() AS schema',
    );
    const identity = response.rows[0];
    if (identity?.database !== expected.database || identity.login !== expected.role ||
        identity.role !== expected.role || identity.schema !== expected.schema) {
      throw new Error('ZERO: PostgreSQL-Pool meldet eine unerwartete Sitzungsidentität.');
    }
    return { host: expected.host, ...identity, tlsProtocol, tlsVerified: true } as const;
  } finally {
    client.release();
  }
}
