import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(new URL('../db/migrations/0006_zero_trust_signing_kms.sql', import.meta.url), 'utf8');
for (const table of ['signing_requests', 'signer_grants', 'kms_operations', 'receipts']) {
  assert.match(sql, new RegExp('CREATE TABLE zero_trust\\.' + table + '\\b'));
}
assert.match(sql, /FOREIGN KEY \(grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version\)/);
assert.match(sql, /FOREIGN KEY \(operation_id, grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version\)/);
assert.match(sql, /FOREIGN KEY \(claim_id, challenge_id\)/);
assert.match(sql, /UNIQUE \(grant_id, idempotency_key\)/);
assert.match(sql, /status IN \('PREPARED', 'SUBMITTED', 'SUCCEEDED', 'FAILED', 'UNKNOWN', 'RECOVERY_REQUIRED'\)/);
assert.match(sql, /dsse_pae_digest BYTEA NOT NULL CHECK \(octet_length\(dsse_pae_digest\) = 32\)/);
assert.match(sql, /dsse_payload_type TEXT NOT NULL CHECK \(dsse_payload_type = 'application\/vnd\.zero\.tlc-evaluation-result\.v1\+json'\)/);
assert.match(sql, /status = 'UNKNOWN'.*unknown_at IS NOT NULL/s);
assert.doesNotMatch(sql, /SECURITY DEFINER/i);
console.log('ZERO Trust signing/KMS migration static tests passed.');
