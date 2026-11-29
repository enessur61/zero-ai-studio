import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { ensureZeroCostResourceSchema } from '../server/zeroCostResourceGuard.ts';

const connectionString = process.env.DATABASE_URL;
if (process.env.ZERO_POSTGRES_TESTS !== 'true' || !connectionString) {
  throw new Error('ZERO schema migration integration requires ZERO_POSTGRES_TESTS=true and DATABASE_URL.');
}
const parsed = new URL(connectionString);
if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
  throw new Error('Refusing to run ZERO schema migration integration against a non-local database.');
}

const pool = new Pool({ connectionString, max: 2 });
try {
  await ensureZeroCostResourceSchema(pool);
  const tables = await pool.query<{ table_name: string }>(`
    SELECT tablename AS table_name
    FROM pg_tables
    WHERE schemaname = 'zero_trust'
    ORDER BY tablename
  `);
  const names = tables.rows.map((row) => row.table_name);
  for (const required of [
    'service_principals', 'trust_roots', 'trusted_keys', 'policies',
    'challenges', 'nonce_escrows', 'idempotency_records', 'verification_jobs',
    'replay_claims', 'evidence_register', 'gate_results', 'conflicts', 'evaluation_results',
    'signing_requests', 'signer_grants', 'kms_operations', 'receipts', 'nonce_escrow_verifications',
  ]) {
    assert.ok(names.includes(required), `missing PostgreSQL table zero_trust.${required}`);
  }

  const fullMatchFks = await pool.query<{ count: string }>(`
    SELECT count(*)::text AS count
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE n.nspname = 'zero_trust' AND c.contype = 'f' AND c.confmatchtype = 'f'
  `);
  assert.ok(Number(fullMatchFks.rows[0]?.count ?? 0) >= 3, 'nullable evidence bindings must use MATCH FULL');

  const gateCheck = await pool.query<{ definition: string }>(`
    SELECT pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'zero_trust' AND t.relname = 'gate_results' AND c.contype = 'c'
  `);
  assert.ok(gateCheck.rows.some((row) => /G1.*G8/.test(row.definition)), 'gate IDs must be constrained to G1-G8');

  const replayFk = await pool.query<{ definition: string }>(`
    SELECT pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'zero_trust' AND t.relname = 'replay_claims' AND c.contype = 'f'
  `);
  assert.ok(
    replayFk.rows.some((row) => row.definition.includes('job_id, challenge_id, workload_identity')),
    'replay claim must be bound to the exact originating challenge and workload',
  );

  const migrations = await pool.query<{ version: number }>(
    'SELECT version FROM zero_schema_migrations ORDER BY version',
  );
  assert.deepEqual(migrations.rows.map((row) => Number(row.version)), [1, 2, 3, 4, 5, 6, 7]);

  const globalMigrations = await pool.query<{ version: number }>(
    'SELECT version FROM public.zero_schema_global_migrations ORDER BY version',
  );
  assert.deepEqual(globalMigrations.rows.map((row) => Number(row.version)), [5, 6, 7]);

  await ensureZeroCostResourceSchema(pool);
  const repeated = await pool.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM pg_tables WHERE schemaname = 'zero_trust'",
  );
  assert.equal(repeated.rows[0]?.count, String(names.length), 'repeat initialization must not duplicate trust tables');
  console.log('ZERO Trust PostgreSQL 16 migration integration passed.');
} finally {
  await pool.end();
}
