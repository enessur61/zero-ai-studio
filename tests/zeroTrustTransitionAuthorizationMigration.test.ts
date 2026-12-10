import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(
  new URL('../db/migrations/0012_zero_trust_transition_authorization.sql', import.meta.url),
  'utf8',
);
const registry = await readFile(new URL('../server/schemaMigrations.ts', import.meta.url), 'utf8');
const controlPlane = await readFile(
  new URL('../db/migrations/0011_zero_trust_control_plane_closeout.sql', import.meta.url),
  'utf8',
);
const integration = await readFile(
  new URL('./zeroTrustSchemaMigrations.integration.test.ts', import.meta.url),
  'utf8',
);

assert.match(registry, /version: 12,[\s\S]*?zero-trust-transition-authorization-hardening[\s\S]*?ZERO_TRUST_TRANSITION_AUTHORIZATION_SQL/);
assert.match(sql, /CREATE OR REPLACE FUNCTION zero_trust\.guard_authorized_state_transition/);
for (const table of [
  'witness_votes', 'recovery_approvals', 'witness_sets', 'recovery_cases',
  'global_fork_fence', 'signing_requests', 'signer_grants', 'kms_operations',
  'receipts', 'evidence_register', 'verification_jobs', 'conflicts', 'challenges',
]) {
  assert.match(sql, new RegExp(`BEFORE UPDATE OR DELETE ON zero_trust\\.${table}\\b`));
}
for (const invariant of [
  'RESULT_VERIFIER', 'KMS_VERIFIER', 'RECOVERY_OPERATOR',
  'TRUST_POLICY_ADMIN', 'EVALUATOR_WORKLOAD', 'EVALUATION_OPERATOR',
  'verification_attestation_digest', 'attestation_digest', 'quorum_threshold',
  'recovery_approvals', 'kms_status_observations', 'receipt_verification_records',
  'evidence_verification_records', 'DEFERRABLE INITIALLY DEFERRED', 'consumed challenge requires its exact replay claim',
]) assert.ok(sql.includes(invariant), `migration 12 must enforce ${invariant}`);

assert.ok(controlPlane.includes("v_role <> 'WITNESS_OPERATOR'"), 'migration 11 must restrict witness-vote submission to WITNESS_OPERATOR');
assert.ok(sql.includes("v_role <> 'RESULT_VERIFIER'"), 'migration 12 must require the independent RESULT_VERIFIER for witness-vote transitions');
assert.ok(!sql.includes('WITNESS_OPERATOR'), 'migration 12 must not let a witness operator verify their own vote');

for (const bypass of [
  'UPDATE zero_trust.witness_votes SET status',
  'UPDATE zero_trust.recovery_approvals SET status',
  'UPDATE zero_trust.witness_sets SET status',
  'UPDATE zero_trust.recovery_cases SET status',
  'UPDATE zero_trust.global_fork_fence SET status',
  'UPDATE zero_trust.kms_operations SET status',
  'UPDATE zero_trust.evidence_register SET verification_status',
  'UPDATE zero_trust.verification_jobs SET status',
  'UPDATE zero_trust.conflicts SET status',
  'UPDATE zero_trust.challenges SET status',
]) assert.ok(integration.includes(bypass), `integration tests must attempt direct bypass: ${bypass}`);

assert.match(sql, /CREATE CONSTRAINT TRIGGER zero_trust_consumed_challenge_claim_commit\s+AFTER UPDATE ON zero_trust\.challenges\s+DEFERRABLE INITIALLY DEFERRED/);
assert.match(integration, /SET CONSTRAINTS zero_trust\.zero_trust_consumed_challenge_claim_commit IMMEDIATE/);
assert.doesNotMatch(integration, /SET CONSTRAINTS zero_trust_consumed_challenge_claim_commit IMMEDIATE/);
assert.match(sql, /ZERO verification record requires the mapped independent result verifier/);
assert.match(sql, /ZERO KMS observation requires the mapped independent verifier/);
assert.match(sql, /global fork fence update must have its matching append-only event/);
console.log('ZERO Trust transition authorization migration static tests passed.');
