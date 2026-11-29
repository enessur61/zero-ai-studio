-- ZERO Trust challenge, nonce escrow verification and replay-safe job creation, migration 7.
-- Service-principal mapping authenticates the PostgreSQL login only. External mTLS/workload
-- attestation and KMS signature verification remain the responsibility of trusted services.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

DO $extension_check$
BEGIN
  IF to_regprocedure('public.digest(bytea,text)') IS NULL THEN
    RAISE EXCEPTION 'ZERO Trust requires pgcrypto public.digest(bytea,text)';
  END IF;
END
$extension_check$;

CREATE TABLE zero_trust.nonce_escrow_verifications (
  challenge_id UUID PRIMARY KEY REFERENCES zero_trust.nonce_escrows(challenge_id) ON DELETE RESTRICT,
  ciphertext_digest BYTEA NOT NULL CHECK (octet_length(ciphertext_digest) = 32),
  aad_digest BYTEA NOT NULL CHECK (octet_length(aad_digest) = 32),
  kms_key_id TEXT NOT NULL,
  kms_key_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  verifier_identity TEXT,
  attestation_digest BYTEA CHECK (attestation_digest IS NULL OR octet_length(attestation_digest) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ,
  CHECK ((status = 'PENDING' AND verifier_identity IS NULL AND attestation_digest IS NULL AND verified_at IS NULL) OR
         (status IN ('VERIFIED', 'REJECTED') AND verifier_identity IS NOT NULL AND attestation_digest IS NOT NULL AND verified_at IS NOT NULL))
);

CREATE OR REPLACE FUNCTION zero_trust.current_workload_identity()
RETURNS TEXT
LANGUAGE SQL
STABLE
SET search_path = pg_catalog, zero_trust
AS $function$
  SELECT sp.workload_identity
  FROM zero_trust.service_principals AS sp
  WHERE sp.database_role = session_user::name
    AND sp.enabled
$function$;

CREATE OR REPLACE FUNCTION zero_trust.current_service_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SET search_path = pg_catalog, zero_trust
AS $function$
  SELECT sp.role_code
  FROM zero_trust.service_principals AS sp
  WHERE sp.database_role = session_user::name
    AND sp.enabled
$function$;

CREATE OR REPLACE FUNCTION zero_trust.issue_challenge(
  p_challenge_id UUID,
  p_nonce_hash BYTEA,
  p_policy_id UUID,
  p_policy_epoch BIGINT,
  p_policy_digest BYTEA,
  p_idempotency_key TEXT,
  p_request_digest BYTEA,
  p_nonce_ciphertext BYTEA,
  p_response_ciphertext BYTEA,
  p_kms_key_id TEXT,
  p_kms_key_version TEXT,
  p_aad_digest BYTEA,
  p_expires_at TIMESTAMPTZ
)
RETURNS TABLE (
  challenge_id UUID,
  workload_identity TEXT,
  response_ciphertext BYTEA,
  status TEXT,
  expires_at TIMESTAMPTZ,
  replayed BOOLEAN
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_policy_status TEXT;
  v_existing zero_trust.challenges%ROWTYPE;
  v_response BYTEA;
  v_inserted UUID;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role NOT IN ('EVIDENCE_SUBMITTER', 'EVALUATION_OPERATOR') THEN
    RAISE EXCEPTION 'ZERO challenge issuer is not an enabled service principal'
      USING ERRCODE = '42501';
  END IF;

  IF p_challenge_id IS NULL OR p_nonce_hash IS NULL OR octet_length(p_nonce_hash) <> 32
     OR p_policy_digest IS NULL OR octet_length(p_policy_digest) <> 32
     OR p_request_digest IS NULL OR octet_length(p_request_digest) <> 32
     OR p_aad_digest IS NULL OR octet_length(p_aad_digest) <> 32
     OR p_nonce_ciphertext IS NULL OR octet_length(p_nonce_ciphertext) NOT BETWEEN 1 AND 8192
     OR p_response_ciphertext IS NULL OR octet_length(p_response_ciphertext) NOT BETWEEN 1 AND 16384
     OR p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 1 AND 256
     OR p_kms_key_id IS NULL OR length(p_kms_key_id) NOT BETWEEN 1 AND 256
     OR p_kms_key_version IS NULL OR length(p_kms_key_version) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'ZERO challenge request is malformed' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= v_now OR p_expires_at > v_now + interval '5 minutes' THEN
    RAISE EXCEPTION 'ZERO challenge expiry must be within five minutes' USING ERRCODE = '22023';
  END IF;

  SELECT p.status INTO v_policy_status
  FROM zero_trust.policies AS p
  WHERE p.policy_id = p_policy_id
    AND p.policy_epoch = p_policy_epoch
    AND p.policy_digest = p_policy_digest
  FOR SHARE;
  IF NOT FOUND OR v_policy_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'ZERO challenge policy is not the active matching policy'
      USING ERRCODE = '23503';
  END IF;

  SELECT c.* INTO v_existing
  FROM zero_trust.challenges AS c
  WHERE c.workload_identity = v_identity
    AND c.idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.request_digest <> p_request_digest THEN
      RAISE EXCEPTION 'ZERO challenge idempotency key was reused with a different request'
        USING ERRCODE = '23505';
    END IF;
    SELECT i.response_ciphertext INTO v_response
    FROM zero_trust.idempotency_records AS i
    WHERE i.workload_identity = v_identity
      AND i.idempotency_key = p_idempotency_key
      AND i.challenge_id = v_existing.challenge_id
      AND i.request_digest = p_request_digest;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ZERO challenge idempotency escrow is missing'
        USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_existing.challenge_id, v_identity, v_response,
      v_existing.status, v_existing.expires_at, TRUE;
    RETURN;
  END IF;

  INSERT INTO zero_trust.challenges AS inserted (
    challenge_id, workload_identity, nonce_hash, policy_id, policy_epoch, policy_digest,
    idempotency_key, request_digest, status, issued_at, expires_at
  ) VALUES (
    p_challenge_id, v_identity, p_nonce_hash, p_policy_id, p_policy_epoch, p_policy_digest,
    p_idempotency_key, p_request_digest, 'ISSUED', v_now, p_expires_at
  )
  ON CONFLICT ON CONSTRAINT challenges_workload_identity_idempotency_key_key DO NOTHING
  RETURNING inserted.challenge_id INTO v_inserted;

  IF v_inserted IS NULL THEN
    SELECT c.* INTO v_existing
    FROM zero_trust.challenges AS c
    WHERE c.workload_identity = v_identity AND c.idempotency_key = p_idempotency_key
    FOR UPDATE;
    IF NOT FOUND OR v_existing.request_digest <> p_request_digest THEN
      RAISE EXCEPTION 'ZERO challenge idempotency race did not reconcile'
        USING ERRCODE = '23505';
    END IF;
    SELECT i.response_ciphertext INTO v_response
    FROM zero_trust.idempotency_records AS i
    WHERE i.workload_identity = v_identity
      AND i.idempotency_key = p_idempotency_key
      AND i.challenge_id = v_existing.challenge_id
      AND i.request_digest = p_request_digest;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ZERO challenge idempotency escrow is missing after race'
        USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_existing.challenge_id, v_identity, v_response,
      v_existing.status, v_existing.expires_at, TRUE;
    RETURN;
  END IF;

  INSERT INTO zero_trust.nonce_escrows (
    challenge_id, workload_identity, ciphertext, kms_key_id, kms_key_version, aad_digest, expires_at
  ) VALUES (
    p_challenge_id, v_identity, p_nonce_ciphertext, p_kms_key_id, p_kms_key_version, p_aad_digest, p_expires_at
  );

  INSERT INTO zero_trust.nonce_escrow_verifications (
    challenge_id, ciphertext_digest, aad_digest, kms_key_id, kms_key_version, status
  ) VALUES (
    p_challenge_id, public.digest(p_nonce_ciphertext, 'sha256'), p_aad_digest,
    p_kms_key_id, p_kms_key_version, 'PENDING'
  );

  INSERT INTO zero_trust.idempotency_records (
    workload_identity, idempotency_key, request_digest, challenge_id,
    response_ciphertext, kms_key_id, kms_key_version, created_at, expires_at
  ) VALUES (
    v_identity, p_idempotency_key, p_request_digest, p_challenge_id,
    p_response_ciphertext, p_kms_key_id, p_kms_key_version, v_now, p_expires_at
  );

  RETURN QUERY SELECT p_challenge_id, v_identity, p_response_ciphertext, 'ISSUED'::TEXT, p_expires_at, FALSE;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.record_nonce_escrow_verification(
  p_challenge_id UUID,
  p_ciphertext_digest BYTEA,
  p_aad_digest BYTEA,
  p_kms_key_id TEXT,
  p_kms_key_version TEXT,
  p_attestation_digest BYTEA,
  p_verified BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_record zero_trust.nonce_escrow_verifications%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'KMS_VERIFIER' THEN
    RAISE EXCEPTION 'ZERO nonce escrow verifier role required' USING ERRCODE = '42501';
  END IF;
  IF p_verified IS NULL OR p_ciphertext_digest IS NULL OR octet_length(p_ciphertext_digest) <> 32
     OR p_aad_digest IS NULL OR octet_length(p_aad_digest) <> 32
     OR p_attestation_digest IS NULL OR octet_length(p_attestation_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO KMS verification digest is malformed' USING ERRCODE = '22023';
  END IF;

  SELECT v.* INTO v_record
  FROM zero_trust.nonce_escrow_verifications AS v
  WHERE v.challenge_id = p_challenge_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO nonce escrow verification record not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_record.status <> 'PENDING' THEN
    IF ((p_verified AND v_record.status = 'VERIFIED') OR (NOT p_verified AND v_record.status = 'REJECTED'))
       AND v_record.attestation_digest = p_attestation_digest
       AND v_record.verifier_identity = v_identity THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'ZERO nonce escrow verification is terminal and cannot be replaced'
      USING ERRCODE = '55000';
  END IF;
  IF v_record.ciphertext_digest <> p_ciphertext_digest
     OR v_record.aad_digest <> p_aad_digest
     OR v_record.kms_key_id <> p_kms_key_id
     OR v_record.kms_key_version <> p_kms_key_version THEN
    RAISE EXCEPTION 'ZERO KMS verification does not match the stored escrow envelope'
      USING ERRCODE = '23514';
  END IF;

  UPDATE zero_trust.nonce_escrow_verifications
  SET status = CASE WHEN p_verified THEN 'VERIFIED' ELSE 'REJECTED' END,
      verifier_identity = v_identity,
      attestation_digest = p_attestation_digest,
      verified_at = clock_timestamp()
  WHERE challenge_id = p_challenge_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.consume_challenge(
  p_challenge_id UUID,
  p_claim_id UUID,
  p_request_digest BYTEA
)
RETURNS TABLE (claim_id UUID, challenge_id UUID, workload_identity TEXT, replayed BOOLEAN)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_challenge zero_trust.challenges%ROWTYPE;
  v_verification zero_trust.nonce_escrow_verifications%ROWTYPE;
  v_existing zero_trust.replay_claims%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role NOT IN ('EVALUATOR_WORKLOAD', 'EVALUATION_OPERATOR') THEN
    RAISE EXCEPTION 'ZERO challenge consumer role required' USING ERRCODE = '42501';
  END IF;
  IF p_request_digest IS NULL OR octet_length(p_request_digest) <> 32 OR p_claim_id IS NULL THEN
    RAISE EXCEPTION 'ZERO replay claim request is malformed' USING ERRCODE = '22023';
  END IF;

  SELECT c.* INTO v_challenge
  FROM zero_trust.challenges AS c
  WHERE c.challenge_id = p_challenge_id
  FOR UPDATE;
  IF NOT FOUND OR v_challenge.workload_identity <> v_identity THEN
    RAISE EXCEPTION 'ZERO challenge not found for authenticated workload'
      USING ERRCODE = 'P0002';
  END IF;
  IF v_challenge.request_digest <> p_request_digest THEN
    RAISE EXCEPTION 'ZERO challenge request digest mismatch' USING ERRCODE = '23514';
  END IF;

  SELECT r.* INTO v_existing
  FROM zero_trust.replay_claims AS r
  WHERE r.challenge_id = p_challenge_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.request_digest <> p_request_digest OR v_existing.workload_identity <> v_identity THEN
      RAISE EXCEPTION 'ZERO challenge was already claimed with a different request'
        USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT v_existing.claim_id, v_existing.challenge_id, v_existing.workload_identity, TRUE;
    RETURN;
  END IF;

  IF v_challenge.status <> 'ISSUED' OR v_challenge.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ZERO challenge is expired or already consumed' USING ERRCODE = '55000';
  END IF;

  SELECT v.* INTO v_verification
  FROM zero_trust.nonce_escrow_verifications AS v
  WHERE v.challenge_id = p_challenge_id
  FOR SHARE;
  IF NOT FOUND OR v_verification.status <> 'VERIFIED' OR v_verification.verified_at IS NULL THEN
    RAISE EXCEPTION 'ZERO nonce escrow has not passed external KMS verification'
      USING ERRCODE = '55000';
  END IF;

  UPDATE zero_trust.challenges AS challenge_row
  SET status = 'CONSUMED', consumed_at = clock_timestamp()
  WHERE challenge_row.challenge_id = p_challenge_id AND challenge_row.status = 'ISSUED';

  INSERT INTO zero_trust.replay_claims (
    claim_id, challenge_id, workload_identity, request_digest, status, claimed_at
  ) VALUES (
    p_claim_id, p_challenge_id, v_identity, p_request_digest, 'CLAIMED', clock_timestamp()
  );

  RETURN QUERY SELECT p_claim_id, p_challenge_id, v_identity, FALSE;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.create_verification_job(
  p_job_id UUID,
  p_verification_id UUID,
  p_claim_id UUID,
  p_input_digest BYTEA,
  p_runtime_digest BYTEA DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_claim zero_trust.replay_claims%ROWTYPE;
  v_existing zero_trust.verification_jobs%ROWTYPE;
  v_rows INTEGER;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role NOT IN ('EVALUATOR_WORKLOAD', 'EVALUATION_OPERATOR') THEN
    RAISE EXCEPTION 'ZERO verification job creator role required' USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL OR p_verification_id IS NULL OR p_input_digest IS NULL
     OR octet_length(p_input_digest) <> 32
     OR (p_runtime_digest IS NOT NULL AND octet_length(p_runtime_digest) <> 32) THEN
    RAISE EXCEPTION 'ZERO verification job request is malformed' USING ERRCODE = '22023';
  END IF;

  SELECT c.* INTO v_claim
  FROM zero_trust.replay_claims AS c
  WHERE c.claim_id = p_claim_id
  FOR UPDATE;
  IF NOT FOUND OR v_claim.workload_identity <> v_identity THEN
    RAISE EXCEPTION 'ZERO replay claim not found for authenticated workload'
      USING ERRCODE = 'P0002';
  END IF;
  IF v_claim.job_id IS NOT NULL THEN
    SELECT j.* INTO v_existing
    FROM zero_trust.verification_jobs AS j
    WHERE j.job_id = v_claim.job_id;
    IF FOUND AND v_claim.job_id = p_job_id
       AND v_existing.verification_id = p_verification_id
       AND v_existing.input_digest = p_input_digest
       AND v_existing.runtime_digest IS NOT DISTINCT FROM p_runtime_digest THEN
      RETURN p_job_id;
    END IF;
    RAISE EXCEPTION 'ZERO replay claim is already bound to a different job request'
      USING ERRCODE = '23505';
  END IF;
  IF v_claim.status <> 'CLAIMED' THEN
    RAISE EXCEPTION 'ZERO replay claim is not in CLAIMED state' USING ERRCODE = '55000';
  END IF;

  INSERT INTO zero_trust.verification_jobs (
    job_id, verification_id, challenge_id, workload_identity,
    policy_id, policy_epoch, policy_digest, input_digest, runtime_digest, status
  )
  SELECT
    p_job_id, p_verification_id, c.challenge_id, c.workload_identity,
    c.policy_id, c.policy_epoch, c.policy_digest, p_input_digest, p_runtime_digest, 'QUEUED'
  FROM zero_trust.challenges AS c
  WHERE c.challenge_id = v_claim.challenge_id
    AND c.workload_identity = v_identity;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'ZERO verification job could not be created from the replay claim'
      USING ERRCODE = '23503';
  END IF;

  UPDATE zero_trust.replay_claims
  SET job_id = p_job_id,
      verification_id = p_verification_id,
      policy_id = (SELECT policy_id FROM zero_trust.challenges WHERE challenge_id = v_claim.challenge_id),
      policy_epoch = (SELECT policy_epoch FROM zero_trust.challenges WHERE challenge_id = v_claim.challenge_id),
      policy_digest = (SELECT policy_digest FROM zero_trust.challenges WHERE challenge_id = v_claim.challenge_id)
  WHERE claim_id = p_claim_id AND job_id IS NULL;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'ZERO replay claim could not be bound to the new verification job'
      USING ERRCODE = '40001';
  END IF;

  RETURN p_job_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.guard_challenge_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF (to_jsonb(NEW) - 'status' - 'consumed_at') <> (to_jsonb(OLD) - 'status' - 'consumed_at') THEN
    RAISE EXCEPTION 'ZERO challenge binding fields are immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'ISSUED' AND NEW.status IN ('EXPIRED', 'CONSUMED') THEN
    IF NEW.status = 'CONSUMED' AND NEW.consumed_at IS NULL THEN
      RAISE EXCEPTION 'ZERO consumed challenge requires consumed_at' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'EXPIRED' AND NEW.consumed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ZERO expired challenge cannot have consumed_at' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'EXPIRED' AND OLD.expires_at > clock_timestamp() THEN
      RAISE EXCEPTION 'ZERO challenge cannot expire before its deadline' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = NEW.status AND OLD.consumed_at IS NOT DISTINCT FROM NEW.consumed_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ZERO invalid challenge state transition: % -> %', OLD.status, NEW.status
    USING ERRCODE = '55000';
END
$function$;

CREATE TRIGGER zero_trust_challenges_transition
BEFORE UPDATE ON zero_trust.challenges
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_challenge_transition();

REVOKE ALL ON FUNCTION zero_trust.current_workload_identity() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.current_service_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.issue_challenge(UUID, BYTEA, UUID, BIGINT, BYTEA, TEXT, BYTEA, BYTEA, BYTEA, TEXT, TEXT, BYTEA, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.record_nonce_escrow_verification(UUID, BYTEA, BYTEA, TEXT, TEXT, BYTEA, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.consume_challenge(UUID, UUID, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.create_verification_job(UUID, UUID, UUID, BYTEA, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_challenge_transition() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION zero_trust.current_workload_identity() TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.current_service_role() TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.issue_challenge(UUID, BYTEA, UUID, BIGINT, BYTEA, TEXT, BYTEA, BYTEA, BYTEA, TEXT, TEXT, BYTEA, TIMESTAMPTZ) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.record_nonce_escrow_verification(UUID, BYTEA, BYTEA, TEXT, TEXT, BYTEA, BOOLEAN) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.consume_challenge(UUID, UUID, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.create_verification_job(UUID, UUID, UUID, BYTEA, BYTEA) TO CURRENT_USER;
