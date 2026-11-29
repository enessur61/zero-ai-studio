-- ZERO Trust transition authorization hardening, migration 12.
-- These guards repeat the authorization and evidence predicates at the table boundary.
-- SQL validates the mapped database principal and stored attestation binding; it does not
-- perform external cryptographic verification. The RESULT_VERIFIER/KMS_VERIFIER services
-- remain responsible for verifying signatures before submitting attestation digests.

CREATE OR REPLACE FUNCTION zero_trust.guard_authorized_state_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_role TEXT := zero_trust.current_service_role();
  v_identity TEXT := zero_trust.current_workload_identity();
  v_member_count INTEGER;
  v_approvals INTEGER;
  v_rejections INTEGER;
  v_members_digest BYTEA;
  v_case zero_trust.recovery_cases%ROWTYPE;
  v_grant zero_trust.signer_grants%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ZERO trust state rows cannot be deleted directly' USING ERRCODE = '42501';
  END IF;
  IF v_role IS NULL OR v_identity IS NULL THEN
    RAISE EXCEPTION 'ZERO transition requires an enabled mapped service principal' USING ERRCODE = '42501';
  END IF;

  CASE TG_TABLE_NAME
  WHEN 'witness_votes' THEN
    IF OLD.status <> 'PENDING'
       OR (to_jsonb(NEW) - 'status' - 'verified_at' - 'verifier_identity' - 'verification_attestation_digest')
          <> (to_jsonb(OLD) - 'status' - 'verified_at' - 'verifier_identity' - 'verification_attestation_digest')
       OR NEW.status NOT IN ('VERIFIED', 'REJECTED')
       OR v_role <> 'RESULT_VERIFIER'
       OR NEW.verifier_identity IS DISTINCT FROM v_identity
       OR NEW.verifier_identity = NEW.witness_identity
       OR NEW.verified_at IS NULL
       OR NEW.verification_attestation_digest IS NULL
       OR octet_length(NEW.verification_attestation_digest) <> 32 THEN
      RAISE EXCEPTION 'ZERO witness vote verification requires its independent mapped verifier and immutable attestation' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;

  WHEN 'recovery_approvals' THEN
    IF OLD.status <> 'PENDING_VERIFICATION'
       OR (to_jsonb(NEW) - 'status' - 'verified_at' - 'verifier_identity' - 'attestation_digest')
          <> (to_jsonb(OLD) - 'status' - 'verified_at' - 'verifier_identity' - 'attestation_digest')
       OR NEW.status NOT IN ('VERIFIED', 'REJECTED')
       OR v_role <> 'RESULT_VERIFIER'
       OR NEW.verifier_identity IS DISTINCT FROM v_identity
       OR NEW.verifier_identity = NEW.approver_identity
       OR NEW.verified_at IS NULL
       OR NEW.attestation_digest IS NULL OR octet_length(NEW.attestation_digest) <> 32 THEN
      RAISE EXCEPTION 'ZERO recovery approval verification requires its independent mapped verifier and immutable attestation' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;

  WHEN 'witness_sets' THEN
    IF (to_jsonb(NEW) - 'status' - 'activated_at') <> (to_jsonb(OLD) - 'status' - 'activated_at')
       OR NOT ((OLD.status = 'PENDING' AND NEW.status IN ('ACTIVE', 'RETIRED', 'REVOKED'))
            OR (OLD.status = 'ACTIVE' AND NEW.status IN ('RETIRED', 'REVOKED'))) THEN
      RAISE EXCEPTION 'ZERO witness set binding is immutable and transition is invalid' USING ERRCODE = '55000';
    END IF;
    IF v_role <> 'TRUST_POLICY_ADMIN' THEN
      RAISE EXCEPTION 'ZERO witness set lifecycle requires policy administrator' USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'ACTIVE' THEN
      SELECT count(*)::INTEGER,
        public.digest(convert_to(string_agg(
          witness_identity || ':' || key_id::text || ':' || key_version::text, E'\\n' ORDER BY witness_identity
        ), 'UTF8'), 'sha256')
      INTO v_member_count, v_members_digest
      FROM zero_trust.witness_members WHERE witness_set_id = OLD.witness_set_id;
      SELECT count(*) FILTER (WHERE status = 'VERIFIED' AND vote = 'APPROVE')::INTEGER,
             count(*) FILTER (WHERE status = 'VERIFIED' AND vote = 'REJECT')::INTEGER
      INTO v_approvals, v_rejections
      FROM zero_trust.witness_votes WHERE witness_set_id = OLD.witness_set_id;
      IF OLD.status <> 'PENDING' OR NEW.activated_at IS NULL
         OR v_member_count < OLD.quorum_threshold
         OR v_members_digest IS DISTINCT FROM OLD.witness_set_digest
         OR v_rejections <> 0 OR v_approvals < OLD.quorum_threshold
         OR EXISTS (SELECT 1 FROM zero_trust.witness_votes
                    WHERE witness_set_id = OLD.witness_set_id
                      AND status = 'VERIFIED' AND verifier_identity = witness_identity) THEN
        RAISE EXCEPTION 'ZERO witness activation requires exact member digest and independently verified approval quorum' USING ERRCODE = '55000';
      END IF;
    ELSIF NEW.activated_at IS DISTINCT FROM OLD.activated_at THEN
      RAISE EXCEPTION 'ZERO witness activation timestamp is write-once' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;

  WHEN 'recovery_cases' THEN
    IF (to_jsonb(NEW) - 'status' - 'outcome_digest' - 'reconciled_at' - 'reconciled_by')
       <> (to_jsonb(OLD) - 'status' - 'outcome_digest' - 'reconciled_at' - 'reconciled_by')
       OR OLD.status IN ('RECONCILED', 'REJECTED')
       OR NEW.status NOT IN ('APPROVED', 'RECONCILED', 'REJECTED') THEN
      RAISE EXCEPTION 'ZERO recovery case binding is immutable or terminal' USING ERRCODE = '55000';
    END IF;
    IF OLD.status = 'PENDING_APPROVAL' AND NEW.status = 'APPROVED' THEN
      IF v_role <> 'RESULT_VERIFIER'
         OR NOT EXISTS (
           SELECT 1 FROM zero_trust.recovery_approvals a
           WHERE a.recovery_id = OLD.recovery_id AND a.status = 'VERIFIED'
             AND a.decision = 'APPROVE' AND a.approver_identity <> OLD.requested_by
             AND a.verifier_identity = v_identity AND a.attestation_digest IS NOT NULL
             AND octet_length(a.attestation_digest) = 32
         ) THEN
        RAISE EXCEPTION 'ZERO recovery approval requires independently verified four-eyes evidence' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.status IN ('RECONCILED', 'REJECTED') THEN
      IF v_role <> 'RECOVERY_OPERATOR' OR NEW.reconciled_by IS DISTINCT FROM v_identity
         OR NEW.reconciled_at IS NULL OR NEW.outcome_digest IS NULL
         OR octet_length(NEW.outcome_digest) <> 32 THEN
        RAISE EXCEPTION 'ZERO recovery reconciliation requires the mapped recovery operator and bound outcome' USING ERRCODE = '42501';
      END IF;
      IF NEW.status = 'RECONCILED' AND NOT EXISTS (
        SELECT 1 FROM zero_trust.recovery_approvals a
        WHERE a.recovery_id = OLD.recovery_id AND a.status = 'VERIFIED'
          AND a.decision = 'APPROVE' AND a.approver_identity <> OLD.requested_by
          AND a.verifier_identity IS NOT NULL AND a.verifier_identity <> a.approver_identity
          AND a.attestation_digest IS NOT NULL AND octet_length(a.attestation_digest) = 32
      ) THEN
        RAISE EXCEPTION 'ZERO recovery reconciliation lacks independently verified four-eyes approval' USING ERRCODE = '55000';
      END IF;
    ELSE
      RAISE EXCEPTION 'ZERO recovery case transition is not authorized' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;

  WHEN 'global_fork_fence' THEN
    IF NEW.singleton IS DISTINCT FROM OLD.singleton THEN
      RAISE EXCEPTION 'ZERO fork fence singleton is immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.status = 'OPEN' AND NEW.status = 'FENCED' THEN
      IF v_role NOT IN ('TRUST_POLICY_ADMIN', 'SECURITY_AUDITOR')
         OR NEW.fence_epoch <> OLD.fence_epoch OR NEW.chain_digest <> OLD.chain_digest
         OR NEW.reason_code IS DISTINCT FROM 'EXPECTED_HEAD_MISMATCH' THEN
        RAISE EXCEPTION 'ZERO fork fence closure requires an authenticated head mismatch' USING ERRCODE = '42501';
      END IF;
    ELSIF OLD.status = 'OPEN' AND NEW.status = 'OPEN' THEN
      IF v_role NOT IN ('TRUST_POLICY_ADMIN', 'SECURITY_AUDITOR')
         OR NEW.fence_epoch <> OLD.fence_epoch + 1 OR NEW.chain_digest = OLD.chain_digest
         OR NEW.reason_code IS NOT NULL THEN
        RAISE EXCEPTION 'ZERO fork fence advancement requires an authorized monotonic update' USING ERRCODE = '42501';
      END IF;
    ELSIF OLD.status = 'FENCED' AND NEW.status = 'OPEN' THEN
      SELECT * INTO v_case FROM zero_trust.recovery_cases c
      WHERE c.status = 'RECONCILED' AND c.target_kind = 'GLOBAL_FORK_FENCE'
        AND c.evidence_digest = OLD.chain_digest
      ORDER BY c.reconciled_at DESC LIMIT 1;
      IF v_role <> 'RECOVERY_OPERATOR' OR NOT FOUND
         OR NEW.fence_epoch <> OLD.fence_epoch + 1 OR NEW.chain_digest = OLD.chain_digest
         OR NEW.reason_code IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM zero_trust.recovery_approvals a
           WHERE a.recovery_id = v_case.recovery_id AND a.status = 'VERIFIED'
             AND a.decision = 'APPROVE' AND a.approver_identity <> v_case.requested_by
             AND a.verifier_identity IS NOT NULL AND a.verifier_identity <> a.approver_identity
             AND a.attestation_digest IS NOT NULL AND octet_length(a.attestation_digest) = 32) THEN
        RAISE EXCEPTION 'ZERO fork fence reopening requires matching reconciled four-eyes recovery' USING ERRCODE = '42501';
      END IF;
    ELSE
      RAISE EXCEPTION 'ZERO global fork fence transition is invalid' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;

  WHEN 'signing_requests' THEN
    IF (to_jsonb(NEW) - 'status' - 'authorized_at' - 'completed_at')
       <> (to_jsonb(OLD) - 'status' - 'authorized_at' - 'completed_at')
       OR (OLD.authorized_at IS NOT NULL AND NEW.authorized_at IS DISTINCT FROM OLD.authorized_at)
       OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at) THEN
      RAISE EXCEPTION 'ZERO signing request binding/timestamps are immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.status = NEW.status
       AND OLD.authorized_at IS NOT DISTINCT FROM NEW.authorized_at
       AND OLD.completed_at IS NOT DISTINCT FROM NEW.completed_at THEN RETURN NEW; END IF;
    IF OLD.status = 'PENDING' AND NEW.status = 'AUTHORIZED' AND v_role = 'EVALUATION_OPERATOR'
       AND NEW.authorized_at IS NOT NULL AND NEW.completed_at IS NULL THEN RETURN NEW; END IF;
    IF OLD.status = 'AUTHORIZED' AND NEW.status = 'SIGNING' AND v_role = 'RECEIPT_SIGNER'
       AND EXISTS (SELECT 1 FROM zero_trust.signer_grants g
         WHERE g.request_id = OLD.request_id AND g.status = 'CLAIMED'
           AND g.signer_identity = v_identity AND g.claimed_at IS NOT NULL) THEN RETURN NEW; END IF;
    IF OLD.status = 'SIGNING' AND NEW.status = 'SIGNED' AND v_role = 'RECEIPT_SIGNER'
       AND NEW.completed_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM zero_trust.receipts r
         WHERE r.request_id = OLD.request_id AND r.status = 'PENDING_VERIFICATION') THEN RETURN NEW; END IF;
    IF OLD.status IN ('AUTHORIZED', 'SIGNING') AND NEW.status = 'RECOVERY_REQUIRED'
       AND v_role = 'RECOVERY_OPERATOR' AND NEW.completed_at IS NULL THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ZERO signing request transition requires its mapped workflow actor' USING ERRCODE = '42501';

  WHEN 'signer_grants' THEN
    IF (to_jsonb(NEW) - 'status' - 'claimed_at' - 'consumed_at' - 'signer_identity')
       <> (to_jsonb(OLD) - 'status' - 'claimed_at' - 'consumed_at' - 'signer_identity')
       OR (OLD.claimed_at IS NOT NULL AND NEW.claimed_at IS DISTINCT FROM OLD.claimed_at)
       OR (OLD.consumed_at IS NOT NULL AND NEW.consumed_at IS DISTINCT FROM OLD.consumed_at)
       OR (OLD.signer_identity IS NOT NULL AND NEW.signer_identity IS DISTINCT FROM OLD.signer_identity) THEN
      RAISE EXCEPTION 'ZERO signer grant binding is immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.status = 'ISSUED' AND NEW.status = 'CLAIMED' AND v_role = 'RECEIPT_SIGNER'
       AND NEW.signer_identity = v_identity AND NEW.claimed_at IS NOT NULL
       AND NEW.consumed_at IS NULL THEN RETURN NEW; END IF;
    IF OLD.status = 'CLAIMED' AND NEW.status = 'CONSUMED' AND v_role = 'RECEIPT_SIGNER'
       AND OLD.signer_identity = v_identity AND NEW.signer_identity = OLD.signer_identity
       AND NEW.claimed_at = OLD.claimed_at AND NEW.consumed_at IS NOT NULL THEN RETURN NEW; END IF;
    IF OLD.status IN ('ISSUED', 'CLAIMED') AND NEW.status IN ('REVOKED', 'EXPIRED')
       AND v_role IN ('TRUST_POLICY_ADMIN', 'RECOVERY_OPERATOR')
       AND NEW.consumed_at IS NULL THEN RETURN NEW; END IF;
    IF OLD.status = NEW.status
       AND OLD.claimed_at IS NOT DISTINCT FROM NEW.claimed_at
       AND OLD.consumed_at IS NOT DISTINCT FROM NEW.consumed_at
       AND OLD.signer_identity IS NOT DISTINCT FROM NEW.signer_identity THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ZERO signer grant transition requires its mapped signer or recovery authority' USING ERRCODE = '42501';

  WHEN 'kms_operations' THEN
    IF (to_jsonb(NEW) - 'status' - 'external_operation_ref' - 'result_digest_from_kms'
        - 'submitted_at' - 'unknown_at' - 'completed_at' - 'last_reconciled_at')
       <> (to_jsonb(OLD) - 'status' - 'external_operation_ref' - 'result_digest_from_kms'
        - 'submitted_at' - 'unknown_at' - 'completed_at' - 'last_reconciled_at')
       OR (OLD.external_operation_ref IS NOT NULL AND NEW.external_operation_ref IS DISTINCT FROM OLD.external_operation_ref)
       OR (OLD.result_digest_from_kms IS NOT NULL AND NEW.result_digest_from_kms IS DISTINCT FROM OLD.result_digest_from_kms)
       OR (OLD.submitted_at IS NOT NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at)
       OR (OLD.unknown_at IS NOT NULL AND NEW.unknown_at IS DISTINCT FROM OLD.unknown_at)
       OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at) THEN
      RAISE EXCEPTION 'ZERO KMS operation binding is immutable' USING ERRCODE = '55000';
    END IF;
    SELECT * INTO v_grant FROM zero_trust.signer_grants WHERE grant_id = OLD.grant_id;
    IF OLD.status = 'PREPARED' AND NEW.status = 'SUBMITTED' AND v_role = 'RECEIPT_SIGNER'
       AND v_identity = v_grant.signer_identity AND NEW.submitted_at IS NOT NULL
       AND NEW.external_operation_ref IS NOT NULL AND NEW.completed_at IS NULL THEN RETURN NEW; END IF;
    IF OLD.status IN ('PREPARED', 'SUBMITTED') AND NEW.status = 'UNKNOWN'
       AND ((v_role = 'RECEIPT_SIGNER' AND v_identity = v_grant.signer_identity)
         OR v_role = 'KMS_VERIFIER')
       AND NEW.unknown_at IS NOT NULL AND NEW.completed_at IS NULL THEN RETURN NEW; END IF;
    IF OLD.status IN ('PREPARED', 'SUBMITTED', 'UNKNOWN', 'RECOVERY_REQUIRED')
       AND NEW.status IN ('SUCCEEDED', 'FAILED') AND v_role = 'KMS_VERIFIER'
       AND NEW.completed_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM zero_trust.kms_status_observations o
         WHERE o.operation_id = OLD.operation_id AND o.request_digest = OLD.request_digest
           AND o.verifier_identity = v_identity
           AND ((NEW.status = 'SUCCEEDED' AND o.observed_status = 'SUCCEEDED'
                 AND o.result_digest = NEW.result_digest_from_kms)
             OR (NEW.status = 'FAILED' AND o.observed_status = 'FAILED'
                 AND NEW.result_digest_from_kms IS NULL))) THEN RETURN NEW; END IF;
    IF OLD.status IN ('PREPARED', 'SUBMITTED', 'UNKNOWN') AND NEW.status = 'RECOVERY_REQUIRED'
       AND v_role = 'KMS_VERIFIER' AND NEW.completed_at IS NULL THEN RETURN NEW; END IF;
    IF OLD.status = NEW.status AND v_role = 'KMS_VERIFIER'
       AND OLD.submitted_at IS NOT DISTINCT FROM NEW.submitted_at
       AND OLD.unknown_at IS NOT DISTINCT FROM NEW.unknown_at
       AND OLD.completed_at IS NOT DISTINCT FROM NEW.completed_at
       AND OLD.external_operation_ref IS NOT DISTINCT FROM NEW.external_operation_ref
       AND OLD.result_digest_from_kms IS NOT DISTINCT FROM NEW.result_digest_from_kms THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ZERO KMS transition requires signer ownership or independent KMS reconciliation' USING ERRCODE = '42501';

  WHEN 'receipts' THEN
    IF (to_jsonb(NEW) - 'status' - 'verified_at' - 'verifier_identity')
       <> (to_jsonb(OLD) - 'status' - 'verified_at' - 'verifier_identity') THEN
      RAISE EXCEPTION 'ZERO receipt envelope is immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.status = 'PENDING_VERIFICATION' AND NEW.status IN ('VERIFIED', 'REJECTED')
       AND v_role = 'RESULT_VERIFIER' AND NEW.verifier_identity = v_identity
       AND EXISTS (SELECT 1 FROM zero_trust.receipt_verification_records v
         WHERE v.receipt_id = OLD.receipt_id AND v.payload_digest = OLD.dsse_pae_digest
           AND v.verifier_identity = v_identity
           AND v.outcome = NEW.status AND octet_length(v.attestation_digest) = 32)
       AND ((NEW.status = 'VERIFIED' AND NEW.verified_at IS NOT NULL)
         OR (NEW.status = 'REJECTED' AND NEW.verified_at IS NULL)) THEN RETURN NEW; END IF;
    IF OLD.status = NEW.status
       AND OLD.verified_at IS NOT DISTINCT FROM NEW.verified_at
       AND OLD.verifier_identity IS NOT DISTINCT FROM NEW.verifier_identity THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ZERO receipt transition requires a matching independent verification record' USING ERRCODE = '42501';

  WHEN 'evidence_register' THEN
    IF (to_jsonb(NEW) - 'verification_status' - 'verifier_identity' - 'verified_at')
       <> (to_jsonb(OLD) - 'verification_status' - 'verifier_identity' - 'verified_at') THEN
      RAISE EXCEPTION 'ZERO evidence binding/content is immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.verification_status = 'PENDING' AND NEW.verification_status IN ('VERIFIED', 'REJECTED')
       AND v_role = 'RESULT_VERIFIER' AND NEW.verifier_identity = v_identity
       AND EXISTS (SELECT 1 FROM zero_trust.evidence_verification_records v
         WHERE v.evidence_id = OLD.evidence_id AND v.content_digest = OLD.content_digest
           AND v.verifier_identity = v_identity AND v.outcome = NEW.verification_status
           AND octet_length(v.attestation_digest) = 32)
       AND ((NEW.verification_status = 'VERIFIED' AND NEW.verified_at IS NOT NULL)
         OR (NEW.verification_status = 'REJECTED' AND NEW.verified_at IS NULL)) THEN RETURN NEW; END IF;
    IF OLD.verification_status = NEW.verification_status
       AND OLD.verifier_identity IS NOT DISTINCT FROM NEW.verifier_identity
       AND OLD.verified_at IS NOT DISTINCT FROM NEW.verified_at THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ZERO evidence transition requires a matching independent verification record' USING ERRCODE = '42501';

  WHEN 'verification_jobs' THEN
    IF (to_jsonb(NEW) - 'status' - 'started_at' - 'completed_at')
       <> (to_jsonb(OLD) - 'status' - 'started_at' - 'completed_at') THEN
      RAISE EXCEPTION 'ZERO verification job binding is immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.status = 'QUEUED' AND NEW.status = 'RUNNING' AND v_role = 'EVALUATOR_WORKLOAD'
       AND v_identity = OLD.workload_identity AND NEW.started_at IS NOT NULL AND NEW.completed_at IS NULL THEN RETURN NEW; END IF;
    IF OLD.status = 'RUNNING' AND NEW.status = 'EVALUATED' AND v_role = 'EVALUATION_OPERATOR'
       AND NEW.started_at = OLD.started_at AND NEW.completed_at IS NOT NULL THEN RETURN NEW; END IF;
    IF OLD.status = 'RUNNING' AND NEW.status = 'FAILED' AND v_role IN ('EVALUATOR_WORKLOAD', 'EVALUATION_OPERATOR')
       AND NEW.started_at = OLD.started_at AND NEW.completed_at IS NOT NULL
       AND (v_role <> 'EVALUATOR_WORKLOAD' OR v_identity = OLD.workload_identity) THEN RETURN NEW; END IF;
    IF OLD.status = 'RUNNING' AND NEW.status = 'RECOVERY_REQUIRED' AND v_role = 'RECOVERY_OPERATOR'
       AND NEW.started_at = OLD.started_at AND NEW.completed_at IS NULL THEN RETURN NEW; END IF;
    IF OLD.status = NEW.status AND OLD.started_at IS NOT DISTINCT FROM NEW.started_at
       AND OLD.completed_at IS NOT DISTINCT FROM NEW.completed_at THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ZERO verification job transition requires its mapped workload, evaluator or recovery actor' USING ERRCODE = '42501';

  WHEN 'conflicts' THEN
    IF (to_jsonb(NEW) - 'status' - 'resolved_at' - 'resolver_identity')
       <> (to_jsonb(OLD) - 'status' - 'resolved_at' - 'resolver_identity') THEN
      RAISE EXCEPTION 'ZERO conflict binding/details are immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.status = 'OPEN' AND NEW.status IN ('RESOLVED', 'REJECTED')
       AND v_role = 'EVALUATION_OPERATOR' AND NEW.resolver_identity = v_identity
       AND NEW.resolved_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM zero_trust.verification_jobs j
         WHERE j.job_id = OLD.job_id AND j.status = 'RUNNING') THEN RETURN NEW; END IF;
    IF OLD.status = NEW.status AND OLD.resolved_at IS NOT DISTINCT FROM NEW.resolved_at
       AND OLD.resolver_identity IS NOT DISTINCT FROM NEW.resolver_identity THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ZERO conflict resolution requires the mapped evaluation operator before finalization' USING ERRCODE = '42501';

  WHEN 'challenges' THEN
    IF (to_jsonb(NEW) - 'status' - 'consumed_at') <> (to_jsonb(OLD) - 'status' - 'consumed_at') THEN
      RAISE EXCEPTION 'ZERO challenge binding fields are immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.status = 'ISSUED' AND NEW.status = 'CONSUMED'
       AND v_role IN ('EVALUATOR_WORKLOAD', 'EVALUATION_OPERATOR')
       AND v_identity = OLD.workload_identity AND NEW.consumed_at IS NOT NULL THEN RETURN NEW; END IF;
    IF OLD.status = 'ISSUED' AND NEW.status = 'EXPIRED'
       AND v_role = 'EVALUATION_OPERATOR' AND OLD.expires_at <= clock_timestamp()
       AND NEW.consumed_at IS NULL THEN RETURN NEW; END IF;
    IF OLD.status = NEW.status AND OLD.consumed_at IS NOT DISTINCT FROM NEW.consumed_at THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ZERO challenge transition requires its mapped workload or expiry operator' USING ERRCODE = '42501';

  ELSE
    RAISE EXCEPTION 'ZERO transition guard is not configured for table %', TG_TABLE_NAME USING ERRCODE = '0A000';
  END CASE;
