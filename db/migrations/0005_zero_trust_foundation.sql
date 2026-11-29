-- ZERO Trust Services foundation, migration 5.
-- PostgreSQL 16. This migration creates the relational trust/evaluation core.
-- Cryptographic verification and external identity remain outside PostgreSQL.

CREATE SCHEMA IF NOT EXISTS zero_trust;

CREATE TABLE IF NOT EXISTS zero_trust.service_principals (
  database_role NAME PRIMARY KEY,
  workload_identity TEXT NOT NULL UNIQUE CHECK (length(workload_identity) BETWEEN 1 AND 512),
  role_code TEXT NOT NULL CHECK (role_code IN (
    'EVIDENCE_SUBMITTER', 'EVALUATION_OPERATOR', 'EVALUATOR_WORKLOAD',
    'TRUST_POLICY_ADMIN', 'TRUST_ROOT_AUTHORITY', 'RECEIPT_SIGNER',
    'RESULT_VERIFIER', 'WITNESS_OPERATOR', 'SECURITY_AUDITOR',
    'RECOVERY_OPERATOR', 'KMS_VERIFIER', 'OUTBOX_RECEIVER'
  )),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (database_role <> 'PUBLIC'::name)
);

CREATE TABLE IF NOT EXISTS zero_trust.trust_roots (
  root_id UUID NOT NULL,
  root_version BIGINT NOT NULL CHECK (root_version > 0),
  root_digest BYTEA NOT NULL CHECK (octet_length(root_digest) = 32),
  canonical_envelope BYTEA NOT NULL CHECK (octet_length(canonical_envelope) BETWEEN 1 AND 1048576),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED', 'RETIRED')),
  previous_root_digest BYTEA CHECK (previous_root_digest IS NULL OR octet_length(previous_root_digest) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at TIMESTAMPTZ,
  PRIMARY KEY (root_id, root_version),
  UNIQUE (root_id, root_version, root_digest),
  CHECK ((root_version = 1 AND previous_root_digest IS NULL) OR
         (root_version > 1 AND previous_root_digest IS NOT NULL)),
  CHECK ((status = 'PENDING' AND activated_at IS NULL) OR
         (status <> 'PENDING' AND activated_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS zero_trust.trusted_keys (
  key_id UUID NOT NULL,
  key_version INTEGER NOT NULL CHECK (key_version > 0),
  root_id UUID NOT NULL,
  root_version BIGINT NOT NULL,
  algorithm TEXT NOT NULL CHECK (algorithm IN ('ED25519')),
  public_key BYTEA NOT NULL CHECK (octet_length(public_key) = 32),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED', 'EXPIRED')),
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, key_version),
  UNIQUE (key_id, key_version, root_id, root_version),
  FOREIGN KEY (root_id, root_version)
    REFERENCES zero_trust.trust_roots(root_id, root_version) ON DELETE RESTRICT,
  CHECK (valid_until > valid_from),
  CHECK ((status = 'PENDING') OR valid_from <= created_at)
);

CREATE TABLE IF NOT EXISTS zero_trust.policies (
  policy_id UUID NOT NULL,
  policy_epoch BIGINT NOT NULL CHECK (policy_epoch > 0),
  policy_version TEXT NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 64),
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  canonical_policy BYTEA NOT NULL CHECK (octet_length(canonical_policy) BETWEEN 1 AND 2097152),
  root_id UUID NOT NULL,
  root_version BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED', 'RETIRED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at TIMESTAMPTZ,
  PRIMARY KEY (policy_id, policy_epoch),
  UNIQUE (policy_id, policy_epoch, policy_digest),
  FOREIGN KEY (root_id, root_version)
    REFERENCES zero_trust.trust_roots(root_id, root_version) ON DELETE RESTRICT,
  CHECK ((status = 'PENDING' AND activated_at IS NULL) OR
         (status <> 'PENDING' AND activated_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS zero_trust_one_active_policy_per_id
  ON zero_trust.policies(policy_id) WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS zero_trust.challenges (
  challenge_id UUID PRIMARY KEY,
  workload_identity TEXT NOT NULL CHECK (length(workload_identity) BETWEEN 1 AND 512),
  nonce_hash BYTEA NOT NULL CHECK (octet_length(nonce_hash) = 32),
  policy_id UUID NOT NULL,
  policy_epoch BIGINT NOT NULL,
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 256),
  request_digest BYTEA NOT NULL CHECK (octet_length(request_digest) = 32),
  status TEXT NOT NULL CHECK (status IN ('ISSUED', 'EXPIRED', 'CONSUMED')),
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  UNIQUE (challenge_id, workload_identity),
  UNIQUE (challenge_id, policy_id, policy_epoch, policy_digest),
  UNIQUE (workload_identity, idempotency_key),
  FOREIGN KEY (policy_id, policy_epoch, policy_digest)
    REFERENCES zero_trust.policies(policy_id, policy_epoch, policy_digest) ON DELETE RESTRICT,
  CHECK (expires_at > issued_at),
  CHECK ((status IN ('ISSUED', 'EXPIRED') AND consumed_at IS NULL) OR
         (status = 'CONSUMED' AND consumed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS zero_trust_challenges_expiry_idx
  ON zero_trust.challenges(status, expires_at);

CREATE TABLE IF NOT EXISTS zero_trust.nonce_escrows (
  challenge_id UUID PRIMARY KEY,
  workload_identity TEXT NOT NULL,
  ciphertext BYTEA NOT NULL CHECK (octet_length(ciphertext) BETWEEN 1 AND 8192),
  kms_key_id TEXT NOT NULL CHECK (length(kms_key_id) BETWEEN 1 AND 256),
  kms_key_version TEXT NOT NULL CHECK (length(kms_key_version) BETWEEN 1 AND 128),
  aad_digest BYTEA NOT NULL CHECK (octet_length(aad_digest) = 32),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (challenge_id, workload_identity)
    REFERENCES zero_trust.challenges(challenge_id, workload_identity) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS zero_trust.idempotency_records (
  workload_identity TEXT NOT NULL,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 256),
  request_digest BYTEA NOT NULL CHECK (octet_length(request_digest) = 32),
  challenge_id UUID NOT NULL,
  response_ciphertext BYTEA NOT NULL CHECK (octet_length(response_ciphertext) BETWEEN 1 AND 16384),
  kms_key_id TEXT NOT NULL,
  kms_key_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workload_identity, idempotency_key),
  FOREIGN KEY (challenge_id, workload_identity)
    REFERENCES zero_trust.challenges(challenge_id, workload_identity) ON DELETE RESTRICT,
  CHECK (expires_at > created_at)
);

CREATE TABLE IF NOT EXISTS zero_trust.verification_jobs (
  job_id UUID PRIMARY KEY,
  verification_id UUID NOT NULL UNIQUE,
  challenge_id UUID NOT NULL,
  workload_identity TEXT NOT NULL,
  policy_id UUID NOT NULL,
  policy_epoch BIGINT NOT NULL,
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  input_digest BYTEA NOT NULL CHECK (octet_length(input_digest) = 32),
  runtime_digest BYTEA CHECK (runtime_digest IS NULL OR octet_length(runtime_digest) = 32),
  status TEXT NOT NULL CHECK (status IN (
    'QUEUED', 'RUNNING', 'EVALUATED', 'SIGNING', 'COMPLETED',
    'REJECTED', 'FAILED', 'RECOVERY_REQUIRED'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  UNIQUE (verification_id, job_id, policy_id, policy_epoch, policy_digest),
  UNIQUE (job_id, verification_id, policy_id, policy_epoch, policy_digest),
  UNIQUE (job_id, challenge_id, workload_identity),
  FOREIGN KEY (challenge_id, workload_identity)
    REFERENCES zero_trust.challenges(challenge_id, workload_identity) ON DELETE RESTRICT,
  FOREIGN KEY (policy_id, policy_epoch, policy_digest)
    REFERENCES zero_trust.policies(policy_id, policy_epoch, policy_digest) ON DELETE RESTRICT,
  CHECK ((status IN ('QUEUED', 'RUNNING', 'RECOVERY_REQUIRED') AND completed_at IS NULL) OR
         (status IN ('EVALUATED', 'SIGNING', 'COMPLETED', 'REJECTED', 'FAILED') AND completed_at IS NOT NULL)),
  CHECK (started_at IS NULL OR started_at >= created_at),
  CHECK (completed_at IS NULL OR (started_at IS NOT NULL AND completed_at >= started_at))
);
CREATE INDEX IF NOT EXISTS zero_trust_jobs_status_idx
  ON zero_trust.verification_jobs(status, created_at);

CREATE TABLE IF NOT EXISTS zero_trust.replay_claims (
  claim_id UUID PRIMARY KEY,
  challenge_id UUID NOT NULL UNIQUE,
  workload_identity TEXT NOT NULL,
  job_id UUID,
  verification_id UUID,
  policy_id UUID,
  policy_epoch BIGINT,
  policy_digest BYTEA,
  request_digest BYTEA NOT NULL CHECK (octet_length(request_digest) = 32),
  status TEXT NOT NULL CHECK (status IN ('CLAIMED', 'CONSUMED', 'REJECTED', 'EXPIRED')),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  consumed_at TIMESTAMPTZ,
  UNIQUE (claim_id, challenge_id),
  FOREIGN KEY (challenge_id, workload_identity)
    REFERENCES zero_trust.challenges(challenge_id, workload_identity) ON DELETE RESTRICT,
  FOREIGN KEY (job_id, challenge_id, workload_identity)
    REFERENCES zero_trust.verification_jobs(job_id, challenge_id, workload_identity)
    ON DELETE RESTRICT,
  FOREIGN KEY (verification_id, job_id, policy_id, policy_epoch, policy_digest)
    REFERENCES zero_trust.verification_jobs(verification_id, job_id, policy_id, policy_epoch, policy_digest)
    MATCH FULL ON DELETE RESTRICT,
  CHECK (
    (job_id IS NULL AND verification_id IS NULL AND policy_id IS NULL AND policy_epoch IS NULL AND policy_digest IS NULL)
    OR
    (job_id IS NOT NULL AND verification_id IS NOT NULL AND policy_id IS NOT NULL AND policy_epoch IS NOT NULL AND policy_digest IS NOT NULL)
  ),
  CHECK ((status IN ('CLAIMED', 'EXPIRED') AND consumed_at IS NULL) OR
         (status IN ('CONSUMED', 'REJECTED') AND consumed_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS zero_trust.evidence_register (
  evidence_id UUID PRIMARY KEY,
  verification_id UUID NOT NULL,
  job_id UUID NOT NULL,
  policy_id UUID NOT NULL,
  policy_epoch BIGINT NOT NULL,
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  content_digest BYTEA NOT NULL CHECK (octet_length(content_digest) = 32),
  evidence_type TEXT NOT NULL CHECK (length(evidence_type) BETWEEN 1 AND 128),
  source_identity TEXT NOT NULL CHECK (length(source_identity) BETWEEN 1 AND 512),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  verifier_identity TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (evidence_id, verification_id, job_id, policy_id, policy_epoch, policy_digest, content_digest),
  FOREIGN KEY (verification_id, job_id, policy_id, policy_epoch, policy_digest)
    REFERENCES zero_trust.verification_jobs(verification_id, job_id, policy_id, policy_epoch, policy_digest)
    ON DELETE RESTRICT,
  CHECK ((verification_status = 'VERIFIED' AND verifier_identity IS NOT NULL AND verified_at IS NOT NULL)
      OR (verification_status <> 'VERIFIED' AND verified_at IS NULL))
);
CREATE INDEX IF NOT EXISTS zero_trust_evidence_job_idx
  ON zero_trust.evidence_register(job_id, evidence_type, verification_status);

CREATE TABLE IF NOT EXISTS zero_trust.gate_results (
  job_id UUID NOT NULL,
  verification_id UUID NOT NULL,
  policy_id UUID NOT NULL,
  policy_epoch BIGINT NOT NULL,
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  gate_id TEXT NOT NULL CHECK (gate_id IN ('G1','G2','G3','G4','G5','G6','G7','G8')),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'PASS', 'FAIL', 'UNKNOWN')),
  evidence_id UUID,
  evidence_content_digest BYTEA,
  evaluator_identity TEXT NOT NULL,
  result_digest BYTEA CHECK (result_digest IS NULL OR octet_length(result_digest) = 32),
  evaluated_at TIMESTAMPTZ,
  PRIMARY KEY (job_id, gate_id),
  UNIQUE (job_id, verification_id, policy_id, policy_epoch, policy_digest, gate_id),
  FOREIGN KEY (verification_id, job_id, policy_id, policy_epoch, policy_digest)
    REFERENCES zero_trust.verification_jobs(verification_id, job_id, policy_id, policy_epoch, policy_digest)
    ON DELETE RESTRICT,
  FOREIGN KEY (evidence_id, verification_id, job_id, policy_id, policy_epoch, policy_digest, evidence_content_digest)
    REFERENCES zero_trust.evidence_register(evidence_id, verification_id, job_id, policy_id, policy_epoch, policy_digest, content_digest)
    MATCH FULL ON DELETE RESTRICT,
  CHECK (
    (evidence_id IS NULL AND evidence_content_digest IS NULL)
    OR (evidence_id IS NOT NULL AND evidence_content_digest IS NOT NULL)
  ),
  CHECK ((status = 'PENDING' AND evaluated_at IS NULL) OR
         (status <> 'PENDING' AND evaluated_at IS NOT NULL)),
  CHECK ((status = 'PASS' AND evidence_id IS NOT NULL AND result_digest IS NOT NULL) OR
         (status <> 'PASS'))
);
CREATE INDEX IF NOT EXISTS zero_trust_gate_job_status_idx
  ON zero_trust.gate_results(job_id, status);

CREATE TABLE IF NOT EXISTS zero_trust.conflicts (
  conflict_id UUID PRIMARY KEY,
  job_id UUID NOT NULL,
  verification_id UUID NOT NULL,
  policy_id UUID NOT NULL,
  policy_epoch BIGINT NOT NULL,
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  conflict_type TEXT NOT NULL CHECK (length(conflict_type) BETWEEN 1 AND 128),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'RESOLVED', 'REJECTED')),
  evidence_id UUID,
  evidence_content_digest BYTEA,
  details_digest BYTEA NOT NULL CHECK (octet_length(details_digest) = 32),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolver_identity TEXT,
  UNIQUE (conflict_id, job_id, verification_id, policy_id, policy_epoch, policy_digest),
  FOREIGN KEY (verification_id, job_id, policy_id, policy_epoch, policy_digest)
    REFERENCES zero_trust.verification_jobs(verification_id, job_id, policy_id, policy_epoch, policy_digest)
    ON DELETE RESTRICT,
  FOREIGN KEY (evidence_id, verification_id, job_id, policy_id, policy_epoch, policy_digest, evidence_content_digest)
    REFERENCES zero_trust.evidence_register(evidence_id, verification_id, job_id, policy_id, policy_epoch, policy_digest, content_digest)
    MATCH FULL ON DELETE RESTRICT,
  CHECK (
    (evidence_id IS NULL AND evidence_content_digest IS NULL)
    OR (evidence_id IS NOT NULL AND evidence_content_digest IS NOT NULL)
  ),
  CHECK ((status = 'OPEN' AND resolved_at IS NULL AND resolver_identity IS NULL) OR
         (status IN ('RESOLVED', 'REJECTED') AND resolved_at IS NOT NULL AND resolver_identity IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS zero_trust_open_conflicts_idx
  ON zero_trust.conflicts(job_id) WHERE status = 'OPEN';

CREATE TABLE IF NOT EXISTS zero_trust.evaluation_results (
  job_id UUID PRIMARY KEY,
  verification_id UUID NOT NULL,
  policy_id UUID NOT NULL,
  policy_epoch BIGINT NOT NULL,
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  decision TEXT NOT NULL CHECK (decision IN ('ACCEPTED', 'REJECTED', 'POLICY_HOLD')),
  result_digest BYTEA NOT NULL CHECK (octet_length(result_digest) = 32),
  canonical_result BYTEA NOT NULL CHECK (octet_length(canonical_result) BETWEEN 1 AND 2097152),
  finalized_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (job_id, verification_id, policy_id, policy_epoch, policy_digest, result_digest),
  FOREIGN KEY (verification_id, job_id, policy_id, policy_epoch, policy_digest)
    REFERENCES zero_trust.verification_jobs(verification_id, job_id, policy_id, policy_epoch, policy_digest)
    ON DELETE RESTRICT
);
