-- ZERO Trust signer authorization, KMS saga reconciliation and receipt verification, migration 10.
-- KMS and DSSE cryptography are verified by separate authenticated services; SQL stores their attestations.

ALTER TABLE zero_trust.signer_grants
  ADD COLUMN signer_identity TEXT;

ALTER TABLE zero_trust.signer_grants
  ADD CONSTRAINT signer_grants_signer_identity_state_ck
  CHECK (
    (status = 'ISSUED' AND signer_identity IS NULL)
    OR
    (status IN ('CLAIMED', 'CONSUMED') AND signer_identity IS NOT NULL)
    OR
    (status IN ('REVOKED', 'EXPIRED'))
  );

CREATE UNIQUE INDEX zero_trust_one_live_signer_grant_per_request
  ON zero_trust.signer_grants(request_id)
  WHERE status IN ('ISSUED', 'CLAIMED');

ALTER TABLE zero_trust.signing_requests
  ADD CONSTRAINT signing_requests_terminal_time_ck
  CHECK (
    (status IN ('SIGNED', 'REJECTED') AND completed_at IS NOT NULL)
    OR
    (status NOT IN ('SIGNED', 'REJECTED') AND completed_at IS NULL)
  );

CREATE TABLE zero_trust.kms_status_observations (
  observation_id UUID PRIMARY KEY,
  operation_id UUID NOT NULL REFERENCES zero_trust.kms_operations(operation_id) ON DELETE RESTRICT,
  request_digest BYTEA NOT NULL CHECK (octet_length(request_digest) = 32),
  observed_status TEXT NOT NULL CHECK (observed_status IN ('SUCCEEDED', 'FAILED', 'NOT_FOUND', 'UNKNOWN')),
  result_digest BYTEA CHECK (result_digest IS NULL OR octet_length(result_digest) = 32),
  external_operation_ref TEXT,
  verifier_identity TEXT NOT NULL CHECK (length(verifier_identity) BETWEEN 1 AND 512),
  attestation_digest BYTEA NOT NULL CHECK (octet_length(attestation_digest) = 32),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (observation_id, operation_id),
  CHECK ((observed_status = 'SUCCEEDED' AND result_digest IS NOT NULL)
      OR (observed_status <> 'SUCCEEDED' AND result_digest IS NULL))
);
CREATE INDEX zero_trust_kms_observations_latest_idx
  ON zero_trust.kms_status_observations(operation_id, observed_at DESC, observation_id DESC);

