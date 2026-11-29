import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(new URL('../db/migrations/0011_zero_trust_control_plane_closeout.sql', import.meta.url), 'utf8');
for (const table of [
  'witness_sets', 'witness_members', 'witness_votes', 'global_fork_fence',
  'fork_fence_events', 'recovery_cases', 'recovery_approvals',
  'audit_events', 'audit_head', 'outbox_events', 'outbox_receipts',
  'outbox_receipt_verifications',
]) assert.match(sql, new RegExp('CREATE TABLE zero_trust\\.' + table + '\\b'));

for (const fn of [
  'create_witness_set', 'add_witness_member', 'record_witness_vote',
  'verify_witness_vote', 'activate_witness_set', 'advance_global_fork_fence',
  'clear_global_fork_fence', 'create_recovery_case', 'submit_recovery_approval',
  'verify_recovery_approval', 'reconcile_recovery_case', 'initialize_audit_genesis',
  'append_audit_event', 'enqueue_outbox_event', 'lease_outbox_event',
  'acknowledge_outbox_receipt', 'verify_outbox_receipt',
]) assert.match(sql, new RegExp('FUNCTION zero_trust\\.' + fn + '\\b'));

assert.match(sql, /quorum_threshold/);
assert.match(sql, /v_approvals < v_set\.quorum_threshold/);
assert.match(sql, /v_members_digest <> v_set\.witness_set_digest/);
assert.match(sql, /EXPECTED_HEAD_MISMATCH/);
assert.match(sql, /status = 'FENCED'/);
assert.match(sql, /four-eyes approval/);
assert.match(sql, /requested_by = v_identity/);
assert.match(sql, /ZERO_AUDIT_V1/);
assert.match(sql, /audit genesis is not initialized/);
assert.match(sql, /PENDING_RECEIPT_VERIFICATION/);
assert.match(sql, /acknowledge_outbox_receipt/);
assert.match(sql, /verify_outbox_receipt/);
assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
assert.match(sql, /FORCE ROW LEVEL SECURITY/);
assert.match(sql, /service_principals FROM CURRENT_USER/);
assert.match(sql, /kms_status_observations/);
assert.doesNotMatch(sql, /CREATE TABLE zero_trust\.receipt_verification_records/);
assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION zero_trust\.reconcile_kms_operation/);
assert.doesNotMatch(sql, /SECURITY DEFINER/);
console.log('ZERO Trust control-plane closeout migration static tests passed.');
