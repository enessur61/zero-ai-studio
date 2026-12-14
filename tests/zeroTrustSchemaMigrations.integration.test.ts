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
    'kms_status_observations', 'receipt_verification_records',
    'witness_sets', 'witness_members', 'witness_votes', 'global_fork_fence', 'fork_fence_events',
    'recovery_cases', 'recovery_approvals', 'audit_events', 'audit_head',
    'outbox_events', 'outbox_receipts', 'outbox_receipt_verifications',
  ]) {
    assert.ok(names.includes(required), `missing PostgreSQL table zero_trust.${required}`);
  }


  const rlsCoverage = await pool.query<{ count: string; total: string }>(`
    SELECT count(*) FILTER (WHERE c.relrowsecurity AND c.relforcerowsecurity)::text AS count,
           count(*)::text AS total
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'zero_trust' AND c.relkind = 'r'
  `);
  assert.equal(rlsCoverage.rows[0]?.count, rlsCoverage.rows[0]?.total,
    'every ZERO Trust table must enable and force row-level security');

  const requiredFunctions = [
    'zero_trust.create_witness_set(uuid,uuid,bigint,uuid,bigint,bytea,bytea,integer)',
    'zero_trust.record_witness_vote(uuid,uuid,text,bytea,bytea)',
    'zero_trust.verify_witness_vote(uuid,boolean,bytea)',
    'zero_trust.activate_witness_set(uuid)',
    'zero_trust.advance_global_fork_fence(uuid,bigint,bytea,bytea,bytea)',
    'zero_trust.create_recovery_case(uuid,text,text,bytea,bytea)',
    'zero_trust.submit_recovery_approval(uuid,uuid,text,bytea)',
    'zero_trust.verify_recovery_approval(uuid,boolean,bytea)',
    'zero_trust.reconcile_recovery_case(uuid,text,bytea)',
    'zero_trust.initialize_audit_genesis(uuid,bytea)',
    'zero_trust.append_audit_event(uuid,text,bytea)',
    'zero_trust.enqueue_outbox_event(uuid,text,text,text,text,bytea)',
    'zero_trust.lease_outbox_event(uuid,integer)',
    'zero_trust.acknowledge_outbox_receipt(uuid,uuid,bytea,bytea)',
    'zero_trust.verify_outbox_receipt(uuid,boolean,bytea)',
  ];
  for (const signature of requiredFunctions) {
    const exists = await pool.query<{ present: boolean }>('SELECT to_regprocedure($1) IS NOT NULL AS present', [signature]);
    assert.equal(exists.rows[0]?.present, true, `missing ZERO Trust function ${signature}`);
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
  assert.deepEqual(migrations.rows.map((row) => Number(row.version)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);

  const globalMigrations = await pool.query<{ version: number }>(
    'SELECT version FROM public.zero_schema_global_migrations ORDER BY version',
  );
  assert.deepEqual(globalMigrations.rows.map((row) => Number(row.version)), [5, 6, 7, 8, 9, 10, 11, 12, 13]);
  // Exercise the real PostgreSQL functions with synthetic keys and attestations only.
  // This proves transaction/constraint behavior, not external KMS cryptographic validity.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const expectDatabaseReject = async (action: () => Promise<unknown>, expected: RegExp): Promise<void> => {
      await client.query('SAVEPOINT zero_expected_rejection');
      try {
        await assert.rejects(action, expected);
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT zero_expected_rejection');
        await client.query('RELEASE SAVEPOINT zero_expected_rejection');
      }
    };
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

    await expectDatabaseReject(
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

    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.challenges SET status = 'CONSUMED', consumed_at = clock_timestamp() WHERE challenge_id = $1",
        [challengeId],
      ),
      /challenge transition requires its mapped workload/,
    );
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'EVALUATOR_WORKLOAD'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await expectDatabaseReject(
      async () => {
        await client.query(
          "UPDATE zero_trust.challenges SET status = 'CONSUMED', consumed_at = clock_timestamp() WHERE challenge_id = $1",
          [challengeId],
        );
        await client.query('SET CONSTRAINTS zero_trust.zero_trust_consumed_challenge_claim_commit IMMEDIATE');
      },
      /consumed challenge requires its exact replay claim/,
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
    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.verification_jobs SET status = 'EVALUATED', started_at = clock_timestamp(), completed_at = clock_timestamp() WHERE job_id = $1",
        [jobId],
      ),
      /verification job transition requires its mapped workload/,
    );
    const sameJob = await client.query<{ create_verification_job: string }>(
      'SELECT zero_trust.create_verification_job($1, $2, $3, $4, $5)',
      [jobId, verificationId, claimId, inputDigest, runtimeDigest],
    );
    assert.equal(sameJob.rows[0]?.create_verification_job, jobId);
    await expectDatabaseReject(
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

    const started = await client.query<{ start_verification_job: string }>(
      'SELECT zero_trust.start_verification_job($1)',
      [jobId],
    );
    assert.equal(started.rows[0]?.start_verification_job, 'RUNNING');

    const gateEvidence: Array<{ gateId: string; evidenceId: string; contentDigest: Buffer; resultDigest: Buffer }> = [];
    for (let index = 1; index <= 8; index += 1) {
      const gateId = `G${index}`;
      const evidenceId = randomUUID();
      const contentDigest = Buffer.alloc(32, 0x90 + index);
      const resultDigest = Buffer.alloc(32, 0xa0 + index);
      gateEvidence.push({ gateId, evidenceId, contentDigest, resultDigest });
      await client.query(
        'SELECT zero_trust.register_evidence($1, $2, $3, $4, $5)',
        [evidenceId, jobId, `synthetic-${gateId}`, contentDigest, `ci-source:${gateId}`],
      );
      const sameEvidence = await client.query<{ register_evidence: string }>(
        'SELECT zero_trust.register_evidence($1, $2, $3, $4, $5)',
        [evidenceId, jobId, `synthetic-${gateId}`, contentDigest, `ci-source:${gateId}`],
      );
      assert.equal(sameEvidence.rows[0]?.register_evidence, evidenceId);
    }
    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.evidence_register SET verification_status = 'VERIFIED', verifier_identity = 'ci:forged-verifier', verified_at = clock_timestamp() WHERE evidence_id = $1",
        [gateEvidence[0]?.evidenceId],
      ),
      /evidence transition requires a matching independent verification record/,
    );

    await expectDatabaseReject(
      () => client.query(
        'SELECT zero_trust.record_gate_result($1, $2, $3, $4, $5, $6)',
        [jobId, 'G1', 'PASS', gateEvidence[0]?.evidenceId, gateEvidence[0]?.contentDigest, gateEvidence[0]?.resultDigest],
      ),
      /has not passed independent verification/,
    );

    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RESULT_VERIFIER'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    for (const item of gateEvidence) {
      await client.query(
        'SELECT zero_trust.record_evidence_verification($1, $2, $3, TRUE)',
        [item.evidenceId, item.contentDigest, Buffer.alloc(32, 0xb0 + Number(item.gateId.slice(1)))],
      );
      await client.query(
        'SELECT zero_trust.record_evidence_verification($1, $2, $3, TRUE)',
        [item.evidenceId, item.contentDigest, Buffer.alloc(32, 0xb0 + Number(item.gateId.slice(1)))],
      );
    }

    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'EVALUATOR_WORKLOAD'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    for (const item of gateEvidence) {
      if (item.gateId === 'G8') {
        await client.query(
          'SELECT zero_trust.record_gate_result($1, $2, $3, $4, $5, $6)',
          [jobId, item.gateId, 'UNKNOWN', null, null, null],
        );
      } else {
        await client.query(
          'SELECT zero_trust.record_gate_result($1, $2, $3, $4, $5, $6)',
          [jobId, item.gateId, 'PASS', item.evidenceId, item.contentDigest, item.resultDigest],
        );
      }
    }
    await client.query(
      'SELECT zero_trust.record_gate_result($1, $2, $3, $4, $5, $6)',
      [jobId, gateEvidence[0]?.gateId, 'PASS', gateEvidence[0]?.evidenceId, gateEvidence[0]?.contentDigest, gateEvidence[0]?.resultDigest],
    );

    const openConflictId = randomUUID();
    const resolvedConflictId = randomUUID();
    await client.query(
      'SELECT zero_trust.open_conflict($1, $2, $3, $4, $5, $6)',
      [openConflictId, jobId, 'SYNTHETIC_OPEN_CONFLICT', Buffer.alloc(32, 0xc1), null, null],
    );
    await client.query(
      'SELECT zero_trust.open_conflict($1, $2, $3, $4, $5, $6)',
      [resolvedConflictId, jobId, 'SYNTHETIC_RESOLVED_CONFLICT', Buffer.alloc(32, 0xc2), gateEvidence[0]?.evidenceId, gateEvidence[0]?.contentDigest],
    );
    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.conflicts SET status = 'RESOLVED', resolved_at = clock_timestamp(), resolver_identity = 'ci:forged-resolver' WHERE conflict_id = $1",
        [openConflictId],
      ),
      /conflict resolution requires the mapped evaluation operator/,
    );

    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'EVALUATION_OPERATOR'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query(
      "SELECT zero_trust.resolve_conflict($1, 'RESOLVED')",
      [resolvedConflictId],
    );
    await client.query(
      "SELECT zero_trust.resolve_conflict($1, 'RESOLVED')",
      [resolvedConflictId],
    );

    const gatePayload = await client.query<{ gates: Array<Record<string, unknown>> }>(`
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'gate_id', g.gate_id,
        'status', g.status,
        'evidence_id', g.evidence_id,
        'evidence_digest', CASE WHEN g.evidence_content_digest IS NULL THEN NULL ELSE encode(g.evidence_content_digest, 'hex') END,
        'result_digest', CASE WHEN g.result_digest IS NULL THEN NULL ELSE encode(g.result_digest, 'hex') END
      ) ORDER BY g.gate_id), '[]'::jsonb) AS gates
      FROM zero_trust.gate_results AS g WHERE g.job_id = $1
    `, [jobId]);
    const conflictPayload = await client.query<{ conflicts: Array<Record<string, unknown>> }>(`
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'conflict_id', c.conflict_id,
        'type', c.conflict_type,
        'status', c.status,
        'details_digest', encode(c.details_digest, 'hex'),
        'evidence_id', c.evidence_id,
        'evidence_digest', CASE WHEN c.evidence_content_digest IS NULL THEN NULL ELSE encode(c.evidence_content_digest, 'hex') END
      ) ORDER BY c.conflict_id), '[]'::jsonb) AS conflicts
      FROM zero_trust.conflicts AS c WHERE c.job_id = $1
    `, [jobId]);
    const canonicalResult = Buffer.from(JSON.stringify({
      job_id: jobId,
      verification_id: verificationId,
      policy_id: policyId,
      policy_epoch: 1,
      policy_digest: policyDigest.toString('hex'),
      input_digest: inputDigest.toString('hex'),
      decision: 'POLICY_HOLD',
      gates: gatePayload.rows[0]?.gates ?? [],
      conflicts: conflictPayload.rows[0]?.conflicts ?? [],
    }));
    const resultDigest = createHash('sha256').update(canonicalResult).digest();
    const finalized = await client.query<{ decision: string; result_digest: Buffer }>(
      'SELECT * FROM zero_trust.finalize_evaluation($1, $2, $3)',
      [jobId, canonicalResult, resultDigest],
    );
    assert.equal(finalized.rows[0]?.decision, 'POLICY_HOLD');
    assert.deepEqual(finalized.rows[0]?.result_digest, resultDigest);
    const replayedFinalize = await client.query<{ decision: string; result_digest: Buffer }>(
      'SELECT * FROM zero_trust.finalize_evaluation($1, $2, $3)',
      [jobId, canonicalResult, resultDigest],
    );
    assert.equal(replayedFinalize.rows[0]?.decision, 'POLICY_HOLD');
    assert.deepEqual(replayedFinalize.rows[0]?.result_digest, resultDigest);

    const keyId = randomUUID();
    const signingRequestId = randomUUID();
    const grantId = randomUUID();
    const kmsOperationId = randomUUID();
    const authorizationDigest = Buffer.alloc(32, 0xd1);
    const kmsSignature = Buffer.from('synthetic-kms-signature-for-state-machine-test');
    const dssePae = Buffer.from('DSSEv1 58 application/vnd.zero.tlc-evaluation-result.v1+json 123 {"synthetic":true}');
    const kmsRequestDigest = createHash('sha256').update(dssePae).digest();
    const kmsSignatureDigest = createHash('sha256').update(kmsSignature).digest();
    const grantExpiresAt = new Date(Date.now() + 180_000);
    await client.query(
      `INSERT INTO zero_trust.trusted_keys
       (key_id, key_version, root_id, root_version, algorithm, public_key, status, valid_from, valid_until)
       VALUES ($1, 1, $2, 1, 'ED25519', $3, 'ACTIVE', clock_timestamp() - interval '1 minute', clock_timestamp() + interval '10 minutes')`,
      [keyId, rootId, Buffer.alloc(32, 0xd2)],
    );
    await client.query(
      `INSERT INTO zero_trust.signing_requests
       (request_id, job_id, verification_id, policy_id, policy_epoch, policy_digest,
        result_digest, status)
       VALUES ($1, $2, $3, $4, 1, $5, $6, 'PENDING')`,
      [signingRequestId, jobId, verificationId, policyId, policyDigest, resultDigest],
    );
    await expectDatabaseReject(
      () => client.query(
        'SELECT zero_trust.issue_signer_grant($1, $2, $3, 1, $4, 1, $5, $6, $7)',
        [randomUUID(), signingRequestId, rootId, keyId, challengeId, authorizationDigest, grantExpiresAt],
      ),
      /requires the exact ACCEPTED evaluation result/,
    );
    await client.query(
      `UPDATE zero_trust.signing_requests
       SET status = 'AUTHORIZED', authorized_at = clock_timestamp()
       WHERE request_id = $1`,
      [signingRequestId],
    );
    // This synthetic grant bypasses only the issuer so downstream KMS state transitions
    // can be exercised against a POLICY_HOLD result. Receipt commit must still reject it.
    await client.query(
      `INSERT INTO zero_trust.signer_grants
       (grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version,
        policy_digest, input_digest, challenge_id, challenge_workload_identity,
        authorization_digest, status, issued_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, 1, $6, 1, $7, $8, $9, $10, $11, 'ISSUED', clock_timestamp(), $12)`,
      [
        grantId, signingRequestId, jobId, resultDigest, rootId, keyId, policyDigest,
        inputDigest, challengeId, workloadIdentity, authorizationDigest, grantExpiresAt,
      ],
    );
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RECEIPT_SIGNER'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query('SELECT zero_trust.claim_signer_grant($1)', [grantId]);
    await client.query(
      'SELECT zero_trust.prepare_kms_operation($1, $2, $3, $4)',
      [kmsOperationId, grantId, 'receipt-signature-v1', kmsRequestDigest],
    );
    await client.query(
      "SELECT zero_trust.mark_kms_submitted($1, 'ci-kms-operation-ref')",
      [kmsOperationId],
    );
    await client.query('SELECT zero_trust.mark_kms_unknown($1)', [kmsOperationId]);
    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.kms_operations SET status = 'SUCCEEDED', completed_at = clock_timestamp(), result_digest_from_kms = $2 WHERE operation_id = $1",
        [kmsOperationId, Buffer.alloc(32, 0x96)],
      ),
      /KMS transition requires signer ownership or independent KMS reconciliation/,
    );
    await expectDatabaseReject(
      () => client.query('DELETE FROM zero_trust.kms_operations WHERE operation_id = $1', [kmsOperationId]),
      /trust state rows cannot be deleted directly/,
    );
    await expectDatabaseReject(
      () => client.query(
        "SELECT zero_trust.mark_kms_submitted($1, 'ci-kms-operation-ref')",
        [kmsOperationId],
      ),
      /blind retry is forbidden/,
    );

    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'KMS_VERIFIER'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query(
      `SELECT zero_trust.record_kms_status_observation(
        $1, $2, 'SUCCEEDED', $3, $4, 'ci-kms-operation-ref', $5
      )`,
      [randomUUID(), kmsOperationId, kmsRequestDigest, kmsSignatureDigest, Buffer.alloc(32, 0xd3)],
    );
    const reconciledKms = await client.query<{ reconcile_kms_operation: string }>(
      'SELECT zero_trust.reconcile_kms_operation($1)',
      [kmsOperationId],
    );
    assert.equal(reconciledKms.rows[0]?.reconcile_kms_operation, 'SUCCEEDED');
    const kmsState = await client.query<{ status: string }>(
      'SELECT status FROM zero_trust.kms_operations WHERE operation_id = $1',
      [kmsOperationId],
    );
    assert.equal(kmsState.rows[0]?.status, 'SUCCEEDED');

    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RECEIPT_SIGNER'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await expectDatabaseReject(
      () => client.query(
        'SELECT zero_trust.commit_receipt($1, $2, $3, $4, $5)',
        [
          randomUUID(), kmsOperationId,
          'application/vnd.zero.tlc-evaluation-result.v1+json', dssePae, kmsSignature,
        ],
      ),
      /requires the exact ACCEPTED evaluation result/,
    );
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'EVALUATION_OPERATOR'
       WHERE database_role = $1::name`,
      [databaseRole],
    );

    await expectDatabaseReject(
      () => client.query("SELECT zero_trust.resolve_conflict($1, 'RESOLVED')", [openConflictId]),
      /before evaluation finalization/,
    );
    await expectDatabaseReject(
      () => client.query('UPDATE zero_trust.gate_results SET status = \'FAIL\' WHERE job_id = $1 AND gate_id = \'G1\'', [jobId]),
      /append-only\/immutable/,
    );

    const witnessSetId = randomUUID();
    const witnessA = `ci:witness-a:${randomUUID()}`;
    const witnessB = `ci:witness-b:${randomUUID()}`;
    const witnessMembersCanonical = [witnessA, witnessB].sort()
      .map((identity) => `${identity}:${keyId}:1`).join('\\n');
    const witnessSetDigest = createHash('sha256').update(witnessMembersCanonical).digest();
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'TRUST_POLICY_ADMIN', workload_identity = 'ci:trust-admin'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query(
      'SELECT zero_trust.create_witness_set($1, $2, 1, $3, 1, $4, $5, 2)',
      [witnessSetId, rootId, policyId, policyDigest, witnessSetDigest],
    );
    await client.query('SELECT zero_trust.add_witness_member($1, $2, $3, 1)', [witnessSetId, witnessA, keyId]);
    await client.query('SELECT zero_trust.add_witness_member($1, $2, $3, 1)', [witnessSetId, witnessB, keyId]);
    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.witness_sets SET status = 'ACTIVE', activated_at = clock_timestamp() WHERE witness_set_id = $1",
        [witnessSetId],
      ),
      /witness activation requires exact member digest and independently verified approval quorum/,
    );
    const voteA = randomUUID();
    const voteB = randomUUID();
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'WITNESS_OPERATOR', workload_identity = $2
       WHERE database_role = $1::name`,
      [databaseRole, witnessA],
    );
    await client.query(
      'SELECT zero_trust.record_witness_vote($1, $2, $3, $4, $5)',
      [voteA, witnessSetId, 'APPROVE', Buffer.alloc(32, 0xe1), Buffer.from('synthetic-witness-signature-a')],
    );
    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.witness_votes SET status = 'VERIFIED', verified_at = clock_timestamp(), verifier_identity = 'ci:forged-verifier', verification_attestation_digest = $2 WHERE vote_id = $1",
        [voteA, Buffer.alloc(32, 0x99)],
      ),
      /witness vote verification requires its independent mapped verifier/,
    );
    await expectDatabaseReject(
      () => client.query('DELETE FROM zero_trust.witness_votes WHERE vote_id = $1', [voteA]),
      /trust state rows cannot be deleted directly/,
    );
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RESULT_VERIFIER', workload_identity = 'ci:independent-verifier'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query('SELECT zero_trust.verify_witness_vote($1, TRUE, $2)', [voteA, Buffer.alloc(32, 0xe2)]);
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'WITNESS_OPERATOR', workload_identity = $2
       WHERE database_role = $1::name`,
      [databaseRole, witnessB],
    );
    await client.query(
      'SELECT zero_trust.record_witness_vote($1, $2, $3, $4, $5)',
      [voteB, witnessSetId, 'APPROVE', Buffer.alloc(32, 0xe3), Buffer.from('synthetic-witness-signature-b')],
    );
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RESULT_VERIFIER', workload_identity = 'ci:independent-verifier'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query('SELECT zero_trust.verify_witness_vote($1, TRUE, $2)', [voteB, Buffer.alloc(32, 0xe4)]);
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'TRUST_POLICY_ADMIN', workload_identity = 'ci:trust-admin'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await expectDatabaseReject(
      () => client.query('SELECT zero_trust.add_witness_member($1, $2, $3, 1)', [witnessSetId, `ci:witness-late:${randomUUID()}`, keyId]),
      /membership is frozen/,
    );
    const activatedWitnessSet = await client.query<{ activate_witness_set: string }>(
      'SELECT zero_trust.activate_witness_set($1)', [witnessSetId],
    );
    assert.equal(activatedWitnessSet.rows[0]?.activate_witness_set, 'ACTIVE');

    const fenceHead0 = Buffer.alloc(32, 0x71);
    const fenceHead1 = Buffer.alloc(32, 0x72);
    const fenceHead2 = Buffer.alloc(32, 0x73);
    const advancedFence = await client.query<{ advance_global_fork_fence: string }>(
      'SELECT zero_trust.advance_global_fork_fence($1, 0, $2, $3, $4)',
      [randomUUID(), fenceHead0, fenceHead1, Buffer.alloc(32, 0xe5)],
    );
    assert.equal(advancedFence.rows[0]?.advance_global_fork_fence, 'ADVANCED');
    const forkDetected = await client.query<{ advance_global_fork_fence: string }>(
      'SELECT zero_trust.advance_global_fork_fence($1, 0, $2, $3, $4)',
      [randomUUID(), fenceHead0, Buffer.alloc(32, 0x74), Buffer.alloc(32, 0xe6)],
    );
    assert.equal(forkDetected.rows[0]?.advance_global_fork_fence, 'FORK_DETECTED');
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RECOVERY_OPERATOR', workload_identity = 'ci:recovery-requester'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    const recoveryId = randomUUID();
    await client.query(
      'SELECT zero_trust.create_recovery_case($1, $2, $3, $4, $5)',
      [recoveryId, 'GLOBAL_FORK_FENCE', 'global', Buffer.alloc(32, 0xe7), fenceHead1],
    );
    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.global_fork_fence SET status = 'OPEN', fence_epoch = fence_epoch + 1, chain_digest = $1, reason_code = NULL, updated_at = clock_timestamp() WHERE singleton",
        [fenceHead2],
      ),
      /fork fence reopening requires matching reconciled four-eyes recovery/,
    );
    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.recovery_cases SET status = 'RECONCILED', outcome_digest = $2, reconciled_at = clock_timestamp(), reconciled_by = 'ci:recovery-requester' WHERE recovery_id = $1",
        [recoveryId, Buffer.alloc(32, 0x98)],
      ),
      /recovery reconciliation lacks independently verified four-eyes approval/,
    );
    const approvalId = randomUUID();
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RECOVERY_OPERATOR', workload_identity = 'ci:recovery-approver'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query(
      'SELECT zero_trust.submit_recovery_approval($1, $2, $3, $4)',
      [approvalId, recoveryId, 'APPROVE', Buffer.alloc(32, 0xe8)],
    );
    await expectDatabaseReject(
      () => client.query(
        "UPDATE zero_trust.recovery_approvals SET status = 'VERIFIED', verified_at = clock_timestamp(), verifier_identity = 'ci:forged-verifier', attestation_digest = $2 WHERE approval_id = $1",
        [approvalId, Buffer.alloc(32, 0x97)],
      ),
      /recovery approval verification requires its independent mapped verifier/,
    );
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RESULT_VERIFIER', workload_identity = 'ci:independent-verifier'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query('SELECT zero_trust.verify_recovery_approval($1, TRUE, $2)', [approvalId, Buffer.alloc(32, 0xe9)]);
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RECOVERY_OPERATOR', workload_identity = 'ci:recovery-requester'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    const reconciledRecovery = await client.query<{ reconcile_recovery_case: string }>(
      'SELECT zero_trust.reconcile_recovery_case($1, $2, $3)',
      [recoveryId, 'RECONCILED', Buffer.alloc(32, 0xea)],
    );
    assert.equal(reconciledRecovery.rows[0]?.reconcile_recovery_case, 'RECONCILED');
    const clearedFence = await client.query<{ clear_global_fork_fence: string }>(
      'SELECT zero_trust.clear_global_fork_fence($1, $2, $3, $4, $5)',
      [recoveryId, fenceHead1, fenceHead2, randomUUID(), Buffer.alloc(32, 0xeb)],
    );
    assert.equal(clearedFence.rows[0]?.clear_global_fork_fence, 'OPEN');

    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'SECURITY_AUDITOR', workload_identity = 'ci:audit-genesis'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    const genesisDigest = Buffer.alloc(32, 0xec);
    const genesisSequence = await client.query<{ initialize_audit_genesis: string }>(
      'SELECT zero_trust.initialize_audit_genesis($1, $2)',
      [randomUUID(), genesisDigest],
    );
    assert.equal(Number(genesisSequence.rows[0]?.initialize_audit_genesis), 1);
    const auditSequence = await client.query<{ append_audit_event: string }>(
      'SELECT zero_trust.append_audit_event($1, $2, $3)',
      [randomUUID(), 'CI_SYNTHETIC_AUDIT_EVENT', Buffer.alloc(32, 0xed)],
    );
    assert.equal(Number(auditSequence.rows[0]?.append_audit_event), 2);
    await expectDatabaseReject(
      () => client.query('UPDATE zero_trust.audit_events SET event_type = $1 WHERE sequence_no = 1', ['TAMPERED']),
      /append-only/,
    );

    const outboxEventId = randomUUID();
    const outboxReceiptId = randomUUID();
    const outboxPayload = Buffer.from('synthetic-zero-recipient-receipt-payload');
    const outboxPayloadDigest = createHash('sha256').update(outboxPayload).digest();
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'TRUST_POLICY_ADMIN', workload_identity = 'ci:trust-admin'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    await client.query(
      'SELECT zero_trust.enqueue_outbox_event($1, $2, $3, $4, $5, $6)',
      [outboxEventId, 'CI', jobId, 'CI_RECEIPT_REQUIRED', 'ci:outbox-recipient', outboxPayload],
    );
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'OUTBOX_RECEIVER', workload_identity = 'ci:outbox-recipient'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    const leasedOutbox = await client.query<{ event_id: string; payload_digest: Buffer }>(
      'SELECT * FROM zero_trust.lease_outbox_event($1, 30)', [outboxEventId],
    );
    assert.equal(leasedOutbox.rows[0]?.event_id, outboxEventId);
    assert.deepEqual(leasedOutbox.rows[0]?.payload_digest, outboxPayloadDigest);
    await client.query(
      'SELECT zero_trust.acknowledge_outbox_receipt($1, $2, $3, $4)',
      [outboxReceiptId, outboxEventId, outboxPayloadDigest, Buffer.alloc(32, 0xee)],
    );
    await client.query(
      `UPDATE zero_trust.service_principals SET role_code = 'RESULT_VERIFIER', workload_identity = 'ci:independent-verifier'
       WHERE database_role = $1::name`,
      [databaseRole],
    );
    const outboxAck = await client.query<{ verify_outbox_receipt: string }>(
      'SELECT zero_trust.verify_outbox_receipt($1, TRUE, $2)',
      [outboxEventId, Buffer.alloc(32, 0xef)],
    );
    assert.equal(outboxAck.rows[0]?.verify_outbox_receipt, 'ACKNOWLEDGED');
    const outboxStatus = await client.query<{ status: string }>(
      'SELECT status FROM zero_trust.outbox_events WHERE event_id = $1', [outboxEventId],
    );
    assert.equal(outboxStatus.rows[0]?.status, 'ACKNOWLEDGED');
    await expectDatabaseReject(
      () => client.query('UPDATE zero_trust.outbox_receipts SET receipt_digest = $1 WHERE event_id = $2', [Buffer.alloc(32, 0x01), outboxEventId]),
      /append-only/,
    );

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
  const version = (await pool.query('SHOW server_version')).rows[0].server_version;
  console.log('ZERO Trust PostgreSQL ' + version + ' migration integration passed.');
} finally {
  await pool.end();
}
