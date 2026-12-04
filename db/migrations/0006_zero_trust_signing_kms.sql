-- ZERO Trust Services signing/KMS/receipt foundation, migration 6.
-- SQL binds records and state fields; it does not authenticate KMS or verify DSSE signatures.

CREATE TABLE zero_trust.signing_requests (
  request_id UUID PRIMARY KEY,
  job_id UUID NOT NULL,
  verification_id UUID NOT NULL,
  policy_id UUID NOT NULL,
  policy_epoch BIGINT NOT NULL,
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  result_digest BYTEA NOT NULL CHECK (octet_length(result_digest) = 32),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'AUTHORIZED', 'SIGNING', 'SIGNED', 'REJECTED', 'RECOVERY_REQUIRED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  authorized_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  UNIQUE (request_id, job_id, result_digest),
  UNIQUE (request_id, job_id, verification_id, policy_id, policy_epoch, policy_digest, result_digest),
  FOREIGN KEY (job_id, verification_id, policy_id, policy_epoch, policy_digest, result_digest)
    REFERENCES zero_trust.evaluation_results(job_id, verification_id, policy_id, policy_epoch, policy_digest, result_digest)
    ON DELETE RESTRICT,
  CHECK ((status = 'PENDING' AND authorized_at IS NULL AND completed_at IS NULL) OR
         (status = 'RECOVERY_REQUIRED' AND authorized_at IS NOT NULL AND completed_at IS NULL) OR
         (status IN ('AUTHORIZED', 'SIGNING', 'SIGNED', 'REJECTED') AND authorized_at IS NOT NULL)),
  CHECK (completed_at IS NULL OR (authorized_at IS NOT NULL AND completed_at >= authorized_at))
);
CREATE INDEX zero_trust_signing_requests_status_idx
  ON zero_trust.signing_requests(status, created_at);

CREATE TABLE zero_trust.signer_grants (
  grant_id UUID PRIMARY KEY,
  request_id UUID NOT NULL,
  job_id UUID NOT NULL,
  result_digest BYTEA NOT NULL CHECK (octet_length(result_digest) = 32),
  root_id UUID NOT NULL,
  root_version BIGINT NOT NULL,
  key_id UUID NOT NULL,
  key_version INTEGER NOT NULL,
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  input_digest BYTEA NOT NULL CHECK (octet_length(input_digest) = 32),
  challenge_id UUID NOT NULL,
  challenge_workload_identity TEXT NOT NULL,
  authorization_digest BYTEA NOT NULL CHECK (octet_length(authorization_digest) = 32),
  status TEXT NOT NULL CHECK (status IN ('ISSUED', 'CLAIMED', 'CONSUMED', 'REVOKED', 'EXPIRED')),
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_at TIMESTAMPTZ,
  consumed_at TIMESTAMPTZ,
  UNIQUE (grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version),
  FOREIGN KEY (request_id, job_id, result_digest)
    REFERENCES zero_trust.signing_requests(request_id, job_id, result_digest) ON DELETE RESTRICT,
  FOREIGN KEY (root_id, root_version)
    REFERENCES zero_trust.trust_roots(root_id, root_version) ON DELETE RESTRICT,
  FOREIGN KEY (key_id, key_version, root_id, root_version)
    REFERENCES zero_trust.trusted_keys(key_id, key_version, root_id, root_version) ON DELETE RESTRICT,
  FOREIGN KEY (challenge_id, challenge_workload_identity)
    REFERENCES zero_trust.challenges(challenge_id, workload_identity) ON DELETE RESTRICT,
  CHECK (expires_at > issued_at),
  CHECK ((status = 'ISSUED' AND claimed_at IS NULL AND consumed_at IS NULL) OR
         (status = 'CLAIMED' AND claimed_at IS NOT NULL AND consumed_at IS NULL) OR
         (status = 'CONSUMED' AND claimed_at IS NOT NULL AND consumed_at IS NOT NULL) OR
         (status IN ('REVOKED', 'EXPIRED') AND consumed_at IS NULL))
);
CREATE INDEX zero_trust_signer_grants_expiry_idx
  ON zero_trust.signer_grants(status, expires_at);

