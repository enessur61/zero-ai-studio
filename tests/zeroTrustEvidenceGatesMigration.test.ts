import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(new URL('../db/migrations/0008_zero_trust_evidence_gates.sql', import.meta.url), 'utf8');
for (const fn of [
  'start_verification_job', 'register_evidence', 'record_evidence_verification',
  'record_gate_result', 'open_conflict', 'resolve_conflict', 'finalize_evaluation',
]) assert.match(sql, new RegExp('FUNCTION zero_trust\\.' + fn + '\\b'));
assert.match(sql, /count\(\*\)::INTEGER/);
assert.match(sql, /v_gate_count <> 8/);
assert.match(sql, /v_unverified_pass_count <> 0/);
assert.match(sql, /v_conflict_json/);
assert.match(sql, /jsonb_agg\(jsonb_build_object/);
assert.match(sql, /public\.digest\(p_canonical_result, 'sha256'\)/);
assert.match(sql, /IS DISTINCT FROM v_conflict_json/);
assert.match(sql, /REVOKE ALL ON FUNCTION .* FROM PUBLIC/);
assert.match(sql, /BEFORE UPDATE OR DELETE ON zero_trust\.gate_results/);
assert.match(sql, /SECURITY INVOKER/);
assert.doesNotMatch(sql, /SECURITY DEFINER/);
console.log('ZERO Trust evidence/gate/finalization migration static tests passed.');
