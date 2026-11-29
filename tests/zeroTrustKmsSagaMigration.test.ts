import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(new URL('../db/migrations/0010_zero_trust_kms_saga.sql', import.meta.url), 'utf8');
for (const fn of [
  'issue_signer_grant', 'claim_signer_grant', 'prepare_kms_operation',
  'mark_kms_submitted', 'mark_kms_unknown', 'record_kms_status_observation',
  'reconcile_kms_operation', 'commit_receipt', 'record_receipt_verification',
]) assert.match(sql, new RegExp('FUNCTION zero_trust\\.' + fn + '\\b'));
assert.match(sql, /WHERE k\\.grant_id = p_grant_id AND k\\.idempotency_key = p_idempotency_key/);
assert.match(sql, /status = 'UNKNOWN'/);
assert.match(sql, /RECOVERY_REQUIRED/);
assert.match(sql, /15 minutes/);
assert.match(sql, /request_digest <> public\.digest\(p_dsse_pae, 'sha256'\)/);
assert.match(sql, /result_digest_from_kms <> public\.digest\(p_signature, 'sha256'\)/);
assert.match(sql, /PENDING_VERIFICATION/);
assert.match(sql, /REVOKE ALL ON FUNCTION .* FROM PUBLIC/);
assert.match(sql, /SECURITY INVOKER/);
assert.doesNotMatch(sql, /SECURITY DEFINER/);
console.log('ZERO Trust KMS saga and receipt migration static tests passed.');