CREATE TABLE zero_trust.kms_operations (
  operation_id UUID PRIMARY KEY,
  grant_id UUID NOT NULL,
  request_id UUID NOT NULL,
  job_id UUID NOT NULL,
  result_digest BYTEA NOT NULL CHECK (octet_length(result_digest) = 32),
  root_id UUID NOT NULL,
  root_version BIGINT NOT NULL,
  key_id UUID NOT NULL,
  key_version INTEGER NOT NULL,
  operation_kind TEXT NOT NULL CHECK (operation_kind IN ('SIGN_DSSE', 'DECRYPT_NONCE', 'VERIFY_STATUS')),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 256),
  request_digest BYTEA NOT NULL CHECK (octet_length(request_digest) = 32),
  result_digest_from_kms BYTEA CHECK (result_digest_from_kms IS NULL OR octet_length(result_digest_from_kms) = 32),
  external_operation_ref TEXT,
  status TEXT NOT NULL CHECK (status IN ('PREPARED', 'SUBMITTED', 'SUCCEEDED', 'FAILED', 'UNKNOWN', 'RECOVERY_REQUIRED')),
  prepared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  unknown_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  last_reconciled_at TIMESTAMPTZ,
  UNIQUE (operation_id, grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version),
  UNIQUE (grant_id, idempotency_key),
  FOREIGN KEY (grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version)
    REFERENCES zero_trust.signer_grants(grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version)
    ON DELETE RESTRICT,
  CHECK ((status = 'PREPARED' AND submitted_at IS NULL AND unknown_at IS NULL AND completed_at IS NULL) OR
         (status = 'SUBMITTED' AND submitted_at IS NOT NULL AND unknown_at IS NULL AND completed_at IS NULL) OR
         (status = 'UNKNOWN' AND unknown_at IS NOT NULL AND completed_at IS NULL) OR
         (status = 'RECOVERY_REQUIRED' AND completed_at IS NULL) OR
         (status = 'SUCCEEDED' AND completed_at IS NOT NULL AND result_digest_from_kms IS NOT NULL) OR
         (status = 'FAILED' AND completed_at IS NOT NULL)),
  CHECK (submitted_at IS NULL OR submitted_at >= prepared_at),
  CHECK (unknown_at IS NULL OR unknown_at >= prepared_at),
  CHECK (completed_at IS NULL OR completed_at >= prepared_at)
);
CREATE INDEX zero_trust_kms_operations_reconcile_idx
  ON zero_trust.kms_operations(status, prepared_at)
  WHERE status IN ('SUBMITTED', 'UNKNOWN', 'RECOVERY_REQUIRED');

CREATE TABLE zero_trust.receipts (
  receipt_id UUID PRIMARY KEY,
  operation_id UUID NOT NULL,
  grant_id UUID NOT NULL,
  request_id UUID NOT NULL,
  job_id UUID NOT NULL,
  result_digest BYTEA NOT NULL CHECK (octet_length(result_digest) = 32),
  root_id UUID NOT NULL,
  root_version BIGINT NOT NULL,
  key_id UUID NOT NULL,
  key_version INTEGER NOT NULL,
  claim_id UUID NOT NULL,
  challenge_id UUID NOT NULL,
  dsse_payload_type TEXT NOT NULL CHECK (dsse_payload_type = 'application/vnd.zero.tlc-evaluation-result.v1+json'),
  dsse_pae BYTEA NOT NULL CHECK (octet_length(dsse_pae) BETWEEN 1 AND 16777216),
  dsse_pae_digest BYTEA NOT NULL CHECK (octet_length(dsse_pae_digest) = 32),
  signature BYTEA NOT NULL CHECK (octet_length(signature) BETWEEN 1 AND 4096),
  status TEXT NOT NULL CHECK (status IN ('PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'REVOKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ,
  verifier_identity TEXT,
  UNIQUE (receipt_id, claim_id, challenge_id),
  FOREIGN KEY (operation_id, grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version)
    REFERENCES zero_trust.kms_operations(operation_id, grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version)
    ON DELETE RESTRICT,
  FOREIGN KEY (grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version)
    REFERENCES zero_trust.signer_grants(grant_id, request_id, job_id, result_digest, root_id, root_version, key_id, key_version)
    ON DELETE RESTRICT,
  FOREIGN KEY (claim_id, challenge_id)
    REFERENCES zero_trust.replay_claims(claim_id, challenge_id) ON DELETE RESTRICT,
  CHECK ((status = 'VERIFIED' AND verified_at IS NOT NULL AND verifier_identity IS NOT NULL) OR
         (status <> 'VERIFIED' AND verified_at IS NULL))
);
CREATE INDEX zero_trust_receipts_status_idx
  ON zero_trust.receipts(status, created_at);
