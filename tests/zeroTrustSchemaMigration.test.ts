import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(new URL('../db/migrations/0005_zero_trust_foundation.sql', import.meta.url), 'utf8');
const requiredTables = [
  'service_principals', 'trust_roots', 'trusted_keys', 'policies',
  'challenges', 'nonce_escrows', 'idempotency_records', 'verification_jobs',
  'replay_claims', 'evidence_register', 'gate_results', 'conflicts', 'evaluation_results',
];
for (const table of requiredTables) {
  assert.match(sql, new RegExp('CREATE TABLE IF NOT EXISTS zero_trust\\.' + table + '\\b'));
}
assert.match(sql, /MATCH FULL ON DELETE RESTRICT/);
assert.match(sql, /UNIQUE \(job_id, challenge_id, workload_identity\)/);
assert.match(sql, /FOREIGN KEY \(job_id, challenge_id, workload_identity\)/);
assert.match(sql, /UNIQUE \(verification_id, job_id, policy_id, policy_epoch, policy_digest\)/);
assert.match(sql, /octet_length\(nonce_hash\) = 32/);
assert.match(sql, /octet_length\(policy_digest\) = 32/);
assert.match(sql, /gate_id IN \('G1','G2','G3','G4','G5','G6','G7','G8'\)/);
assert.match(sql, /status = 'OPEN'/);
assert.match(sql, /response_ciphertext BYTEA NOT NULL/);
assert.match(sql, /FOREIGN KEY \(evidence_id, verification_id, job_id, policy_id, policy_epoch, policy_digest, evidence_content_digest\)/);
assert.match(sql, /CHECK \(\(status = 'PASS' AND evidence_id IS NOT NULL AND result_digest IS NOT NULL\)/);
assert.doesNotMatch(sql, /SECURITY DEFINER/i, 'this DDL migration does not introduce unaudited privileged functions');
console.log('ZERO Trust foundation migration static tests passed.');