END
$function$;

DROP TRIGGER IF EXISTS zero_trust_witness_vote_transition ON zero_trust.witness_votes;
CREATE TRIGGER zero_trust_witness_vote_transition
BEFORE UPDATE OR DELETE ON zero_trust.witness_votes
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_recovery_approval_transition ON zero_trust.recovery_approvals;
CREATE TRIGGER zero_trust_recovery_approval_transition
BEFORE UPDATE OR DELETE ON zero_trust.recovery_approvals
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_witness_set_transition ON zero_trust.witness_sets;
CREATE TRIGGER zero_trust_witness_set_transition
BEFORE UPDATE OR DELETE ON zero_trust.witness_sets
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_recovery_case_transition ON zero_trust.recovery_cases;
CREATE TRIGGER zero_trust_recovery_case_transition
BEFORE UPDATE OR DELETE ON zero_trust.recovery_cases
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_global_fork_fence_transition ON zero_trust.global_fork_fence;
CREATE TRIGGER zero_trust_global_fork_fence_transition
BEFORE UPDATE OR DELETE ON zero_trust.global_fork_fence
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_signing_requests_transition ON zero_trust.signing_requests;
CREATE TRIGGER zero_trust_signing_requests_transition
BEFORE UPDATE OR DELETE ON zero_trust.signing_requests
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_signer_grants_transition ON zero_trust.signer_grants;
CREATE TRIGGER zero_trust_signer_grants_transition
BEFORE UPDATE OR DELETE ON zero_trust.signer_grants
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_kms_operations_transition ON zero_trust.kms_operations;
CREATE TRIGGER zero_trust_kms_operations_transition
BEFORE UPDATE OR DELETE ON zero_trust.kms_operations
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_receipts_transition ON zero_trust.receipts;
CREATE TRIGGER zero_trust_receipts_transition
BEFORE UPDATE OR DELETE ON zero_trust.receipts
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_evidence_transition ON zero_trust.evidence_register;
CREATE TRIGGER zero_trust_evidence_transition
BEFORE UPDATE OR DELETE ON zero_trust.evidence_register
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_verification_jobs_transition ON zero_trust.verification_jobs;
CREATE TRIGGER zero_trust_verification_jobs_transition
BEFORE UPDATE OR DELETE ON zero_trust.verification_jobs
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_conflicts_transition ON zero_trust.conflicts;
CREATE TRIGGER zero_trust_conflicts_transition
BEFORE UPDATE OR DELETE ON zero_trust.conflicts
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

