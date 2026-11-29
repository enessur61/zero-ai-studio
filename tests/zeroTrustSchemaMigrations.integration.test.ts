import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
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
    'signing_requests', 'signer_grants', 'kms_operations', 'receipts', 'nonce_escrow_verifications', 'evidence_verification_records',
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
  assert.deepEqual(migrations.rows.map((row) => Number(row.version)), [1, 2, 3, 4, 5, 6, 7, 8]);

  const globalMigrations = await pool.query<{ version: number }>(
    'SELECT version FROM public.zero_schema_global_migrations ORDER BY version',
  );
  assert.deepEqual(globalMigrations.rows.map((row) => Number(row.version)), [5, 6, 7, 8]);
  // Exercise the real PostgreSQL functions with synthetic keys and attestations only.
  // This proves transaction/constraint behavior, not external KMS cryptographic validity.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const session = await client.query<{ role_name: string }>('SELECT session_user::text AS role_name');
    const databaseRole = session.rows[0]?.role_name;
    assert.ok(databaseRole);
    const workloadIdentity = `ci:zero-trust:${randomUUID()}`;
    const rootId = randomUUID();
    const policyId = randomUUID();
    const rootDigest = Buffer.alloc(32, 0x11);
    const policyDigest = Buffer.alloc(32, 0x22);
    await client.query(
      `INSERT INTO zero_trust.service_principals (database_role, workload_identity, role_code, enabled)
       VALUES ($1::name, $2, 'EVIDENCE_SUBMITTER', TRUE)
       ON CONFLICT (database_role) DO UPDATE
       SET workload_identity = EXCLUDED.workload_identity, role_code = EXCLUDED.role_code, enabled = TRUE`,
      [databaseRole, workloadIdentity],
    );
    await client.query(
      `INSERT INTO zero_trust.trust_roots
       (root_id, root_version, root_digest, canonical_envelope, status, activated_at)
       VALUES ($1, 1, $2, $3, 'ACTIVE', clock_timestamp())`,
      [rootId, rootDigest, Buffer.from('synthetic-root-envelope')],
    );
    await client.query(
      `INSERT INTO zero_trust.policies
       (policy_id, policy_epoch, policy_version, policy_digest, canonical_policy,
        root_id, root_version, status, activated_at)
       VALUES ($1, 1, '1.0.0', $2, $3, $4, 1, 'ACTIVE', clock_timestamp())`,
      [policyId, policyDigest, Buffer.from('{}'), rootId],
    );

    const challengeId = randomUUID();
    const requestDigest = Buffer.alloc(32, 0x33);
    const nonceCiphertext = Buffer.from('synthetic-kms-encrypted-nonce');
    const responseCiphertext = Buffer.from('synthetic-kms-encrypted-response');
    const aadDigest = Buffer.alloc(32, 0x44);
    const expiresAt = new Date(Date.now() + 60_000);
    const issued = await client.query<{
      challenge_id: string; workload_identity: string; response_ciphertext: Buffer;
      status: string; replayed: boolean;
    }>(
      `SELECT * FROM zero_trust.issue_challenge(
        $1, $2, $3, 1, $4, $5, $6, $7, $8, 'ci-kms-key', 'v1', $9, $10
      )`,
      [
        challengeId, Buffer.alloc(32, 0x55), policyId, policyDigest,
        `issue:${challengeId}`, requestDigest, nonceCiphertext, responseCiphertext,
        aadDigest, expiresAt,
      ],
    );
    assert.equal(issued.rows[0]?.challenge_id, challengeId);
    assert.equal(issued.rows[0]?.workload_identity, workloadIdentity);
    assert.equal(issued.rows[0]?.status, 'ISSUED');
    assert.equal(issued.rows[0]?.replayed, false);
    assert.deepEqual(issued.rows[0]?.response_ciphertext, responseCiphertext);

    const replayedIssue = await client.query<{
      challenge_id: string; response_ciphertext: Buffer; replayed: boolean;
    }>(
      `SELECT * FROM zero_trust.issue_challenge(
        $1, $2, $3, 1, $4, $5, $6, $7, $8, 'ci-kms-key', 'v1', $9, $10
      )`,
      [
        randomUUID(), Buffer.alloc(32, 0x56), policyId, policyDigest,
        `issue:${challengeId}`, requestDigest, Buffer.from('different-ciphertext'),
        Buffer.from('different-response'), aadDigest, expiresAt,
      ],
    );
    assert.equal(replayedIssue.rows[0]?.challenge_id, challengeId);
    assert.equal(replayedIssue.rows[0]?.replayed, true);
    assert.deepEqual(replayedIssue.rows[0]?.response_ciphertext, responseCiphertext);

    await assert.rejects(
      () => client.query(
        `SELECT * FROM zero_trust.issue_challenge(
          $1, $2, $3, 1, $4, $5, $6, $7, $8, 'ci-kms-key', 'v1', $9, $10
        )`,
        [
          randomUUID(), Buffer.alloc(32, 0x57), policyId, policyDigest,
          `issue:${challengeId}`, Buffer.alloc(32, 0x34), nonceCiphertext,
          responseCiphertext, aadDigest, expiresAt,
        ],
      ),
      /different request/,
    );

    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'KMS_VERIFIER'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query(
      `SELECT zero_trust.record_nonce_escrow_verification(
        $1, $2, $3, 'ci-kms-key', 'v1', $4, TRUE
      )`,
      [
        challengeId,
        createHash('sha256').update(nonceCiphertext).digest(),
        aadDigest,
        Buffer.alloc(32, 0x66),
      ],
    );

    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'EVALUATOR_WORKLOAD'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    const claimId = randomUUID();
    const consumed = await client.query<{ claim_id: string; replayed: boolean }>(
      'SELECT * FROM zero_trust.consume_challenge($1, $2, $3)',
      [challengeId, claimId, requestDigest],
    );
    assert.equal(consumed.rows[0]?.claim_id, claimId);
    assert.equal(consumed.rows[0]?.replayed, false);
    const replayedConsume = await client.query<{ claim_id: string; replayed: boolean }>(
      'SELECT * FROM zero_trust.consume_challenge($1, $2, $3)',
      [challengeId, randomUUID(), requestDigest],
    );
    assert.equal(replayedConsume.rows[0]?.claim_id, claimId);
    assert.equal(replayedConsume.rows[0]?.replayed, true);

    const jobId = randomUUID();
    const verificationId = randomUUID();
    const inputDigest = Buffer.alloc(32, 0x77);
    const runtimeDigest = Buffer.alloc(32, 0x88);
    const createdJob = await client.query<{ create_verification_job: string }>(
      'SELECT zero_trust.create_verification_job($1, $2, $3, $4, $5)',
      [jobId, verificationId, claimId, inputDigest, runtimeDigest],
    );
    assert.equal(createdJob.rows[0]?.create_verification_job, jobId);
    const sameJob = await client.query<{ create_verification_job: string }>(
      'SELECT zero_trust.create_verification_job($1, $2, $3, $4, $5)',
      [jobId, verificationId, claimId, inputDigest, runtimeDigest],
    );
    assert.equal(sameJob.rows[0]?.create_verification_job, jobId);
    await assert.rejects(
      () => client.query(
        'SELECT zero_trust.create_verification_job($1, $2, $3, $4, $5)',
        [jobId, randomUUID(), claimId, inputDigest, runtimeDigest],
      ),
      /different job request/,
    );
    const binding = await client.query<{ job_id: string; challenge_id: string }>(
      'SELECT job_id, challenge_id FROM zero_trust.replay_claims WHERE claim_id = $1',
      [claimId],
    );
    assert.equal(binding.rows[0]?.job_id, jobId);
    assert.equal(binding.rows[0]?.challenge_id, challengeId);
    await client.query('ROLLBACK');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  await ensureZeroCostResourceSchema(pool);
  const repeated = await pool.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM pg_tables WHERE schemaname = 'zero_trust'",
  );
  assert.equal(repeated.rows[0]?.count, String(names.length), 'repeat initialization must not duplicate trust tables');
  console.log('ZERO Trust PostgreSQL 16 migration integration passed.');
} finally {
  await pool.end();
}
