import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(new URL('../db/migrations/0007_zero_trust_challenge_replay.sql', import.meta.url), 'utf8');
for (const fn of [
  'current_workload_identity', 'current_service_role', 'issue_challenge',
  'record_nonce_escrow_verification', 'consume_challenge', 'create_verification_job',
]) assert.match(sql, new RegExp('FUNCTION zero_trust\\.' + fn + '\\b'));
assert.match(sql, /ON CONFLICT ON CONSTRAINT challenges_workload_identity_idempotency_key_key DO NOTHING/);
assert.match(sql, /status <> 'VERIFIED'/);
assert.match(sql, /nonce escrow has not passed external KMS verification/);
assert.match(sql, /challenge_id UUID PRIMARY KEY REFERENCES zero_trust\.nonce_escrows/);
assert.match(sql, /FOR UPDATE/);
assert.match(sql, /REVOKE ALL ON FUNCTION .* FROM PUBLIC/);
assert.match(sql, /GRANT EXECUTE ON FUNCTION .* TO CURRENT_USER/);
assert.match(sql, /SECURITY INVOKER/);
assert.doesNotMatch(sql, /SECURITY DEFINER/);
console.log('ZERO Trust challenge/replay function static tests passed.');