DROP TRIGGER IF EXISTS zero_trust_challenges_transition ON zero_trust.challenges;
CREATE TRIGGER zero_trust_challenges_transition
BEFORE UPDATE OR DELETE ON zero_trust.challenges
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_authorized_state_transition();

CREATE OR REPLACE FUNCTION zero_trust.guard_verification_record_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT := zero_trust.current_workload_identity();
  v_role TEXT := zero_trust.current_service_role();
BEGIN
  IF v_role <> 'RESULT_VERIFIER' OR v_identity IS NULL
     OR NEW.verifier_identity IS DISTINCT FROM v_identity
     OR NEW.attestation_digest IS NULL OR octet_length(NEW.attestation_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO verification record requires the mapped independent result verifier' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'evidence_verification_records' AND NOT EXISTS (
    SELECT 1 FROM zero_trust.evidence_register e
    WHERE e.evidence_id = NEW.evidence_id AND e.content_digest = NEW.content_digest
      AND e.verification_status = 'PENDING'
  ) THEN
    RAISE EXCEPTION 'ZERO evidence verification record does not bind a pending evidence digest' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'receipt_verification_records' AND NOT EXISTS (
    SELECT 1 FROM zero_trust.receipts r
    WHERE r.receipt_id = NEW.receipt_id AND r.dsse_pae_digest = NEW.payload_digest
      AND r.status = 'PENDING_VERIFICATION'
  ) THEN
    RAISE EXCEPTION 'ZERO receipt verification record does not bind a pending receipt payload' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$function$;