CREATE TABLE zero_trust.receipt_verification_records (
  receipt_id UUID PRIMARY KEY REFERENCES zero_trust.receipts(receipt_id) ON DELETE RESTRICT,
  payload_digest BYTEA NOT NULL CHECK (octet_length(payload_digest) = 32),
  verifier_identity TEXT NOT NULL CHECK (length(verifier_identity) BETWEEN 1 AND 512),
  attestation_digest BYTEA NOT NULL CHECK (octet_length(attestation_digest) = 32),
  outcome TEXT NOT NULL CHECK (outcome IN ('VERIFIED', 'REJECTED')),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION zero_trust.issue_signer_grant(
  p_grant_id UUID,
  p_request_id UUID,
  p_root_id UUID,
  p_root_version BIGINT,
  p_key_id UUID,
  p_key_version INTEGER,
  p_challenge_id UUID,
  p_authorization_digest BYTEA,
  p_expires_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_request_snapshot zero_trust.signing_requests%ROWTYPE;
  v_request zero_trust.signing_requests%ROWTYPE;
  v_result zero_trust.evaluation_results%ROWTYPE;
  v_job zero_trust.verification_jobs%ROWTYPE;
  v_challenge zero_trust.challenges%ROWTYPE;
  v_root zero_trust.trust_roots%ROWTYPE;
  v_policy zero_trust.policies%ROWTYPE;
  v_key zero_trust.trusted_keys%ROWTYPE;
  v_existing zero_trust.signer_grants%ROWTYPE;
  v_claim_id UUID;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'EVALUATION_OPERATOR' THEN
    RAISE EXCEPTION 'ZERO signer grant issuer role required' USING ERRCODE = '42501';
  END IF;
  IF p_grant_id IS NULL OR p_request_id IS NULL OR p_root_id IS NULL OR p_key_id IS NULL
     OR p_authorization_digest IS NULL OR octet_length(p_authorization_digest) <> 32
     OR p_expires_at IS NULL OR p_expires_at <= v_now
     OR p_expires_at > v_now + interval '5 minutes' THEN
    RAISE EXCEPTION 'ZERO signer grant request is malformed or expired' USING ERRCODE = '22023';
  END IF;

  -- Read immutable request bindings without a lock, then acquire locks in the global order.
  SELECT r.* INTO v_request_snapshot
  FROM zero_trust.signing_requests AS r
  WHERE r.request_id = p_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO signing request not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT r.* INTO v_root
  FROM zero_trust.trust_roots AS r
  WHERE r.root_id = p_root_id AND r.root_version = p_root_version
  FOR SHARE;
  IF NOT FOUND OR v_root.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'ZERO signer grant trust root is not active' USING ERRCODE = '55000';
  END IF;

  SELECT p.* INTO v_policy
  FROM zero_trust.policies AS p
  WHERE p.policy_id = v_request_snapshot.policy_id
    AND p.policy_epoch = v_request_snapshot.policy_epoch
    AND p.policy_digest = v_request_snapshot.policy_digest
  FOR SHARE;
  IF NOT FOUND OR v_policy.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'ZERO signer grant policy is not active' USING ERRCODE = '55000';
  END IF;

  SELECT k.* INTO v_key
  FROM zero_trust.trusted_keys AS k
  WHERE k.key_id = p_key_id AND k.key_version = p_key_version
    AND k.root_id = p_root_id AND k.root_version = p_root_version
  FOR SHARE;
  IF NOT FOUND OR v_key.status <> 'ACTIVE'
     OR v_key.valid_from > v_now OR v_key.valid_until < p_expires_at THEN
    RAISE EXCEPTION 'ZERO signer key is inactive or outside its validity interval'
      USING ERRCODE = '55000';
  END IF;

  SELECT c.* INTO v_challenge
  FROM zero_trust.challenges AS c
  WHERE c.challenge_id = p_challenge_id
  FOR SHARE;
  IF NOT FOUND OR v_challenge.status <> 'CONSUMED'
     OR v_challenge.policy_id <> v_request_snapshot.policy_id
     OR v_challenge.policy_epoch <> v_request_snapshot.policy_epoch
     OR v_challenge.policy_digest <> v_request_snapshot.policy_digest THEN
    RAISE EXCEPTION 'ZERO signer grant challenge is not consumed or does not match the policy'
      USING ERRCODE = '23514';
  END IF;

  SELECT r.claim_id INTO v_claim_id
  FROM zero_trust.replay_claims AS r
  WHERE r.challenge_id = p_challenge_id
    AND r.job_id = v_request_snapshot.job_id
    AND r.workload_identity = v_challenge.workload_identity
    AND r.status = 'CLAIMED'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO signer grant requires the exact consumed challenge/replay claim'
      USING ERRCODE = '23503';
  END IF;

  SELECT j.* INTO v_job
  FROM zero_trust.verification_jobs AS j
  WHERE j.job_id = v_request_snapshot.job_id
  FOR SHARE;
  IF NOT FOUND OR v_job.status <> 'EVALUATED'
     OR v_job.workload_identity <> v_challenge.workload_identity THEN
    RAISE EXCEPTION 'ZERO signer grant job binding or terminal state is invalid'
      USING ERRCODE = '23514';
  END IF;

  SELECT e.* INTO v_result
  FROM zero_trust.evaluation_results AS e
  WHERE e.job_id = v_request_snapshot.job_id
  FOR SHARE;
  IF NOT FOUND OR v_result.decision <> 'ACCEPTED'
     OR v_result.result_digest <> v_request_snapshot.result_digest THEN
    RAISE EXCEPTION 'ZERO signer grant requires the exact ACCEPTED evaluation result'
      USING ERRCODE = '55000';
  END IF;

  SELECT r.* INTO v_request
  FROM zero_trust.signing_requests AS r
  WHERE r.request_id = p_request_id
  FOR UPDATE;
  IF NOT FOUND
     OR v_request.job_id <> v_request_snapshot.job_id
     OR v_request.result_digest <> v_request_snapshot.result_digest
     OR v_request.policy_id <> v_request_snapshot.policy_id
     OR v_request.policy_epoch <> v_request_snapshot.policy_epoch
     OR v_request.policy_digest <> v_request_snapshot.policy_digest
     OR v_request.status NOT IN ('PENDING', 'AUTHORIZED', 'SIGNING') THEN
    RAISE EXCEPTION 'ZERO signing request changed or is not authorizable'
      USING ERRCODE = '55000';
  END IF;

  SELECT g.* INTO v_existing
  FROM zero_trust.signer_grants AS g
  WHERE g.request_id = p_request_id AND g.status IN ('ISSUED', 'CLAIMED')
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.grant_id = p_grant_id
       AND v_existing.root_id = p_root_id AND v_existing.root_version = p_root_version
       AND v_existing.key_id = p_key_id AND v_existing.key_version = p_key_version
       AND v_existing.challenge_id = p_challenge_id
       AND v_existing.authorization_digest = p_authorization_digest
       AND v_existing.expires_at = p_expires_at THEN
      RETURN p_grant_id;
    END IF;
    RAISE EXCEPTION 'ZERO signing request already has a different live signer grant'
      USING ERRCODE = '23505';
  END IF;
  IF v_request.status = 'SIGNING' THEN
    RAISE EXCEPTION 'ZERO SIGNING request has no matching live signer grant'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO zero_trust.signer_grants (
    grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version,
    policy_digest, input_digest, challenge_id, challenge_workload_identity,
    authorization_digest, status, issued_at, expires_at
  ) VALUES (
    p_grant_id, v_request.request_id, v_request.job_id, v_request.result_digest,
    p_root_id, p_root_version, p_key_id, p_key_version,
    v_request.policy_digest, v_job.input_digest, p_challenge_id, v_job.workload_identity,
    p_authorization_digest, 'ISSUED', v_now, p_expires_at
  );

  IF v_request.status = 'PENDING' THEN
    UPDATE zero_trust.signing_requests
    SET status = 'AUTHORIZED', authorized_at = v_now
    WHERE request_id = p_request_id;
  END IF;
  RETURN p_grant_id;
END
$function$;
CREATE OR REPLACE FUNCTION zero_trust.claim_signer_grant(p_grant_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_grant_snapshot zero_trust.signer_grants%ROWTYPE;
  v_grant zero_trust.signer_grants%ROWTYPE;
  v_key_status TEXT;
  v_root_status TEXT;
  v_request zero_trust.signing_requests%ROWTYPE;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'RECEIPT_SIGNER' THEN
    RAISE EXCEPTION 'ZERO receipt signer workload role required' USING ERRCODE = '42501';
  END IF;
  SELECT g.* INTO v_grant_snapshot
  FROM zero_trust.signer_grants AS g
  WHERE g.grant_id = p_grant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO signer grant not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT r.status INTO v_root_status
  FROM zero_trust.trust_roots AS r
  WHERE r.root_id = v_grant_snapshot.root_id AND r.root_version = v_grant_snapshot.root_version
  FOR SHARE;
  SELECT k.status INTO v_key_status
  FROM zero_trust.trusted_keys AS k
  WHERE k.key_id = v_grant_snapshot.key_id AND k.key_version = v_grant_snapshot.key_version
    AND k.root_id = v_grant_snapshot.root_id AND k.root_version = v_grant_snapshot.root_version
  FOR SHARE;
  SELECT r.* INTO v_request
  FROM zero_trust.signing_requests AS r
  WHERE r.request_id = v_grant_snapshot.request_id
  FOR UPDATE;
  IF NOT FOUND OR v_request.status NOT IN ('AUTHORIZED', 'SIGNING') THEN
    RAISE EXCEPTION 'ZERO signing request is not AUTHORIZED or SIGNING' USING ERRCODE = '55000';
  END IF;

  SELECT g.* INTO v_grant
  FROM zero_trust.signer_grants AS g
  WHERE g.grant_id = p_grant_id
  FOR UPDATE;
  IF v_grant.status = 'CLAIMED' AND v_grant.signer_identity = v_identity
     AND v_grant.expires_at > v_now
     AND v_key_status = 'ACTIVE' AND v_root_status = 'ACTIVE' THEN
    RETURN p_grant_id;
  END IF;
  IF v_grant.status <> 'ISSUED' OR v_grant.expires_at <= v_now
     OR v_key_status IS DISTINCT FROM 'ACTIVE'
     OR v_root_status IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'ZERO signer grant, trust root or key is not claimable'
      USING ERRCODE = '55000';
  END IF;

  UPDATE zero_trust.signer_grants
  SET status = 'CLAIMED', claimed_at = v_now, signer_identity = v_identity
  WHERE grant_id = p_grant_id AND status = 'ISSUED';

  IF v_request.status = 'AUTHORIZED' THEN
    UPDATE zero_trust.signing_requests
    SET status = 'SIGNING'
    WHERE request_id = v_grant.request_id AND status = 'AUTHORIZED';
  END IF;
  RETURN p_grant_id;
END
$function$;
CREATE OR REPLACE FUNCTION zero_trust.prepare_kms_operation(
  p_operation_id UUID,
  p_grant_id UUID,
  p_idempotency_key TEXT,
  p_request_digest BYTEA
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_grant_snapshot zero_trust.signer_grants%ROWTYPE;
  v_grant zero_trust.signer_grants%ROWTYPE;
  v_existing zero_trust.kms_operations%ROWTYPE;
  v_key_status TEXT;
  v_root_status TEXT;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'RECEIPT_SIGNER' THEN
    RAISE EXCEPTION 'ZERO receipt signer workload role required' USING ERRCODE = '42501';
  END IF;
  IF p_operation_id IS NULL OR p_grant_id IS NULL OR p_idempotency_key IS NULL
     OR length(p_idempotency_key) NOT BETWEEN 1 AND 256
     OR p_request_digest IS NULL OR octet_length(p_request_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO KMS operation request is malformed' USING ERRCODE = '22023';
  END IF;

  SELECT g.* INTO v_grant_snapshot
  FROM zero_trust.signer_grants AS g
  WHERE g.grant_id = p_grant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO signer grant not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT r.status INTO v_root_status
  FROM zero_trust.trust_roots AS r
  WHERE r.root_id = v_grant_snapshot.root_id AND r.root_version = v_grant_snapshot.root_version
  FOR SHARE;
  SELECT k.status INTO v_key_status
  FROM zero_trust.trusted_keys AS k
  WHERE k.key_id = v_grant_snapshot.key_id AND k.key_version = v_grant_snapshot.key_version
    AND k.root_id = v_grant_snapshot.root_id AND k.root_version = v_grant_snapshot.root_version
  FOR SHARE;

  SELECT g.* INTO v_grant
  FROM zero_trust.signer_grants AS g
  WHERE g.grant_id = p_grant_id
  FOR UPDATE;
  IF v_grant.status <> 'CLAIMED'
     OR v_grant.signer_identity IS DISTINCT FROM v_identity
     OR v_grant.expires_at <= clock_timestamp()
     OR v_key_status IS DISTINCT FROM 'ACTIVE'
     OR v_root_status IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'ZERO KMS operation requires a live grant and active key/root claimed by this signer'
      USING ERRCODE = '55000';
  END IF;

  SELECT k.* INTO v_existing
  FROM zero_trust.kms_operations AS k
  WHERE k.grant_id = p_grant_id AND k.idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.request_digest = p_request_digest
       AND v_existing.operation_kind = 'SIGN_DSSE' THEN
      RETURN v_existing.operation_id;
    END IF;
    RAISE EXCEPTION 'ZERO KMS idempotency key was reused with different request bytes'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO zero_trust.kms_operations (
    operation_id, grant_id, request_id, job_id, result_digest, root_id, root_version,
    key_id, key_version, operation_kind, idempotency_key, request_digest, status
  ) VALUES (
    p_operation_id, v_grant.grant_id, v_grant.request_id, v_grant.job_id, v_grant.result_digest,
    v_grant.root_id, v_grant.root_version, v_grant.key_id, v_grant.key_version,
    'SIGN_DSSE', p_idempotency_key, p_request_digest, 'PREPARED'
  );
  RETURN p_operation_id;
END
$function$;
CREATE OR REPLACE FUNCTION zero_trust.mark_kms_submitted(
  p_operation_id UUID,
  p_external_operation_ref TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_grant_id UUID;
  v_grant_snapshot zero_trust.signer_grants%ROWTYPE;
  v_grant zero_trust.signer_grants%ROWTYPE;
  v_operation zero_trust.kms_operations%ROWTYPE;
  v_key_status TEXT;
  v_root_status TEXT;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'RECEIPT_SIGNER'
     OR p_external_operation_ref IS NULL
     OR length(p_external_operation_ref) NOT BETWEEN 1 AND 512 THEN
    RAISE EXCEPTION 'ZERO KMS submitter or external operation reference is invalid'
      USING ERRCODE = '42501';
  END IF;
  SELECT k.grant_id INTO v_grant_id
  FROM zero_trust.kms_operations AS k
  WHERE k.operation_id = p_operation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO KMS operation not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT g.* INTO v_grant_snapshot
  FROM zero_trust.signer_grants AS g
  WHERE g.grant_id = v_grant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO signer grant not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT r.status INTO v_root_status
  FROM zero_trust.trust_roots AS r
  WHERE r.root_id = v_grant_snapshot.root_id AND r.root_version = v_grant_snapshot.root_version
  FOR SHARE;
  SELECT k.status INTO v_key_status
  FROM zero_trust.trusted_keys AS k
  WHERE k.key_id = v_grant_snapshot.key_id AND k.key_version = v_grant_snapshot.key_version
    AND k.root_id = v_grant_snapshot.root_id AND k.root_version = v_grant_snapshot.root_version
  FOR SHARE;
  SELECT g.* INTO v_grant FROM zero_trust.signer_grants AS g
  WHERE g.grant_id = v_grant_id FOR SHARE;
  IF v_grant.signer_identity IS DISTINCT FROM v_identity
     OR v_grant.status <> 'CLAIMED'
     OR v_grant.expires_at <= clock_timestamp()
     OR v_key_status IS DISTINCT FROM 'ACTIVE'
     OR v_root_status IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'ZERO KMS operation belongs to a revoked, expired or different signer grant'
      USING ERRCODE = '42501';
  END IF;
  SELECT k.* INTO v_operation FROM zero_trust.kms_operations AS k
  WHERE k.operation_id = p_operation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO KMS operation disappeared during submission' USING ERRCODE = '40001';
  END IF;
  IF v_operation.status = 'SUBMITTED'
     AND v_operation.external_operation_ref = p_external_operation_ref THEN
    RETURN v_operation.status;
  END IF;
  IF v_operation.status <> 'PREPARED' THEN
    RAISE EXCEPTION 'ZERO KMS operation cannot be submitted from state %; blind retry is forbidden',
      v_operation.status USING ERRCODE = '55000';
  END IF;
  UPDATE zero_trust.kms_operations
  SET status = 'SUBMITTED',
      external_operation_ref = p_external_operation_ref,
      submitted_at = clock_timestamp()
  WHERE operation_id = p_operation_id;
  RETURN 'SUBMITTED';
END
$function$;
CREATE OR REPLACE FUNCTION zero_trust.mark_kms_unknown(p_operation_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_grant_id UUID;
  v_grant zero_trust.signer_grants%ROWTYPE;
  v_operation zero_trust.kms_operations%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'RECEIPT_SIGNER' THEN
    RAISE EXCEPTION 'ZERO receipt signer workload role required' USING ERRCODE = '42501';
  END IF;
  SELECT k.grant_id INTO v_grant_id
  FROM zero_trust.kms_operations AS k
  WHERE k.operation_id = p_operation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO KMS operation not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT g.* INTO v_grant FROM zero_trust.signer_grants AS g
  WHERE g.grant_id = v_grant_id FOR SHARE;
  IF v_grant.signer_identity <> v_identity THEN
    RAISE EXCEPTION 'ZERO KMS operation belongs to another signer' USING ERRCODE = '42501';
  END IF;
  SELECT k.* INTO v_operation FROM zero_trust.kms_operations AS k
  WHERE k.operation_id = p_operation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO KMS operation disappeared during reconciliation' USING ERRCODE = '40001';
  END IF;
  IF v_operation.status = 'UNKNOWN' THEN
    RETURN 'UNKNOWN';
  END IF;
  IF v_operation.status NOT IN ('PREPARED', 'SUBMITTED') THEN
    RAISE EXCEPTION 'ZERO KMS operation cannot become UNKNOWN from state %',
      v_operation.status USING ERRCODE = '55000';
  END IF;
  UPDATE zero_trust.kms_operations
  SET status = 'UNKNOWN', unknown_at = clock_timestamp()
  WHERE operation_id = p_operation_id;
  RETURN 'UNKNOWN';
END
$function$;
CREATE OR REPLACE FUNCTION zero_trust.record_kms_status_observation(
  p_observation_id UUID,
  p_operation_id UUID,
  p_observed_status TEXT,
  p_request_digest BYTEA,
  p_result_digest BYTEA,
  p_external_operation_ref TEXT,
  p_attestation_digest BYTEA
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_operation zero_trust.kms_operations%ROWTYPE;
  v_existing zero_trust.kms_status_observations%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'KMS_VERIFIER' THEN
    RAISE EXCEPTION 'ZERO independent KMS verifier role required' USING ERRCODE = '42501';
  END IF;
  IF p_observation_id IS NULL OR p_observed_status IS NULL
     OR p_observed_status NOT IN ('SUCCEEDED', 'FAILED', 'NOT_FOUND', 'UNKNOWN')
     OR p_request_digest IS NULL OR octet_length(p_request_digest) <> 32
     OR p_attestation_digest IS NULL OR octet_length(p_attestation_digest) <> 32
     OR (p_observed_status = 'SUCCEEDED' AND (p_result_digest IS NULL OR octet_length(p_result_digest) <> 32))
     OR (p_observed_status <> 'SUCCEEDED' AND p_result_digest IS NOT NULL) THEN
    RAISE EXCEPTION 'ZERO KMS status observation is malformed' USING ERRCODE = '22023';
  END IF;
  SELECT k.* INTO v_operation
  FROM zero_trust.kms_operations AS k
  WHERE k.operation_id = p_operation_id
  FOR SHARE;
  IF NOT FOUND OR v_operation.request_digest <> p_request_digest
     OR (v_operation.external_operation_ref IS NOT NULL
       AND p_external_operation_ref IS DISTINCT FROM v_operation.external_operation_ref) THEN
    RAISE EXCEPTION 'ZERO KMS observation does not match the stored operation'
      USING ERRCODE = '23514';
  END IF;

  SELECT o.* INTO v_existing
  FROM zero_trust.kms_status_observations AS o
  WHERE o.observation_id = p_observation_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.operation_id = p_operation_id
       AND v_existing.request_digest = p_request_digest
       AND v_existing.observed_status = p_observed_status
       AND v_existing.result_digest IS NOT DISTINCT FROM p_result_digest
       AND v_existing.external_operation_ref IS NOT DISTINCT FROM p_external_operation_ref
       AND v_existing.verifier_identity = v_identity
       AND v_existing.attestation_digest = p_attestation_digest THEN
      RETURN p_observation_id;
    END IF;
    RAISE EXCEPTION 'ZERO KMS observation ID was reused with different data'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO zero_trust.kms_status_observations (
    observation_id, operation_id, request_digest, observed_status, result_digest,
    external_operation_ref, verifier_identity, attestation_digest
  ) VALUES (
    p_observation_id, p_operation_id, p_request_digest, p_observed_status, p_result_digest,
    p_external_operation_ref, v_identity, p_attestation_digest
  );
  RETURN p_observation_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.reconcile_kms_operation(p_operation_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_operation zero_trust.kms_operations%ROWTYPE;
  v_latest zero_trust.kms_status_observations%ROWTYPE;
  v_definitive_status_count INTEGER;
  v_distinct_success_digests INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'KMS_VERIFIER' THEN
    RAISE EXCEPTION 'ZERO independent KMS verifier role required' USING ERRCODE = '42501';
  END IF;
  SELECT k.* INTO v_operation
  FROM zero_trust.kms_operations AS k
  WHERE k.operation_id = p_operation_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO KMS operation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT count(*) FILTER (WHERE o.observed_status IN ('SUCCEEDED', 'FAILED'))::INTEGER,
         count(DISTINCT encode(o.result_digest, 'hex')) FILTER (WHERE o.observed_status = 'SUCCEEDED')::INTEGER
  INTO v_definitive_status_count, v_distinct_success_digests
  FROM zero_trust.kms_status_observations AS o
  WHERE o.operation_id = p_operation_id
    AND o.request_digest = v_operation.request_digest;

  SELECT o.* INTO v_latest
  FROM zero_trust.kms_status_observations AS o
  WHERE o.operation_id = p_operation_id
    AND o.request_digest = v_operation.request_digest
  ORDER BY o.observed_at DESC, o.observation_id DESC
  LIMIT 1
  FOR SHARE;

  IF NOT FOUND THEN
    IF v_operation.status IN ('SUCCEEDED', 'FAILED') THEN
      RETURN v_operation.status;
    END IF;
    IF v_operation.prepared_at <= v_now - interval '15 minutes' THEN
      UPDATE zero_trust.kms_operations
      SET status = 'RECOVERY_REQUIRED', last_reconciled_at = v_now
      WHERE operation_id = p_operation_id AND status <> 'RECOVERY_REQUIRED';
      RETURN 'RECOVERY_REQUIRED';
    END IF;
    IF v_operation.status <> 'UNKNOWN' THEN
      UPDATE zero_trust.kms_operations
      SET status = 'UNKNOWN', unknown_at = COALESCE(unknown_at, v_now), last_reconciled_at = v_now
      WHERE operation_id = p_operation_id;
    ELSE
      UPDATE zero_trust.kms_operations SET last_reconciled_at = v_now WHERE operation_id = p_operation_id;
    END IF;
    RETURN 'UNKNOWN';
  END IF;

  IF (v_latest.observed_status = 'SUCCEEDED' AND v_distinct_success_digests > 1)
     OR (v_latest.observed_status = 'FAILED' AND v_definitive_status_count > 0
       AND EXISTS (
         SELECT 1 FROM zero_trust.kms_status_observations AS o
         WHERE o.operation_id = p_operation_id AND o.observed_status = 'SUCCEEDED'
       ))
     OR (v_latest.observed_status = 'SUCCEEDED' AND EXISTS (
         SELECT 1 FROM zero_trust.kms_status_observations AS o
         WHERE o.operation_id = p_operation_id AND o.observed_status = 'FAILED'
       )) THEN
    IF v_operation.status IN ('SUCCEEDED', 'FAILED') THEN
      RAISE EXCEPTION 'ZERO terminal KMS outcome conflicts with a later verified observation'
        USING ERRCODE = '55000';
    END IF;
    UPDATE zero_trust.kms_operations
    SET status = 'RECOVERY_REQUIRED', last_reconciled_at = v_now
    WHERE operation_id = p_operation_id;
    RETURN 'RECOVERY_REQUIRED';
  END IF;

  IF v_latest.observed_status IN ('NOT_FOUND', 'UNKNOWN') THEN
    IF EXISTS (
      SELECT 1 FROM zero_trust.kms_status_observations AS o
      WHERE o.operation_id = p_operation_id
        AND o.request_digest = v_operation.request_digest
        AND o.observed_status IN ('SUCCEEDED', 'FAILED')
    ) THEN
      IF v_operation.status IN ('SUCCEEDED', 'FAILED') THEN
        RAISE EXCEPTION 'ZERO terminal KMS operation has a conflicting later nonterminal observation'
          USING ERRCODE = '55000';
      END IF;
      UPDATE zero_trust.kms_operations
      SET status = 'RECOVERY_REQUIRED',
          unknown_at = COALESCE(unknown_at, v_now),
          last_reconciled_at = v_now
      WHERE operation_id = p_operation_id;
      RETURN 'RECOVERY_REQUIRED';
    END IF;
    IF v_operation.status IN ('SUCCEEDED', 'FAILED') THEN
      RAISE EXCEPTION 'ZERO terminal KMS operation has a conflicting nonterminal observation'
        USING ERRCODE = '55000';
    END IF;
    IF v_operation.prepared_at <= v_now - interval '15 minutes' THEN
      UPDATE zero_trust.kms_operations
      SET status = 'RECOVERY_REQUIRED',
          unknown_at = COALESCE(unknown_at, v_now),
          last_reconciled_at = v_now
      WHERE operation_id = p_operation_id AND status <> 'RECOVERY_REQUIRED';
      RETURN 'RECOVERY_REQUIRED';
    END IF;
    IF v_operation.status <> 'UNKNOWN' THEN
      UPDATE zero_trust.kms_operations
      SET status = 'UNKNOWN', unknown_at = COALESCE(unknown_at, v_now), last_reconciled_at = v_now
      WHERE operation_id = p_operation_id;
    ELSE
      UPDATE zero_trust.kms_operations SET last_reconciled_at = v_now WHERE operation_id = p_operation_id;
    END IF;
    RETURN 'UNKNOWN';
  END IF;

  IF v_operation.status IN ('PREPARED', 'SUBMITTED') THEN
    UPDATE zero_trust.kms_operations
    SET status = 'UNKNOWN', unknown_at = COALESCE(unknown_at, v_now)
    WHERE operation_id = p_operation_id;
  END IF;

  IF v_latest.observed_status = 'SUCCEEDED' THEN
    UPDATE zero_trust.kms_operations
    SET status = 'SUCCEEDED',
        result_digest_from_kms = v_latest.result_digest,
        external_operation_ref = COALESCE(external_operation_ref, v_latest.external_operation_ref),
        completed_at = COALESCE(completed_at, v_now),
        last_reconciled_at = v_now
    WHERE operation_id = p_operation_id;
    RETURN 'SUCCEEDED';
  END IF;

  IF v_latest.observed_status = 'FAILED' THEN
    UPDATE zero_trust.kms_operations
    SET status = 'FAILED',
        external_operation_ref = COALESCE(external_operation_ref, v_latest.external_operation_ref),
        completed_at = COALESCE(completed_at, v_now),
        last_reconciled_at = v_now
    WHERE operation_id = p_operation_id;
    RETURN 'FAILED';
  END IF;

  RAISE EXCEPTION 'ZERO KMS reconciliation reached an unsupported state' USING ERRCODE = '55000';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.commit_receipt(
  p_receipt_id UUID,
  p_operation_id UUID,
  p_dsse_payload_type TEXT,
  p_dsse_pae BYTEA,
  p_signature BYTEA
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_operation_snapshot zero_trust.kms_operations%ROWTYPE;
  v_grant_snapshot zero_trust.signer_grants%ROWTYPE;
  v_operation zero_trust.kms_operations%ROWTYPE;
  v_grant zero_trust.signer_grants%ROWTYPE;
  v_request zero_trust.signing_requests%ROWTYPE;
  v_job zero_trust.verification_jobs%ROWTYPE;
  v_result zero_trust.evaluation_results%ROWTYPE;
  v_existing zero_trust.receipts%ROWTYPE;
  v_claim_id UUID;
  v_challenge_id UUID;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'RECEIPT_SIGNER' THEN
    RAISE EXCEPTION 'ZERO receipt signer workload role required' USING ERRCODE = '42501';
  END IF;
  IF p_receipt_id IS NULL
     OR p_dsse_payload_type IS DISTINCT FROM 'application/vnd.zero.tlc-evaluation-result.v1+json'
     OR p_dsse_pae IS NULL OR octet_length(p_dsse_pae) NOT BETWEEN 1 AND 16777216
     OR p_signature IS NULL OR octet_length(p_signature) NOT BETWEEN 1 AND 4096 THEN
    RAISE EXCEPTION 'ZERO receipt envelope is malformed' USING ERRCODE = '22023';
  END IF;

  SELECT k.* INTO v_operation_snapshot
  FROM zero_trust.kms_operations AS k
  WHERE k.operation_id = p_operation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO KMS operation not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT g.* INTO v_grant_snapshot
  FROM zero_trust.signer_grants AS g
  WHERE g.grant_id = v_operation_snapshot.grant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO signer grant not found for KMS operation' USING ERRCODE = 'P0002';
  END IF;

  SELECT r.claim_id, r.challenge_id INTO v_claim_id, v_challenge_id
  FROM zero_trust.replay_claims AS r
  WHERE r.challenge_id = v_grant_snapshot.challenge_id
    AND r.workload_identity = v_grant_snapshot.challenge_workload_identity
    AND r.job_id = v_grant_snapshot.job_id
    AND r.status = 'CLAIMED'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO receipt requires the exact consumed challenge/replay claim'
      USING ERRCODE = '23503';
  END IF;

  SELECT j.* INTO v_job
  FROM zero_trust.verification_jobs AS j
  WHERE j.job_id = v_grant_snapshot.job_id
  FOR SHARE;
  IF NOT FOUND OR v_job.status <> 'EVALUATED' THEN
    RAISE EXCEPTION 'ZERO receipt job is not evaluated' USING ERRCODE = '55000';
  END IF;
  SELECT e.* INTO v_result
  FROM zero_trust.evaluation_results AS e
  WHERE e.job_id = v_job.job_id
  FOR SHARE;
  IF NOT FOUND OR v_result.decision <> 'ACCEPTED'
     OR v_result.result_digest <> v_grant_snapshot.result_digest THEN
    RAISE EXCEPTION 'ZERO receipt requires the exact ACCEPTED evaluation result'
      USING ERRCODE = '55000';
  END IF;

  SELECT r.* INTO v_request
  FROM zero_trust.signing_requests AS r
  WHERE r.request_id = v_grant_snapshot.request_id
  FOR UPDATE;
  IF NOT FOUND OR v_request.status <> 'SIGNING' THEN
    RAISE EXCEPTION 'ZERO signing request is not in SIGNING state' USING ERRCODE = '55000';
  END IF;

  SELECT g.* INTO v_grant
  FROM zero_trust.signer_grants AS g
  WHERE g.grant_id = v_grant_snapshot.grant_id
  FOR UPDATE;
  SELECT k.* INTO v_operation
  FROM zero_trust.kms_operations AS k
  WHERE k.operation_id = p_operation_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO KMS operation disappeared before receipt commit' USING ERRCODE = '40001';
  END IF;

  SELECT r.* INTO v_existing
  FROM zero_trust.receipts AS r
  WHERE r.operation_id = p_operation_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.receipt_id = p_receipt_id
       AND v_existing.dsse_pae = p_dsse_pae
       AND v_existing.signature = p_signature
       AND v_existing.dsse_payload_type = p_dsse_payload_type THEN
      RETURN p_receipt_id;
    END IF;
    RAISE EXCEPTION 'ZERO KMS operation already has a different receipt envelope'
      USING ERRCODE = '23505';
  END IF;

  IF v_operation.status <> 'SUCCEEDED'
     OR v_operation.operation_kind <> 'SIGN_DSSE'
     OR v_operation.external_operation_ref IS NULL
     OR v_operation.request_digest <> public.digest(p_dsse_pae, 'sha256')
     OR v_operation.result_digest_from_kms <> public.digest(p_signature, 'sha256') THEN
    RAISE EXCEPTION 'ZERO receipt bytes/signature do not match the reconciled KMS result'
      USING ERRCODE = '23514';
  END IF;
  IF v_grant.status <> 'CLAIMED' OR v_grant.signer_identity <> v_identity
     OR v_grant.expires_at <= v_now THEN
    RAISE EXCEPTION 'ZERO signer grant is not live and claimed by this receipt signer'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO zero_trust.receipts (
    receipt_id, operation_id, grant_id, request_id, job_id, result_digest,
    root_id, root_version, key_id, key_version, claim_id, challenge_id,
    dsse_payload_type, dsse_pae, dsse_pae_digest, signature, status, created_at
  ) VALUES (
    p_receipt_id, v_operation.operation_id, v_operation.grant_id, v_operation.request_id,
    v_operation.job_id, v_operation.result_digest, v_operation.root_id, v_operation.root_version,
    v_operation.key_id, v_operation.key_version, v_claim_id, v_challenge_id,
    p_dsse_payload_type, p_dsse_pae, public.digest(p_dsse_pae, 'sha256'), p_signature,
    'PENDING_VERIFICATION', v_now
  );

  UPDATE zero_trust.signer_grants
  SET status = 'CONSUMED', consumed_at = v_now
  WHERE grant_id = v_grant.grant_id AND status = 'CLAIMED';

  UPDATE zero_trust.signing_requests
  SET status = 'SIGNED', completed_at = v_now
  WHERE request_id = v_grant.request_id AND status = 'SIGNING';

  RETURN p_receipt_id;
END
$function$;
CREATE OR REPLACE FUNCTION zero_trust.record_receipt_verification(
  p_receipt_id UUID,
  p_verified BOOLEAN,
  p_attestation_digest BYTEA
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_receipt zero_trust.receipts%ROWTYPE;
  v_existing zero_trust.receipt_verification_records%ROWTYPE;
  v_outcome TEXT;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'RESULT_VERIFIER' THEN
    RAISE EXCEPTION 'ZERO independent result verifier role required' USING ERRCODE = '42501';
  END IF;
  IF p_receipt_id IS NULL OR p_verified IS NULL
     OR p_attestation_digest IS NULL OR octet_length(p_attestation_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO receipt verification request is malformed' USING ERRCODE = '22023';
  END IF;
  v_outcome := CASE WHEN p_verified THEN 'VERIFIED' ELSE 'REJECTED' END;

  SELECT r.* INTO v_receipt
  FROM zero_trust.receipts AS r
  WHERE r.receipt_id = p_receipt_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO receipt not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT v.* INTO v_existing
  FROM zero_trust.receipt_verification_records AS v
  WHERE v.receipt_id = p_receipt_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.payload_digest = v_receipt.dsse_pae_digest
       AND v_existing.verifier_identity = v_identity
       AND v_existing.attestation_digest = p_attestation_digest
       AND v_existing.outcome = v_outcome THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'ZERO receipt verification is terminal and cannot be replaced'
      USING ERRCODE = '55000';
  END IF;
  IF v_receipt.status <> 'PENDING_VERIFICATION' THEN
    RAISE EXCEPTION 'ZERO receipt is already in a terminal verification state'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO zero_trust.receipt_verification_records (
    receipt_id, payload_digest, verifier_identity, attestation_digest, outcome
  ) VALUES (
    p_receipt_id, v_receipt.dsse_pae_digest, v_identity, p_attestation_digest, v_outcome
  );
  UPDATE zero_trust.receipts
  SET status = v_outcome,
      verified_at = CASE WHEN p_verified THEN clock_timestamp() ELSE NULL END,
      verifier_identity = v_identity
  WHERE receipt_id = p_receipt_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.guard_signing_request_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF (OLD.authorized_at IS NOT NULL AND NEW.authorized_at IS DISTINCT FROM OLD.authorized_at)
     OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at) THEN
    RAISE EXCEPTION 'ZERO signing request timestamps are write-once' USING ERRCODE = '55000';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'authorized_at' - 'completed_at')
     <> (to_jsonb(OLD) - 'status' - 'authorized_at' - 'completed_at') THEN
    RAISE EXCEPTION 'ZERO signing request binding is immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'PENDING' AND NEW.status = 'AUTHORIZED'
     AND OLD.authorized_at IS NULL AND NEW.authorized_at IS NOT NULL AND NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'AUTHORIZED' AND NEW.status = 'SIGNING'
     AND OLD.authorized_at IS NOT NULL AND NEW.authorized_at = OLD.authorized_at
     AND NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'SIGNING' AND NEW.status = 'SIGNED'
     AND OLD.authorized_at IS NOT NULL AND NEW.authorized_at = OLD.authorized_at
     AND NEW.completed_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('AUTHORIZED', 'SIGNING') AND NEW.status = 'RECOVERY_REQUIRED'
     AND OLD.authorized_at IS NOT NULL AND NEW.authorized_at = OLD.authorized_at
     AND NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = NEW.status
     AND OLD.authorized_at IS NOT DISTINCT FROM NEW.authorized_at
     AND OLD.completed_at IS NOT DISTINCT FROM NEW.completed_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ZERO invalid signing request transition: % -> %', OLD.status, NEW.status
    USING ERRCODE = '55000';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.guard_signer_grant_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF (OLD.claimed_at IS NOT NULL AND NEW.claimed_at IS DISTINCT FROM OLD.claimed_at)
     OR (OLD.consumed_at IS NOT NULL AND NEW.consumed_at IS DISTINCT FROM OLD.consumed_at)
     OR (OLD.signer_identity IS NOT NULL AND NEW.signer_identity IS DISTINCT FROM OLD.signer_identity) THEN
    RAISE EXCEPTION 'ZERO signer grant claim fields are write-once' USING ERRCODE = '55000';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'claimed_at' - 'consumed_at' - 'signer_identity')
     <> (to_jsonb(OLD) - 'status' - 'claimed_at' - 'consumed_at' - 'signer_identity') THEN
    RAISE EXCEPTION 'ZERO signer grant authorization binding is immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'ISSUED' AND NEW.status = 'CLAIMED'
     AND NEW.claimed_at IS NOT NULL AND NEW.consumed_at IS NULL AND NEW.signer_identity IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'CLAIMED' AND NEW.status = 'CONSUMED'
     AND OLD.claimed_at IS NOT NULL AND NEW.claimed_at = OLD.claimed_at
     AND NEW.consumed_at IS NOT NULL AND NEW.signer_identity = OLD.signer_identity THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('ISSUED', 'CLAIMED') AND NEW.status IN ('REVOKED', 'EXPIRED')
     AND NEW.consumed_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = NEW.status
     AND OLD.claimed_at IS NOT DISTINCT FROM NEW.claimed_at
     AND OLD.consumed_at IS NOT DISTINCT FROM NEW.consumed_at
     AND OLD.signer_identity IS NOT DISTINCT FROM NEW.signer_identity THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ZERO invalid signer grant transition: % -> %', OLD.status, NEW.status
    USING ERRCODE = '55000';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.guard_kms_operation_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF (OLD.external_operation_ref IS NOT NULL AND NEW.external_operation_ref IS DISTINCT FROM OLD.external_operation_ref)
     OR (OLD.result_digest_from_kms IS NOT NULL AND NEW.result_digest_from_kms IS DISTINCT FROM OLD.result_digest_from_kms)
     OR (OLD.submitted_at IS NOT NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at)
     OR (OLD.unknown_at IS NOT NULL AND NEW.unknown_at IS DISTINCT FROM OLD.unknown_at)
     OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at) THEN
    RAISE EXCEPTION 'ZERO KMS operation reconciliation fields are write-once' USING ERRCODE = '55000';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'external_operation_ref' - 'result_digest_from_kms'
      - 'submitted_at' - 'unknown_at' - 'completed_at' - 'last_reconciled_at')
     <> (to_jsonb(OLD) - 'status' - 'external_operation_ref' - 'result_digest_from_kms'
      - 'submitted_at' - 'unknown_at' - 'completed_at' - 'last_reconciled_at') THEN
    RAISE EXCEPTION 'ZERO KMS operation request binding is immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'PREPARED' AND NEW.status = 'SUBMITTED'
     AND NEW.submitted_at IS NOT NULL AND NEW.external_operation_ref IS NOT NULL
     AND NEW.unknown_at IS NULL AND NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('PREPARED', 'SUBMITTED') AND NEW.status = 'UNKNOWN'
     AND NEW.unknown_at IS NOT NULL AND NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('PREPARED', 'SUBMITTED', 'UNKNOWN', 'RECOVERY_REQUIRED')
     AND NEW.status IN ('SUCCEEDED', 'FAILED')
     AND NEW.completed_at IS NOT NULL
     AND ((NEW.status = 'SUCCEEDED' AND NEW.result_digest_from_kms IS NOT NULL)
       OR (NEW.status = 'FAILED' AND NEW.result_digest_from_kms IS NULL)) THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('PREPARED', 'SUBMITTED', 'UNKNOWN') AND NEW.status = 'RECOVERY_REQUIRED'
     AND NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = NEW.status
     AND OLD.submitted_at IS NOT DISTINCT FROM NEW.submitted_at
     AND OLD.unknown_at IS NOT DISTINCT FROM NEW.unknown_at
     AND OLD.completed_at IS NOT DISTINCT FROM NEW.completed_at
     AND OLD.external_operation_ref IS NOT DISTINCT FROM NEW.external_operation_ref
     AND OLD.result_digest_from_kms IS NOT DISTINCT FROM NEW.result_digest_from_kms THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ZERO invalid KMS operation transition: % -> %', OLD.status, NEW.status
    USING ERRCODE = '55000';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.guard_receipt_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF (to_jsonb(NEW) - 'status' - 'verified_at' - 'verifier_identity')
     <> (to_jsonb(OLD) - 'status' - 'verified_at' - 'verifier_identity') THEN
    RAISE EXCEPTION 'ZERO receipt envelope is immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'PENDING_VERIFICATION' AND NEW.status IN ('VERIFIED', 'REJECTED')
     AND NEW.verifier_identity IS NOT NULL
     AND ((NEW.status = 'VERIFIED' AND NEW.verified_at IS NOT NULL)
       OR (NEW.status = 'REJECTED' AND NEW.verified_at IS NULL)) THEN
    RETURN NEW;
  END IF;
  IF OLD.status = NEW.status
     AND OLD.verified_at IS NOT DISTINCT FROM NEW.verified_at
     AND OLD.verifier_identity IS NOT DISTINCT FROM NEW.verifier_identity THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ZERO invalid receipt verification transition' USING ERRCODE = '55000';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.reject_kms_observation_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  RAISE EXCEPTION 'ZERO KMS status observations are append-only' USING ERRCODE = '55000';
END
$function$;

CREATE TRIGGER zero_trust_signing_requests_transition
BEFORE UPDATE ON zero_trust.signing_requests
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_signing_request_transition();

CREATE TRIGGER zero_trust_signer_grants_transition
BEFORE UPDATE ON zero_trust.signer_grants
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_signer_grant_transition();

CREATE TRIGGER zero_trust_kms_operations_transition
BEFORE UPDATE ON zero_trust.kms_operations
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_kms_operation_transition();

CREATE TRIGGER zero_trust_receipts_transition
BEFORE UPDATE ON zero_trust.receipts
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_receipt_transition();

CREATE TRIGGER zero_trust_kms_observations_immutable
BEFORE UPDATE OR DELETE ON zero_trust.kms_status_observations
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_kms_observation_mutation();

CREATE TRIGGER zero_trust_receipt_verifications_immutable
BEFORE UPDATE OR DELETE ON zero_trust.receipt_verification_records
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_mutation();

REVOKE ALL ON FUNCTION zero_trust.issue_signer_grant(UUID, UUID, UUID, BIGINT, UUID, INTEGER, UUID, BYTEA, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.claim_signer_grant(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.prepare_kms_operation(UUID, UUID, TEXT, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.mark_kms_submitted(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.mark_kms_unknown(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.record_kms_status_observation(UUID, UUID, TEXT, BYTEA, BYTEA, TEXT, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.reconcile_kms_operation(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.commit_receipt(UUID, UUID, TEXT, BYTEA, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.record_receipt_verification(UUID, BOOLEAN, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_signing_request_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_signer_grant_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_kms_operation_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_receipt_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.reject_kms_observation_mutation() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION zero_trust.issue_signer_grant(UUID, UUID, UUID, BIGINT, UUID, INTEGER, UUID, BYTEA, TIMESTAMPTZ) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.claim_signer_grant(UUID) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.prepare_kms_operation(UUID, UUID, TEXT, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.mark_kms_submitted(UUID, TEXT) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.mark_kms_unknown(UUID) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.record_kms_status_observation(UUID, UUID, TEXT, BYTEA, BYTEA, TEXT, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.reconcile_kms_operation(UUID) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.commit_receipt(UUID, UUID, TEXT, BYTEA, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.record_receipt_verification(UUID, BOOLEAN, BYTEA) TO CURRENT_USER;
