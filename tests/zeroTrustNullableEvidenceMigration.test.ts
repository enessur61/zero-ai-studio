import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(new URL('../db/migrations/0009_zero_trust_nullable_evidence_fk.sql', import.meta.url), 'utf8');
for (const table of ['gate_results', 'conflicts']) {
  assert.match(sql, new RegExp('ALTER TABLE zero_trust\\.' + table + '\\b'));
  assert.match(sql, new RegExp(table + '_optional_evidence_fk'));
  assert.match(sql, new RegExp(table + '_evidence_binding_all_or_none_ck'));
}
assert.match(sql, /MATCH FULL ON DELETE RESTRICT/);
assert.match(sql, /evidence_verification_id UUID/);
assert.match(sql, /evidence_job_id UUID/);
assert.match(sql, /evidence_policy_epoch BIGINT/);
assert.match(sql, /BEFORE INSERT OR UPDATE ON zero_trust.gate_results/);
assert.match(sql, /BEFORE INSERT OR UPDATE ON zero_trust.conflicts/);
assert.match(sql, /REVOKE ALL ON FUNCTION zero_trust.bind_optional_evidence\(\) FROM PUBLIC/);
console.log('ZERO Trust nullable evidence FK migration static tests passed.');