DROP TRIGGER IF EXISTS zero_trust_evidence_verification_record_ingest ON zero_trust.evidence_verification_records;
CREATE TRIGGER zero_trust_evidence_verification_record_ingest
BEFORE INSERT ON zero_trust.evidence_verification_records
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_verification_record_insert();

DROP TRIGGER IF EXISTS zero_trust_receipt_verification_record_ingest ON zero_trust.receipt_verification_records;
CREATE TRIGGER zero_trust_receipt_verification_record_ingest
BEFORE INSERT ON zero_trust.receipt_verification_records
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_verification_record_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_kms_observation_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF zero_trust.current_service_role() IS DISTINCT FROM 'KMS_VERIFIER'
     OR zero_trust.current_workload_identity() IS DISTINCT FROM NEW.verifier_identity
     OR NEW.attestation_digest IS NULL OR octet_length(NEW.attestation_digest) <> 32
     OR NOT EXISTS (SELECT 1 FROM zero_trust.kms_operations k
       WHERE k.operation_id = NEW.operation_id AND k.request_digest = NEW.request_digest
         AND (k.external_operation_ref IS NULL OR k.external_operation_ref IS NOT DISTINCT FROM NEW.external_operation_ref)) THEN
    RAISE EXCEPTION 'ZERO KMS observation requires the mapped independent verifier and exact operation binding' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
DROP TRIGGER IF EXISTS zero_trust_kms_observation_ingest ON zero_trust.kms_status_observations;
CREATE TRIGGER zero_trust_kms_observation_ingest
BEFORE INSERT ON zero_trust.kms_status_observations
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_kms_observation_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_fork_fence_event_commit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_outcome TEXT;
BEGIN
  v_outcome := CASE
    WHEN OLD.status = 'OPEN' AND NEW.status = 'FENCED' THEN 'FORK_DETECTED'
    WHEN OLD.status = 'OPEN' AND NEW.status = 'OPEN' THEN 'ADVANCED'
    WHEN OLD.status = 'FENCED' AND NEW.status = 'OPEN' THEN 'RECOVERY_CLEARED'
    ELSE NULL
  END;
  IF v_outcome IS NULL OR NOT EXISTS (
    SELECT 1 FROM zero_trust.fork_fence_events e
    WHERE e.outcome = v_outcome AND e.resulting_epoch = NEW.fence_epoch
      AND e.observed_digest = NEW.chain_digest
      AND ((v_outcome = 'FORK_DETECTED' AND (e.observed_epoch <> e.resulting_epoch OR e.expected_digest <> e.observed_digest))
        OR (v_outcome IN ('ADVANCED', 'RECOVERY_CLEARED') AND e.expected_digest = OLD.chain_digest))
      AND e.actor_identity = zero_trust.current_workload_identity()
  ) THEN
    RAISE EXCEPTION 'ZERO global fork fence update must have its matching append-only event in the same transaction' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$function$;
DROP TRIGGER IF EXISTS zero_trust_fork_fence_event_commit ON zero_trust.global_fork_fence;
CREATE CONSTRAINT TRIGGER zero_trust_fork_fence_event_commit
AFTER UPDATE ON zero_trust.global_fork_fence
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_fork_fence_event_commit();

REVOKE ALL ON FUNCTION zero_trust.guard_authorized_state_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_verification_record_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_kms_observation_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_fork_fence_event_commit() FROM PUBLIC;

CREATE OR REPLACE FUNCTION zero_trust.guard_consumed_challenge_claim_commit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF NEW.status = 'CONSUMED' AND NOT EXISTS (
    SELECT 1 FROM zero_trust.replay_claims r
    WHERE r.challenge_id = NEW.challenge_id
      AND r.workload_identity = NEW.workload_identity
      AND r.request_digest = NEW.request_digest
      AND r.status IN ('CLAIMED', 'CONSUMED', 'REJECTED')
  ) THEN
    RAISE EXCEPTION 'ZERO consumed challenge requires its exact replay claim in the same transaction' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$function$;
DROP TRIGGER IF EXISTS zero_trust_consumed_challenge_claim_commit ON zero_trust.challenges;
CREATE CONSTRAINT TRIGGER zero_trust_consumed_challenge_claim_commit
AFTER UPDATE ON zero_trust.challenges
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_consumed_challenge_claim_commit();

REVOKE ALL ON FUNCTION zero_trust.guard_consumed_challenge_claim_commit() FROM PUBLIC;
