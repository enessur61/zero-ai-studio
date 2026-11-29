-- ZERO Trust control-plane closeout, migration 11.
-- Adds reconciled KMS saga, witness quorum, global fork fence, recovery approvals,
-- hash-chained audit genesis and recipient-confirmed outbox delivery.
-- External cryptographic checks remain performed by independently trusted verifiers.

CREATE TABLE zero_trust.witness_sets (
  witness_set_id UUID PRIMARY KEY,
  root_id UUID NOT NULL,
  root_version BIGINT NOT NULL,
  policy_id UUID NOT NULL,
  policy_epoch BIGINT NOT NULL,
  policy_digest BYTEA NOT NULL CHECK (octet_length(policy_digest) = 32),
  witness_set_digest BYTEA NOT NULL CHECK (octet_length(witness_set_digest) = 32),
  quorum_threshold INTEGER NOT NULL CHECK (quorum_threshold > 0),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'RETIRED', 'REVOKED')),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at TIMESTAMPTZ,
  UNIQUE (witness_set_id, witness_set_digest),
  FOREIGN KEY (root_id, root_version)
    REFERENCES zero_trust.trust_roots(root_id, root_version) ON DELETE RESTRICT,
  FOREIGN KEY (policy_id, policy_epoch, policy_digest)
    REFERENCES zero_trust.policies(policy_id, policy_epoch, policy_digest) ON DELETE RESTRICT,
  CHECK ((status = 'PENDING' AND activated_at IS NULL) OR
         (status <> 'PENDING' AND activated_at IS NOT NULL))
);
CREATE UNIQUE INDEX zero_trust_one_active_witness_set
  ON zero_trust.witness_sets(policy_id, policy_epoch) WHERE status = 'ACTIVE';

CREATE TABLE zero_trust.witness_members (
  witness_set_id UUID NOT NULL REFERENCES zero_trust.witness_sets(witness_set_id) ON DELETE RESTRICT,
  witness_identity TEXT NOT NULL CHECK (length(witness_identity) BETWEEN 1 AND 512),
  key_id UUID NOT NULL,
  key_version INTEGER NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (witness_set_id, witness_identity),
  FOREIGN KEY (key_id, key_version)
    REFERENCES zero_trust.trusted_keys(key_id, key_version) ON DELETE RESTRICT
);

CREATE TABLE zero_trust.witness_votes (
  vote_id UUID PRIMARY KEY,
  witness_set_id UUID NOT NULL,
  witness_identity TEXT NOT NULL,
  witness_set_digest BYTEA NOT NULL CHECK (octet_length(witness_set_digest) = 32),
  vote TEXT NOT NULL CHECK (vote IN ('APPROVE', 'REJECT')),
  vote_digest BYTEA NOT NULL CHECK (octet_length(vote_digest) = 32),
  signature BYTEA NOT NULL CHECK (octet_length(signature) BETWEEN 1 AND 4096),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ,
  verifier_identity TEXT,
  verification_attestation_digest BYTEA CHECK (
    verification_attestation_digest IS NULL OR octet_length(verification_attestation_digest) = 32
  ),
  UNIQUE (witness_set_id, witness_identity),
  FOREIGN KEY (witness_set_id, witness_identity)
    REFERENCES zero_trust.witness_members(witness_set_id, witness_identity) ON DELETE RESTRICT,
  FOREIGN KEY (witness_set_id, witness_set_digest)
    REFERENCES zero_trust.witness_sets(witness_set_id, witness_set_digest) ON DELETE RESTRICT,
  CHECK ((status = 'PENDING' AND verified_at IS NULL AND verifier_identity IS NULL
          AND verification_attestation_digest IS NULL) OR
         (status IN ('VERIFIED', 'REJECTED') AND verified_at IS NOT NULL
          AND verifier_identity IS NOT NULL AND verification_attestation_digest IS NOT NULL))
);
CREATE INDEX zero_trust_witness_votes_quorum_idx
  ON zero_trust.witness_votes(witness_set_id, status, vote);

CREATE TABLE zero_trust.global_fork_fence (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  fence_epoch BIGINT NOT NULL CHECK (fence_epoch >= 0),
  chain_digest BYTEA NOT NULL CHECK (octet_length(chain_digest) = 32),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'FENCED')),
  reason_code TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status = 'OPEN' AND reason_code IS NULL) OR
         (status = 'FENCED' AND reason_code IS NOT NULL))
);

CREATE TABLE zero_trust.fork_fence_events (
  event_id UUID PRIMARY KEY,
  observed_epoch BIGINT NOT NULL CHECK (observed_epoch >= 0),
  expected_digest BYTEA NOT NULL CHECK (octet_length(expected_digest) = 32),
  observed_digest BYTEA NOT NULL CHECK (octet_length(observed_digest) = 32),
  resulting_epoch BIGINT NOT NULL CHECK (resulting_epoch >= 0),
  outcome TEXT NOT NULL CHECK (outcome IN ('ADVANCED', 'FORK_DETECTED', 'RECOVERY_CLEARED')),
  actor_identity TEXT NOT NULL,
  event_digest BYTEA NOT NULL CHECK (octet_length(event_digest) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE zero_trust.recovery_cases (
  recovery_id UUID PRIMARY KEY,
  target_kind TEXT NOT NULL CHECK (length(target_kind) BETWEEN 1 AND 64),
  target_id TEXT NOT NULL CHECK (length(target_id) BETWEEN 1 AND 256),
  request_digest BYTEA NOT NULL CHECK (octet_length(request_digest) = 32),
  evidence_digest BYTEA NOT NULL CHECK (octet_length(evidence_digest) = 32),
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'RECONCILED', 'REJECTED')),
  outcome_digest BYTEA CHECK (outcome_digest IS NULL OR octet_length(outcome_digest) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reconciled_at TIMESTAMPTZ,
  reconciled_by TEXT,
  UNIQUE (recovery_id, request_digest),
  CHECK ((status IN ('PENDING_APPROVAL', 'APPROVED') AND reconciled_at IS NULL AND reconciled_by IS NULL
          AND outcome_digest IS NULL) OR
         (status IN ('RECONCILED', 'REJECTED') AND reconciled_at IS NOT NULL
          AND reconciled_by IS NOT NULL AND outcome_digest IS NOT NULL))
);

CREATE TABLE zero_trust.recovery_approvals (
  approval_id UUID PRIMARY KEY,
  recovery_id UUID NOT NULL REFERENCES zero_trust.recovery_cases(recovery_id) ON DELETE RESTRICT,
  approver_identity TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVE', 'REJECT')),
  approval_digest BYTEA NOT NULL CHECK (octet_length(approval_digest) = 32),
  status TEXT NOT NULL CHECK (status IN ('PENDING_VERIFICATION', 'VERIFIED', 'REJECTED')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ,
  verifier_identity TEXT,
  attestation_digest BYTEA CHECK (attestation_digest IS NULL OR octet_length(attestation_digest) = 32),
  UNIQUE (recovery_id, approver_identity),
  CHECK ((status = 'PENDING_VERIFICATION' AND verified_at IS NULL AND verifier_identity IS NULL
          AND attestation_digest IS NULL) OR
         (status IN ('VERIFIED', 'REJECTED') AND verified_at IS NOT NULL
          AND verifier_identity IS NOT NULL AND attestation_digest IS NOT NULL))
);

CREATE TABLE zero_trust.audit_events (
  sequence_no BIGINT PRIMARY KEY CHECK (sequence_no > 0),
  event_id UUID NOT NULL UNIQUE,
  event_type TEXT NOT NULL CHECK (length(event_type) BETWEEN 1 AND 128),
  actor_identity TEXT NOT NULL,
  payload_digest BYTEA NOT NULL CHECK (octet_length(payload_digest) = 32),
  previous_event_digest BYTEA CHECK (
    previous_event_digest IS NULL OR octet_length(previous_event_digest) = 32
  ),
  event_digest BYTEA NOT NULL UNIQUE CHECK (octet_length(event_digest) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((sequence_no = 1 AND previous_event_digest IS NULL) OR
         (sequence_no > 1 AND previous_event_digest IS NOT NULL))
);

CREATE TABLE zero_trust.audit_head (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  sequence_no BIGINT NOT NULL CHECK (sequence_no >= 0),
  event_digest BYTEA CHECK (event_digest IS NULL OR octet_length(event_digest) = 32),
  initialized_at TIMESTAMPTZ,
  CHECK ((sequence_no = 0 AND event_digest IS NULL AND initialized_at IS NULL) OR
         (sequence_no > 0 AND event_digest IS NOT NULL AND initialized_at IS NOT NULL))
);
INSERT INTO zero_trust.audit_head(singleton, sequence_no) VALUES (TRUE, 0)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE zero_trust.outbox_events (
  event_id UUID PRIMARY KEY,
  aggregate_kind TEXT NOT NULL CHECK (length(aggregate_kind) BETWEEN 1 AND 64),
  aggregate_id TEXT NOT NULL CHECK (length(aggregate_id) BETWEEN 1 AND 256),
  event_type TEXT NOT NULL CHECK (length(event_type) BETWEEN 1 AND 128),
  recipient_identity TEXT NOT NULL CHECK (length(recipient_identity) BETWEEN 1 AND 512),
  payload BYTEA NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND 1048576),
  payload_digest BYTEA NOT NULL CHECK (octet_length(payload_digest) = 32),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'LEASED', 'PENDING_RECEIPT_VERIFICATION', 'ACKNOWLEDGED', 'DEAD')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_at TIMESTAMPTZ,
  UNIQUE (event_id, recipient_identity, payload_digest),
  CHECK ((status = 'PENDING' AND lease_owner IS NULL AND lease_expires_at IS NULL
          AND acknowledged_at IS NULL) OR
         (status = 'LEASED' AND lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL
          AND acknowledged_at IS NULL) OR
         (status = 'PENDING_RECEIPT_VERIFICATION' AND lease_owner IS NULL AND lease_expires_at IS NULL
          AND acknowledged_at IS NULL) OR
         (status = 'ACKNOWLEDGED' AND lease_owner IS NULL AND lease_expires_at IS NULL
          AND acknowledged_at IS NOT NULL) OR
         (status = 'DEAD' AND lease_owner IS NULL AND lease_expires_at IS NULL AND acknowledged_at IS NULL))
);
CREATE INDEX zero_trust_outbox_claim_idx
  ON zero_trust.outbox_events(status, lease_expires_at, created_at);

CREATE TABLE zero_trust.outbox_receipts (
  receipt_id UUID PRIMARY KEY,
  event_id UUID NOT NULL,
  recipient_identity TEXT NOT NULL,
  payload_digest BYTEA NOT NULL CHECK (octet_length(payload_digest) = 32),
  receipt_digest BYTEA NOT NULL CHECK (octet_length(receipt_digest) = 32),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id),
  FOREIGN KEY (event_id, recipient_identity, payload_digest)
    REFERENCES zero_trust.outbox_events(event_id, recipient_identity, payload_digest) ON DELETE RESTRICT
);

CREATE TABLE zero_trust.outbox_receipt_verifications (
  event_id UUID PRIMARY KEY REFERENCES zero_trust.outbox_receipts(event_id) ON DELETE RESTRICT,
  outcome TEXT NOT NULL CHECK (outcome IN ('VERIFIED', 'REJECTED')),
  verifier_identity TEXT NOT NULL,
  attestation_digest BYTEA NOT NULL CHECK (octet_length(attestation_digest) = 32),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION zero_trust.create_witness_set(
  p_witness_set_id UUID, p_root_id UUID, p_root_version BIGINT,
  p_policy_id UUID, p_policy_epoch BIGINT, p_policy_digest BYTEA,
  p_set_digest BYTEA, p_quorum_threshold INTEGER
) RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role <> 'TRUST_POLICY_ADMIN' OR v_identity IS NULL OR p_witness_set_id IS NULL
     OR p_policy_digest IS NULL OR octet_length(p_policy_digest) <> 32
     OR p_set_digest IS NULL OR octet_length(p_set_digest) <> 32
     OR p_quorum_threshold IS NULL OR p_quorum_threshold < 1 THEN
    RAISE EXCEPTION 'ZERO witness set creation is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  INSERT INTO zero_trust.witness_sets(witness_set_id, root_id, root_version, policy_id,
    policy_epoch, policy_digest, witness_set_digest, quorum_threshold, status, created_by)
  VALUES (p_witness_set_id, p_root_id, p_root_version, p_policy_id,
    p_policy_epoch, p_policy_digest, p_set_digest, p_quorum_threshold, 'PENDING', v_identity);
  RETURN p_witness_set_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.add_witness_member(
  p_witness_set_id UUID, p_witness_identity TEXT, p_key_id UUID, p_key_version INTEGER
) RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_set zero_trust.witness_sets%ROWTYPE;
BEGIN
  v_role := zero_trust.current_service_role();
  IF v_role IS DISTINCT FROM 'TRUST_POLICY_ADMIN' OR p_witness_identity IS NULL
     OR length(p_witness_identity) NOT BETWEEN 1 AND 512 THEN
    RAISE EXCEPTION 'ZERO witness membership requires policy administrator' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_set FROM zero_trust.witness_sets WHERE witness_set_id = p_witness_set_id FOR UPDATE;
  IF NOT FOUND OR v_set.status <> 'PENDING' THEN
    RAISE EXCEPTION 'ZERO witness set is not pending' USING ERRCODE = '55000';
  END IF;
  INSERT INTO zero_trust.witness_members(witness_set_id, witness_identity, key_id, key_version)
  VALUES (p_witness_set_id, p_witness_identity, p_key_id, p_key_version);
  RETURN 'ADDED';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.record_witness_vote(
  p_vote_id UUID, p_witness_set_id UUID, p_vote TEXT, p_vote_digest BYTEA, p_signature BYTEA
) RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_identity TEXT; v_role TEXT; v_set zero_trust.witness_sets%ROWTYPE; v_existing zero_trust.witness_votes%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity(); v_role := zero_trust.current_service_role();
  IF v_role <> 'WITNESS_OPERATOR' OR v_identity IS NULL OR p_vote_id IS NULL
     OR p_vote IS NULL OR p_vote NOT IN ('APPROVE', 'REJECT') OR p_vote_digest IS NULL OR octet_length(p_vote_digest) <> 32
     OR p_signature IS NULL OR octet_length(p_signature) NOT BETWEEN 1 AND 4096 THEN
    RAISE EXCEPTION 'ZERO witness vote ingest is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_set FROM zero_trust.witness_sets WHERE witness_set_id = p_witness_set_id FOR SHARE;
  IF NOT FOUND OR v_set.status <> 'PENDING' THEN
    RAISE EXCEPTION 'ZERO witness set is not pending' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM zero_trust.witness_members
    WHERE witness_set_id = p_witness_set_id AND witness_identity = v_identity) THEN
    RAISE EXCEPTION 'ZERO witness identity is not a member of this set' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_existing FROM zero_trust.witness_votes
  WHERE witness_set_id = p_witness_set_id AND witness_identity = v_identity FOR UPDATE;
  IF FOUND THEN
    IF v_existing.vote_digest = p_vote_digest AND v_existing.vote = p_vote
       AND v_existing.signature = p_signature THEN RETURN v_existing.vote_id; END IF;
    RAISE EXCEPTION 'ZERO witness identity already voted with different bytes' USING ERRCODE = '23505';
  END IF;
  INSERT INTO zero_trust.witness_votes(vote_id, witness_set_id, witness_identity,
    witness_set_digest, vote, vote_digest, signature, status)
  VALUES (p_vote_id, p_witness_set_id, v_identity, v_set.witness_set_digest,
    p_vote, p_vote_digest, p_signature, 'PENDING');
  RETURN p_vote_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.verify_witness_vote(
  p_vote_id UUID, p_verified BOOLEAN, p_attestation_digest BYTEA
) RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT; v_vote zero_trust.witness_votes%ROWTYPE;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role IS DISTINCT FROM 'RESULT_VERIFIER' OR v_identity IS NULL OR p_vote_id IS NULL
     OR p_verified IS NULL OR p_attestation_digest IS NULL OR octet_length(p_attestation_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO witness vote verification requires independent verifier' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_vote FROM zero_trust.witness_votes WHERE vote_id = p_vote_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ZERO witness vote not found' USING ERRCODE = 'P0002'; END IF;
  IF v_vote.status <> 'PENDING' THEN
    IF (v_vote.status = 'VERIFIED') = p_verified THEN RETURN v_vote.status; END IF;
    RAISE EXCEPTION 'ZERO witness vote verification is immutable' USING ERRCODE = '55000';
  END IF;
  UPDATE zero_trust.witness_votes SET status = CASE WHEN p_verified THEN 'VERIFIED' ELSE 'REJECTED' END,
    verified_at = clock_timestamp(), verifier_identity = v_identity,
    verification_attestation_digest = p_attestation_digest WHERE vote_id = p_vote_id;
  RETURN CASE WHEN p_verified THEN 'VERIFIED' ELSE 'REJECTED' END;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.activate_witness_set(p_witness_set_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_set zero_trust.witness_sets%ROWTYPE; v_approvals INTEGER; v_rejections INTEGER;
  v_members_digest BYTEA; v_member_count INTEGER;
BEGIN
  v_role := zero_trust.current_service_role();
  IF v_role IS DISTINCT FROM 'TRUST_POLICY_ADMIN' THEN
    RAISE EXCEPTION 'ZERO witness set activation requires policy administrator' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_set FROM zero_trust.witness_sets WHERE witness_set_id = p_witness_set_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ZERO witness set not found' USING ERRCODE = 'P0002'; END IF;
  IF v_set.status = 'ACTIVE' THEN RETURN 'ACTIVE'; END IF;
  IF v_set.status <> 'PENDING' THEN RAISE EXCEPTION 'ZERO witness set is not pending' USING ERRCODE = '55000'; END IF;
  SELECT count(*) INTO v_member_count FROM zero_trust.witness_members WHERE witness_set_id = p_witness_set_id;
  SELECT public.digest(convert_to(string_agg(
    witness_identity || ':' || key_id::text || ':' || key_version::text, E'\\n' ORDER BY witness_identity
  ), 'UTF8'), 'sha256') INTO v_members_digest
  FROM zero_trust.witness_members WHERE witness_set_id = p_witness_set_id;
  SELECT count(*) FILTER (WHERE status = 'VERIFIED' AND vote = 'APPROVE'),
         count(*) FILTER (WHERE status = 'VERIFIED' AND vote = 'REJECT')
    INTO v_approvals, v_rejections
  FROM zero_trust.witness_votes WHERE witness_set_id = p_witness_set_id;
  IF v_member_count < v_set.quorum_threshold OR v_members_digest <> v_set.witness_set_digest
     OR v_rejections > 0 OR v_approvals < v_set.quorum_threshold THEN
    RAISE EXCEPTION 'ZERO witness quorum is not satisfied' USING ERRCODE = '55000';
  END IF;
  UPDATE zero_trust.witness_sets SET status = 'RETIRED'
  WHERE policy_id = v_set.policy_id AND policy_epoch = v_set.policy_epoch
    AND status = 'ACTIVE' AND witness_set_id <> p_witness_set_id;
  UPDATE zero_trust.witness_sets SET status = 'ACTIVE', activated_at = clock_timestamp()
  WHERE witness_set_id = p_witness_set_id;
  RETURN 'ACTIVE';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.advance_global_fork_fence(
  p_event_id UUID, p_expected_epoch BIGINT, p_expected_digest BYTEA,
  p_next_digest BYTEA, p_event_digest BYTEA
) RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT; v_fence zero_trust.global_fork_fence%ROWTYPE;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role NOT IN ('TRUST_POLICY_ADMIN', 'SECURITY_AUDITOR') OR v_identity IS NULL
     OR p_event_id IS NULL OR p_expected_epoch IS NULL
     OR p_expected_digest IS NULL OR octet_length(p_expected_digest) <> 32
     OR p_next_digest IS NULL OR octet_length(p_next_digest) <> 32 OR p_next_digest = p_expected_digest
     OR p_event_digest IS NULL OR octet_length(p_event_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO fork fence advance is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  INSERT INTO zero_trust.global_fork_fence(singleton, fence_epoch, chain_digest, status)
  VALUES (TRUE, 0, p_expected_digest, 'OPEN') ON CONFLICT (singleton) DO NOTHING;
  SELECT * INTO v_fence FROM zero_trust.global_fork_fence WHERE singleton FOR UPDATE;
  IF v_fence.status = 'FENCED' THEN RETURN 'FENCED'; END IF;
  IF v_fence.fence_epoch <> p_expected_epoch OR v_fence.chain_digest <> p_expected_digest THEN
    UPDATE zero_trust.global_fork_fence SET status = 'FENCED',
      reason_code = 'EXPECTED_HEAD_MISMATCH', updated_at = clock_timestamp() WHERE singleton;
    INSERT INTO zero_trust.fork_fence_events(event_id, observed_epoch, expected_digest,
      observed_digest, resulting_epoch, outcome, actor_identity, event_digest)
    VALUES (p_event_id, p_expected_epoch, p_expected_digest, v_fence.chain_digest,
      v_fence.fence_epoch, 'FORK_DETECTED', v_identity, p_event_digest);
    RETURN 'FORK_DETECTED';
  END IF;
  UPDATE zero_trust.global_fork_fence SET fence_epoch = fence_epoch + 1,
    chain_digest = p_next_digest, updated_at = clock_timestamp() WHERE singleton;
  INSERT INTO zero_trust.fork_fence_events(event_id, observed_epoch, expected_digest,
    observed_digest, resulting_epoch, outcome, actor_identity, event_digest)
  VALUES (p_event_id, p_expected_epoch, p_expected_digest, p_next_digest,
    p_expected_epoch + 1, 'ADVANCED', v_identity, p_event_digest);
  RETURN 'ADVANCED';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.clear_global_fork_fence(
  p_recovery_id UUID, p_expected_digest BYTEA, p_new_digest BYTEA, p_event_id UUID, p_event_digest BYTEA
) RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT; v_case zero_trust.recovery_cases%ROWTYPE; v_fence zero_trust.global_fork_fence%ROWTYPE;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role IS DISTINCT FROM 'RECOVERY_OPERATOR' OR v_identity IS NULL OR p_expected_digest IS NULL
     OR octet_length(p_expected_digest) <> 32 OR p_new_digest IS NULL OR octet_length(p_new_digest) <> 32
     OR p_new_digest = p_expected_digest
     OR p_event_id IS NULL OR p_event_digest IS NULL OR octet_length(p_event_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO fork-fence recovery is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_case FROM zero_trust.recovery_cases WHERE recovery_id = p_recovery_id FOR SHARE;
  IF NOT FOUND OR v_case.status <> 'RECONCILED' OR v_case.target_kind <> 'GLOBAL_FORK_FENCE'
     OR v_case.evidence_digest <> p_expected_digest THEN
    RAISE EXCEPTION 'ZERO fork fence requires matching reconciled recovery approval' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM zero_trust.recovery_approvals
    WHERE recovery_id = p_recovery_id AND status = 'VERIFIED'
      AND decision = 'APPROVE' AND approver_identity <> v_case.requested_by) THEN
    RAISE EXCEPTION 'ZERO fork fence recovery lacks independent approval' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_fence FROM zero_trust.global_fork_fence WHERE singleton FOR UPDATE;
  IF NOT FOUND OR v_fence.status <> 'FENCED' OR v_fence.chain_digest <> p_expected_digest THEN
    RAISE EXCEPTION 'ZERO fork fence state changed during recovery' USING ERRCODE = '40001';
  END IF;
  UPDATE zero_trust.global_fork_fence SET status = 'OPEN', chain_digest = p_new_digest,
    fence_epoch = fence_epoch + 1, reason_code = NULL, updated_at = clock_timestamp() WHERE singleton;
  INSERT INTO zero_trust.fork_fence_events(event_id, observed_epoch, expected_digest,
    observed_digest, resulting_epoch, outcome, actor_identity, event_digest)
  VALUES (p_event_id, v_fence.fence_epoch, p_expected_digest, p_new_digest,
    v_fence.fence_epoch + 1, 'RECOVERY_CLEARED', v_identity, p_event_digest);
  RETURN 'OPEN';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.create_recovery_case(
  p_recovery_id UUID, p_target_kind TEXT, p_target_id TEXT,
  p_request_digest BYTEA, p_evidence_digest BYTEA
) RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role IS DISTINCT FROM 'RECOVERY_OPERATOR' OR v_identity IS NULL OR p_recovery_id IS NULL
     OR p_target_kind IS NULL OR length(p_target_kind) NOT BETWEEN 1 AND 64
     OR p_target_id IS NULL OR length(p_target_id) NOT BETWEEN 1 AND 256
     OR p_request_digest IS NULL OR octet_length(p_request_digest) <> 32
     OR p_evidence_digest IS NULL OR octet_length(p_evidence_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO recovery case request is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  INSERT INTO zero_trust.recovery_cases(recovery_id, target_kind, target_id,
    request_digest, evidence_digest, requested_by, status)
  VALUES (p_recovery_id, p_target_kind, p_target_id, p_request_digest, p_evidence_digest,
    v_identity, 'PENDING_APPROVAL');
  RETURN p_recovery_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.submit_recovery_approval(
  p_approval_id UUID, p_recovery_id UUID, p_decision TEXT, p_approval_digest BYTEA
) RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT; v_case zero_trust.recovery_cases%ROWTYPE;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role IS DISTINCT FROM 'RECOVERY_OPERATOR' OR v_identity IS NULL OR p_approval_id IS NULL
     OR p_decision IS NULL OR p_decision NOT IN ('APPROVE', 'REJECT') OR p_approval_digest IS NULL
     OR octet_length(p_approval_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO recovery approval is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_case FROM zero_trust.recovery_cases WHERE recovery_id = p_recovery_id FOR UPDATE;
  IF NOT FOUND OR v_case.status NOT IN ('PENDING_APPROVAL', 'APPROVED') OR v_case.requested_by = v_identity THEN
    RAISE EXCEPTION 'ZERO recovery approval requires a distinct operator and pending case' USING ERRCODE = '55000';
  END IF;
  INSERT INTO zero_trust.recovery_approvals(approval_id, recovery_id, approver_identity,
    decision, approval_digest, status)
  VALUES (p_approval_id, p_recovery_id, v_identity, p_decision, p_approval_digest, 'PENDING_VERIFICATION');
  RETURN p_approval_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.verify_recovery_approval(
  p_approval_id UUID, p_verified BOOLEAN, p_attestation_digest BYTEA
) RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT; v_approval zero_trust.recovery_approvals%ROWTYPE;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role IS DISTINCT FROM 'RESULT_VERIFIER' OR v_identity IS NULL OR p_approval_id IS NULL
     OR p_verified IS NULL OR p_attestation_digest IS NULL OR octet_length(p_attestation_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO recovery approval verification requires independent verifier' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_approval FROM zero_trust.recovery_approvals WHERE approval_id = p_approval_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ZERO recovery approval not found' USING ERRCODE = 'P0002'; END IF;
  IF v_approval.status <> 'PENDING_VERIFICATION' THEN
    IF (v_approval.status = 'VERIFIED') = p_verified THEN RETURN v_approval.status; END IF;
    RAISE EXCEPTION 'ZERO recovery approval verification is immutable' USING ERRCODE = '55000';
  END IF;
  UPDATE zero_trust.recovery_approvals SET status = CASE WHEN p_verified THEN 'VERIFIED' ELSE 'REJECTED' END,
    verified_at = clock_timestamp(), verifier_identity = v_identity, attestation_digest = p_attestation_digest
  WHERE approval_id = p_approval_id;
  IF p_verified AND v_approval.decision = 'APPROVE' THEN
    UPDATE zero_trust.recovery_cases SET status = 'APPROVED'
    WHERE recovery_id = v_approval.recovery_id AND status = 'PENDING_APPROVAL';
  END IF;
  RETURN CASE WHEN p_verified THEN 'VERIFIED' ELSE 'REJECTED' END;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.reconcile_recovery_case(
  p_recovery_id UUID, p_outcome TEXT, p_outcome_digest BYTEA
) RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT; v_case zero_trust.recovery_cases%ROWTYPE; v_approval_count INTEGER;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role IS DISTINCT FROM 'RECOVERY_OPERATOR' OR v_identity IS NULL OR p_recovery_id IS NULL
     OR p_outcome NOT IN ('RECONCILED', 'REJECTED') OR p_outcome_digest IS NULL
     OR octet_length(p_outcome_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO recovery reconciliation is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_case FROM zero_trust.recovery_cases WHERE recovery_id = p_recovery_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ZERO recovery case not found' USING ERRCODE = 'P0002'; END IF;
  IF v_case.status IN ('RECONCILED', 'REJECTED') THEN
    IF v_case.status = p_outcome AND v_case.outcome_digest = p_outcome_digest THEN RETURN v_case.status; END IF;
    RAISE EXCEPTION 'ZERO recovery case has conflicting terminal reconciliation' USING ERRCODE = '55000';
  END IF;
  SELECT count(*) INTO v_approval_count FROM zero_trust.recovery_approvals
  WHERE recovery_id = p_recovery_id AND status = 'VERIFIED'
    AND decision = 'APPROVE' AND approver_identity <> v_case.requested_by;
  IF p_outcome = 'RECONCILED' AND v_approval_count < 1 THEN
    RAISE EXCEPTION 'ZERO recovery requires an independently verified four-eyes approval' USING ERRCODE = '55000';
  END IF;
  UPDATE zero_trust.recovery_cases SET status = p_outcome, outcome_digest = p_outcome_digest,
    reconciled_at = clock_timestamp(), reconciled_by = v_identity
  WHERE recovery_id = p_recovery_id;
  RETURN p_outcome;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.initialize_audit_genesis(
  p_event_id UUID, p_genesis_digest BYTEA
) RETURNS BIGINT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT; v_head zero_trust.audit_head%ROWTYPE;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role IS DISTINCT FROM 'SECURITY_AUDITOR' OR v_identity IS NULL OR p_event_id IS NULL
     OR p_genesis_digest IS NULL OR octet_length(p_genesis_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO audit genesis requires security auditor and valid digest' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_head FROM zero_trust.audit_head WHERE singleton FOR UPDATE;
  IF v_head.sequence_no > 0 THEN
    IF v_head.event_digest = p_genesis_digest THEN RETURN v_head.sequence_no; END IF;
    RAISE EXCEPTION 'ZERO audit genesis already initialized with another digest' USING ERRCODE = '55000';
  END IF;
  INSERT INTO zero_trust.audit_events(sequence_no, event_id, event_type, actor_identity,
    payload_digest, previous_event_digest, event_digest)
  VALUES (1, p_event_id, 'AUDIT_GENESIS', v_identity, p_genesis_digest, NULL, p_genesis_digest);
  UPDATE zero_trust.audit_head SET sequence_no = 1, event_digest = p_genesis_digest,
    initialized_at = clock_timestamp() WHERE singleton;
  RETURN 1;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.append_audit_event(
  p_event_id UUID, p_event_type TEXT, p_payload_digest BYTEA
) RETURNS BIGINT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_identity TEXT; v_role TEXT; v_head zero_trust.audit_head%ROWTYPE;
  v_next BIGINT; v_digest BYTEA;
BEGIN
  v_identity := zero_trust.current_workload_identity(); v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role NOT IN ('SECURITY_AUDITOR', 'RECOVERY_OPERATOR',
     'TRUST_POLICY_ADMIN', 'KMS_VERIFIER', 'OUTBOX_RECEIVER') OR p_event_id IS NULL
     OR p_event_type IS NULL OR length(p_event_type) NOT BETWEEN 1 AND 128
     OR p_payload_digest IS NULL OR octet_length(p_payload_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO audit append is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_head FROM zero_trust.audit_head WHERE singleton FOR UPDATE;
  IF v_head.sequence_no = 0 THEN RAISE EXCEPTION 'ZERO audit genesis is not initialized' USING ERRCODE = '55000'; END IF;
  v_next := v_head.sequence_no + 1;
  v_digest := public.digest(convert_to('ZERO_AUDIT_V1', 'UTF8') || int8send(v_next)
    || v_head.event_digest || convert_to(p_event_id::text, 'UTF8')
    || convert_to(p_event_type, 'UTF8') || p_payload_digest, 'sha256');
  INSERT INTO zero_trust.audit_events(sequence_no, event_id, event_type, actor_identity,
    payload_digest, previous_event_digest, event_digest)
  VALUES (v_next, p_event_id, p_event_type, v_identity, p_payload_digest, v_head.event_digest, v_digest);
  UPDATE zero_trust.audit_head SET sequence_no = v_next, event_digest = v_digest WHERE singleton;
  RETURN v_next;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.enqueue_outbox_event(
  p_event_id UUID, p_aggregate_kind TEXT, p_aggregate_id TEXT,
  p_event_type TEXT, p_recipient_identity TEXT, p_payload BYTEA
) RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_identity TEXT; v_role TEXT; v_digest BYTEA; v_existing zero_trust.outbox_events%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity(); v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role NOT IN ('KMS_VERIFIER', 'RECOVERY_OPERATOR',
     'TRUST_POLICY_ADMIN', 'SECURITY_AUDITOR') OR p_event_id IS NULL
     OR p_aggregate_kind IS NULL OR length(p_aggregate_kind) NOT BETWEEN 1 AND 64
     OR p_aggregate_id IS NULL OR length(p_aggregate_id) NOT BETWEEN 1 AND 256
     OR p_event_type IS NULL OR length(p_event_type) NOT BETWEEN 1 AND 128
     OR p_recipient_identity IS NULL OR length(p_recipient_identity) NOT BETWEEN 1 AND 512
     OR p_payload IS NULL OR octet_length(p_payload) NOT BETWEEN 1 AND 1048576 THEN
    RAISE EXCEPTION 'ZERO outbox event is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  v_digest := public.digest(p_payload, 'sha256');
  SELECT * INTO v_existing FROM zero_trust.outbox_events WHERE event_id = p_event_id FOR UPDATE;
  IF FOUND THEN
    IF v_existing.payload_digest = v_digest AND v_existing.recipient_identity = p_recipient_identity
       AND v_existing.event_type = p_event_type THEN RETURN p_event_id; END IF;
    RAISE EXCEPTION 'ZERO outbox event ID reused with different content' USING ERRCODE = '23505';
  END IF;
  INSERT INTO zero_trust.outbox_events(event_id, aggregate_kind, aggregate_id, event_type,
    recipient_identity, payload, payload_digest, status)
  VALUES (p_event_id, p_aggregate_kind, p_aggregate_id, p_event_type,
    p_recipient_identity, p_payload, v_digest, 'PENDING');
  RETURN p_event_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.lease_outbox_event(
  p_event_id UUID, p_lease_seconds INTEGER
) RETURNS TABLE(event_id UUID, recipient_identity TEXT, payload BYTEA, payload_digest BYTEA)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_identity TEXT; v_role TEXT; v_event zero_trust.outbox_events%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity(); v_role := zero_trust.current_service_role();
  IF v_role IS DISTINCT FROM 'OUTBOX_RECEIVER' OR v_identity IS NULL OR p_lease_seconds IS NULL
     OR p_lease_seconds NOT BETWEEN 5 AND 900 THEN
    RAISE EXCEPTION 'ZERO outbox receiver lease is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_event FROM zero_trust.outbox_events
  WHERE outbox_events.event_id = p_event_id FOR UPDATE;
  IF NOT FOUND OR v_event.recipient_identity <> v_identity
     OR v_event.status NOT IN ('PENDING', 'LEASED') THEN
    RAISE EXCEPTION 'ZERO outbox event unavailable to this recipient' USING ERRCODE = '55000';
  END IF;
  IF v_event.status = 'LEASED' AND v_event.lease_expires_at > clock_timestamp()
     AND v_event.lease_owner <> v_identity THEN
    RAISE EXCEPTION 'ZERO outbox event has an active lease' USING ERRCODE = '55P03';
  END IF;
  UPDATE zero_trust.outbox_events SET status = 'LEASED', lease_owner = v_identity,
    lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds),
    attempt_count = attempt_count + 1 WHERE outbox_events.event_id = p_event_id;
  RETURN QUERY SELECT v_event.event_id, v_event.recipient_identity, v_event.payload, v_event.payload_digest;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.acknowledge_outbox_receipt(
  p_receipt_id UUID, p_event_id UUID, p_payload_digest BYTEA, p_receipt_digest BYTEA
) RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_identity TEXT; v_role TEXT; v_event zero_trust.outbox_events%ROWTYPE; v_existing zero_trust.outbox_receipts%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity(); v_role := zero_trust.current_service_role();
  IF v_role IS DISTINCT FROM 'OUTBOX_RECEIVER' OR v_identity IS NULL OR p_receipt_id IS NULL
     OR p_event_id IS NULL OR p_payload_digest IS NULL OR octet_length(p_payload_digest) <> 32
     OR p_receipt_digest IS NULL OR octet_length(p_receipt_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO recipient receipt is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_event FROM zero_trust.outbox_events WHERE event_id = p_event_id FOR UPDATE;
  IF NOT FOUND OR v_event.recipient_identity <> v_identity OR v_event.payload_digest <> p_payload_digest
     OR v_event.status <> 'LEASED' OR v_event.lease_owner <> v_identity
     OR v_event.lease_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ZERO recipient receipt does not match an active leased event' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_existing FROM zero_trust.outbox_receipts WHERE event_id = p_event_id FOR UPDATE;
  IF FOUND THEN
    IF v_existing.receipt_digest = p_receipt_digest AND v_existing.recipient_identity = v_identity
    THEN RETURN v_existing.receipt_id; END IF;
    RAISE EXCEPTION 'ZERO outbox event has a conflicting recipient receipt' USING ERRCODE = '23505';
  END IF;
  INSERT INTO zero_trust.outbox_receipts(receipt_id, event_id, recipient_identity,
    payload_digest, receipt_digest)
  VALUES (p_receipt_id, p_event_id, v_identity, p_payload_digest, p_receipt_digest);
  UPDATE zero_trust.outbox_events SET status = 'PENDING_RECEIPT_VERIFICATION', lease_owner = NULL,
    lease_expires_at = NULL WHERE event_id = p_event_id;
  RETURN p_receipt_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.reject_immutable_trust_mutation()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  RAISE EXCEPTION 'ZERO trust evidence/audit/vote/receipt records are append-only'
    USING ERRCODE = '55000';
END
$function$;

CREATE TRIGGER zero_trust_fork_events_immutable
BEFORE UPDATE OR DELETE ON zero_trust.fork_fence_events
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_trust_mutation();
CREATE TRIGGER zero_trust_audit_events_immutable
BEFORE UPDATE OR DELETE ON zero_trust.audit_events
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_trust_mutation();
CREATE TRIGGER zero_trust_outbox_receipts_immutable
BEFORE UPDATE OR DELETE ON zero_trust.outbox_receipts
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_trust_mutation();
CREATE TRIGGER zero_trust_receipt_verification_immutable
BEFORE UPDATE OR DELETE ON zero_trust.receipt_verification_records
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_trust_mutation();

CREATE OR REPLACE FUNCTION zero_trust.guard_outbox_transition()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT;
BEGIN
  v_role := zero_trust.current_service_role();
  v_identity := zero_trust.current_workload_identity();
  IF OLD.status IN ('ACKNOWLEDGED', 'DEAD') THEN
    RAISE EXCEPTION 'ZERO terminal outbox event is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
    (OLD.status = 'PENDING' AND NEW.status = 'LEASED') OR
    (OLD.status = 'LEASED' AND NEW.status IN ('LEASED', 'PENDING', 'PENDING_RECEIPT_VERIFICATION')) OR
    (OLD.status = 'PENDING_RECEIPT_VERIFICATION' AND NEW.status IN ('ACKNOWLEDGED', 'DEAD'))
  ) THEN
    RAISE EXCEPTION 'ZERO invalid outbox transition: % -> %', OLD.status, NEW.status USING ERRCODE = '55000';
  END IF;
  IF NEW.status = 'LEASED' AND (
    v_role IS DISTINCT FROM 'OUTBOX_RECEIVER' OR v_identity IS DISTINCT FROM NEW.lease_owner
    OR NEW.lease_expires_at <= clock_timestamp()
    OR NEW.lease_expires_at > clock_timestamp() + interval '15 minutes'
    OR NEW.attempt_count <> OLD.attempt_count + 1
  ) THEN
    RAISE EXCEPTION 'ZERO outbox lease must be created by the mapped recipient with bounded expiry' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'PENDING' AND OLD.status = 'LEASED'
     AND (v_role NOT IN ('OUTBOX_RECEIVER', 'RECOVERY_OPERATOR')
       OR (v_role = 'OUTBOX_RECEIVER' AND v_identity IS DISTINCT FROM OLD.lease_owner)
       OR OLD.lease_expires_at > clock_timestamp()) THEN
    RAISE EXCEPTION 'ZERO outbox lease cannot be released before expiry by another principal' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'PENDING_RECEIPT_VERIFICATION' AND NOT EXISTS (
    SELECT 1 FROM zero_trust.outbox_receipts r
    WHERE r.event_id = OLD.event_id AND r.recipient_identity = OLD.recipient_identity
      AND r.payload_digest = OLD.payload_digest
  ) THEN
    RAISE EXCEPTION 'ZERO outbox event cannot await verification without exact recipient receipt' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'ACKNOWLEDGED' AND NOT EXISTS (
    SELECT 1 FROM zero_trust.outbox_receipt_verifications v
    WHERE v.event_id = OLD.event_id AND v.outcome = 'VERIFIED'
  ) THEN
    RAISE EXCEPTION 'ZERO outbox acknowledgement requires independently verified recipient receipt' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'DEAD' AND OLD.status = 'PENDING_RECEIPT_VERIFICATION' AND NOT EXISTS (
    SELECT 1 FROM zero_trust.outbox_receipt_verifications v
    WHERE v.event_id = OLD.event_id AND v.outcome = 'REJECTED'
  ) THEN
    RAISE EXCEPTION 'ZERO outbox dead-letter requires rejected recipient receipt' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_outbox_transition
BEFORE UPDATE ON zero_trust.outbox_events
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_outbox_transition();

-- Role-scoped RLS is applied to every trust table. The principal registry is self-readable
-- so the identity helper can resolve session_user without recursive policy evaluation.
DO $rls$
DECLARE t RECORD; roles TEXT;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'zero_trust' LOOP
    EXECUTE format('ALTER TABLE zero_trust.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    EXECUTE format('ALTER TABLE zero_trust.%I FORCE ROW LEVEL SECURITY', t.tablename);
    EXECUTE format('DROP POLICY IF EXISTS zero_trust_service_access ON zero_trust.%I', t.tablename);
    IF t.tablename = 'service_principals' THEN
      EXECUTE format(
        'CREATE POLICY zero_trust_service_access ON zero_trust.%I USING (database_role = session_user::name) WITH CHECK (database_role = session_user::name)',
        t.tablename
      );
    ELSE
      roles := CASE
        WHEN t.tablename IN ('trust_roots','trusted_keys','policies','witness_sets','witness_members','witness_votes')
          THEN '''TRUST_POLICY_ADMIN'',''TRUST_ROOT_AUTHORITY'',''WITNESS_OPERATOR'',''RECEIPT_SIGNER'',''RESULT_VERIFIER'',''SECURITY_AUDITOR'''
        WHEN t.tablename IN ('challenges','nonce_escrows','nonce_escrow_verifications','idempotency_records','replay_claims')
          THEN '''EVIDENCE_SUBMITTER'',''EVALUATION_OPERATOR'',''EVALUATOR_WORKLOAD'',''RECEIPT_SIGNER'',''KMS_VERIFIER'',''SECURITY_AUDITOR'''
        WHEN t.tablename IN ('verification_jobs','evidence_register','evidence_verification_records','gate_results','conflicts','evaluation_results')
          THEN '''EVIDENCE_SUBMITTER'',''EVALUATOR_WORKLOAD'',''EVALUATION_OPERATOR'',''RECEIPT_SIGNER'',''RESULT_VERIFIER'',''SECURITY_AUDITOR'''
        WHEN t.tablename IN ('signing_requests','signer_grants','kms_operations','receipts','receipt_verification_records')
          THEN '''RECEIPT_SIGNER'',''KMS_VERIFIER'',''RESULT_VERIFIER'',''SECURITY_AUDITOR'''
        WHEN t.tablename = 'kms_status_observations'
          THEN '''KMS_VERIFIER'',''SECURITY_AUDITOR'''
        WHEN t.tablename IN ('recovery_cases','recovery_approvals','global_fork_fence','fork_fence_events')
          THEN '''RECOVERY_OPERATOR'',''RESULT_VERIFIER'',''TRUST_POLICY_ADMIN'',''SECURITY_AUDITOR'''
        WHEN t.tablename IN ('audit_events','audit_head')
          THEN '''SECURITY_AUDITOR'',''RECOVERY_OPERATOR'',''TRUST_POLICY_ADMIN'',''KMS_VERIFIER'',''OUTBOX_RECEIVER'''
        WHEN t.tablename = 'outbox_receipt_verifications'
          THEN '''RESULT_VERIFIER'',''SECURITY_AUDITOR'''
        WHEN t.tablename IN ('outbox_events','outbox_receipts')
          THEN '''OUTBOX_RECEIVER'',''RESULT_VERIFIER'',''SECURITY_AUDITOR'',''RECOVERY_OPERATOR'',''KMS_VERIFIER'',''TRUST_POLICY_ADMIN'''
        ELSE '''SECURITY_AUDITOR'''
      END;
      EXECUTE format(
        'CREATE POLICY zero_trust_service_access ON zero_trust.%I USING (zero_trust.current_workload_identity() IS NOT NULL AND zero_trust.current_service_role() IN (%s)) WITH CHECK (zero_trust.current_workload_identity() IS NOT NULL AND zero_trust.current_service_role() IN (%s))',
        t.tablename, roles, roles
      );
    END IF;
  END LOOP;
END
$rls$;

REVOKE ALL ON ALL TABLES IN SCHEMA zero_trust FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.create_witness_set(UUID, UUID, BIGINT, UUID, BIGINT, BYTEA, BYTEA, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.add_witness_member(UUID, TEXT, UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.record_witness_vote(UUID, UUID, TEXT, BYTEA, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.verify_witness_vote(UUID, BOOLEAN, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.activate_witness_set(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.advance_global_fork_fence(UUID, BIGINT, BYTEA, BYTEA, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.clear_global_fork_fence(UUID, BYTEA, BYTEA, UUID, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.create_recovery_case(UUID, TEXT, TEXT, BYTEA, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.submit_recovery_approval(UUID, UUID, TEXT, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.verify_recovery_approval(UUID, BOOLEAN, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.reconcile_recovery_case(UUID, TEXT, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.initialize_audit_genesis(UUID, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.append_audit_event(UUID, TEXT, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.enqueue_outbox_event(UUID, TEXT, TEXT, TEXT, TEXT, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.lease_outbox_event(UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.acknowledge_outbox_receipt(UUID, UUID, BYTEA, BYTEA) FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA zero_trust TO CURRENT_USER;
REVOKE INSERT, UPDATE, DELETE ON zero_trust.service_principals FROM CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.current_workload_identity() TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.current_service_role() TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.create_witness_set(UUID, UUID, BIGINT, UUID, BIGINT, BYTEA, BYTEA, INTEGER) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.add_witness_member(UUID, TEXT, UUID, INTEGER) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.record_witness_vote(UUID, UUID, TEXT, BYTEA, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.verify_witness_vote(UUID, BOOLEAN, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.activate_witness_set(UUID) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.advance_global_fork_fence(UUID, BIGINT, BYTEA, BYTEA, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.clear_global_fork_fence(UUID, BYTEA, BYTEA, UUID, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.create_recovery_case(UUID, TEXT, TEXT, BYTEA, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.submit_recovery_approval(UUID, UUID, TEXT, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.verify_recovery_approval(UUID, BOOLEAN, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.reconcile_recovery_case(UUID, TEXT, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.initialize_audit_genesis(UUID, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.append_audit_event(UUID, TEXT, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.enqueue_outbox_event(UUID, TEXT, TEXT, TEXT, TEXT, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.lease_outbox_event(UUID, INTEGER) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.acknowledge_outbox_receipt(UUID, UUID, BYTEA, BYTEA) TO CURRENT_USER;

CREATE OR REPLACE FUNCTION zero_trust.guard_witness_vote_transition()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'PENDING'
     OR NEW.vote_id <> OLD.vote_id OR NEW.witness_set_id <> OLD.witness_set_id
     OR NEW.witness_identity <> OLD.witness_identity OR NEW.witness_set_digest <> OLD.witness_set_digest
     OR NEW.vote <> OLD.vote OR NEW.vote_digest <> OLD.vote_digest OR NEW.signature <> OLD.signature
     OR NEW.submitted_at <> OLD.submitted_at
     OR NEW.status NOT IN ('VERIFIED', 'REJECTED') THEN
    RAISE EXCEPTION 'ZERO witness vote is immutable outside one-way verification' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_witness_vote_transition
BEFORE UPDATE OR DELETE ON zero_trust.witness_votes
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_witness_vote_transition();

CREATE OR REPLACE FUNCTION zero_trust.guard_recovery_approval_transition()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'PENDING_VERIFICATION'
     OR NEW.approval_id <> OLD.approval_id OR NEW.recovery_id <> OLD.recovery_id
     OR NEW.approver_identity <> OLD.approver_identity OR NEW.decision <> OLD.decision
     OR NEW.approval_digest <> OLD.approval_digest OR NEW.submitted_at <> OLD.submitted_at
     OR NEW.status NOT IN ('VERIFIED', 'REJECTED') THEN
    RAISE EXCEPTION 'ZERO recovery approval is immutable outside one-way verification' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_recovery_approval_transition
BEFORE UPDATE OR DELETE ON zero_trust.recovery_approvals
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_recovery_approval_transition();

CREATE OR REPLACE FUNCTION zero_trust.guard_witness_member_mutation()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_set_id UUID; v_status TEXT;
BEGIN
  v_set_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.witness_set_id ELSE NEW.witness_set_id END;
  SELECT status INTO v_status FROM zero_trust.witness_sets WHERE witness_set_id = v_set_id FOR UPDATE;
  IF zero_trust.current_service_role() IS DISTINCT FROM 'TRUST_POLICY_ADMIN'
     OR v_status <> 'PENDING' OR EXISTS (
    SELECT 1 FROM zero_trust.witness_votes WHERE witness_set_id = v_set_id
  ) THEN
    RAISE EXCEPTION 'ZERO witness membership is frozen after first vote or set activation' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_witness_member_frozen
BEFORE INSERT OR UPDATE OR DELETE ON zero_trust.witness_members
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_witness_member_mutation();

CREATE OR REPLACE FUNCTION zero_trust.guard_witness_set_transition()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF NOT ((OLD.status = 'PENDING' AND NEW.status IN ('ACTIVE', 'RETIRED', 'REVOKED'))
       OR (OLD.status = 'ACTIVE' AND NEW.status IN ('RETIRED', 'REVOKED')))
     OR NEW.witness_set_id <> OLD.witness_set_id
     OR NEW.root_id <> OLD.root_id OR NEW.root_version <> OLD.root_version
     OR NEW.policy_id <> OLD.policy_id OR NEW.policy_epoch <> OLD.policy_epoch
     OR NEW.policy_digest <> OLD.policy_digest OR NEW.witness_set_digest <> OLD.witness_set_digest
     OR NEW.quorum_threshold <> OLD.quorum_threshold OR NEW.created_by <> OLD.created_by
     OR NEW.created_at <> OLD.created_at OR NEW.status NOT IN ('ACTIVE', 'RETIRED', 'REVOKED') THEN
    RAISE EXCEPTION 'ZERO witness set is immutable outside one-way activation' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_witness_set_transition
BEFORE UPDATE ON zero_trust.witness_sets
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_witness_set_transition();

CREATE OR REPLACE FUNCTION zero_trust.guard_recovery_case_transition()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF OLD.status IN ('RECONCILED', 'REJECTED')
     OR NEW.recovery_id <> OLD.recovery_id OR NEW.target_kind <> OLD.target_kind
     OR NEW.target_id <> OLD.target_id OR NEW.request_digest <> OLD.request_digest
     OR NEW.evidence_digest <> OLD.evidence_digest OR NEW.requested_by <> OLD.requested_by
     OR NEW.created_at <> OLD.created_at OR NEW.status NOT IN ('APPROVED', 'RECONCILED', 'REJECTED') THEN
    RAISE EXCEPTION 'ZERO recovery case is immutable after reconciliation' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_recovery_case_transition
BEFORE UPDATE ON zero_trust.recovery_cases
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_recovery_case_transition();

CREATE OR REPLACE FUNCTION zero_trust.verify_outbox_receipt(
  p_event_id UUID, p_verified BOOLEAN, p_attestation_digest BYTEA
) RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT; v_identity TEXT; v_receipt zero_trust.outbox_receipts%ROWTYPE;
BEGIN
  v_role := zero_trust.current_service_role(); v_identity := zero_trust.current_workload_identity();
  IF v_role IS DISTINCT FROM 'RESULT_VERIFIER' OR v_identity IS NULL OR p_event_id IS NULL
     OR p_verified IS NULL OR p_attestation_digest IS NULL OR octet_length(p_attestation_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO outbox receipt verification requires independent verifier' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_receipt FROM zero_trust.outbox_receipts WHERE event_id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ZERO outbox recipient receipt not found' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT 1 FROM zero_trust.outbox_receipt_verifications
    WHERE event_id = p_event_id) THEN
    IF EXISTS (SELECT 1 FROM zero_trust.outbox_receipt_verifications
      WHERE event_id = p_event_id AND outcome = CASE WHEN p_verified THEN 'VERIFIED' ELSE 'REJECTED' END
        AND attestation_digest = p_attestation_digest) THEN
      RETURN CASE WHEN p_verified THEN 'ACKNOWLEDGED' ELSE 'DEAD' END;
    END IF;
    RAISE EXCEPTION 'ZERO outbox receipt was already independently verified with another outcome' USING ERRCODE = '55000';
  END IF;
  INSERT INTO zero_trust.outbox_receipt_verifications(event_id, outcome, verifier_identity, attestation_digest)
  VALUES (p_event_id, CASE WHEN p_verified THEN 'VERIFIED' ELSE 'REJECTED' END, v_identity, p_attestation_digest);
  UPDATE zero_trust.outbox_events SET status = CASE WHEN p_verified THEN 'ACKNOWLEDGED' ELSE 'DEAD' END,
    acknowledged_at = CASE WHEN p_verified THEN clock_timestamp() ELSE NULL END
  WHERE event_id = p_event_id AND status = 'PENDING_RECEIPT_VERIFICATION';
  IF NOT FOUND THEN RAISE EXCEPTION 'ZERO outbox event is not awaiting receipt verification' USING ERRCODE = '55000'; END IF;
  RETURN CASE WHEN p_verified THEN 'ACKNOWLEDGED' ELSE 'DEAD' END;
END
$function$;
CREATE TRIGGER zero_trust_outbox_receipts_immutable
BEFORE UPDATE OR DELETE ON zero_trust.outbox_receipts
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_trust_mutation();
CREATE TRIGGER zero_trust_outbox_receipt_verifications_immutable
BEFORE UPDATE OR DELETE ON zero_trust.outbox_receipt_verifications
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_trust_mutation();

REVOKE ALL ON FUNCTION zero_trust.guard_witness_vote_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_recovery_approval_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_receipt_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_witness_member_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_witness_set_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_recovery_case_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.verify_outbox_receipt(UUID, BOOLEAN, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_witness_vote_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_recovery_approval_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_receipt_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_witness_member_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_witness_set_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_recovery_case_transition() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zero_trust.verify_outbox_receipt(UUID, BOOLEAN, BYTEA) TO CURRENT_USER;

CREATE OR REPLACE FUNCTION zero_trust.guard_witness_vote_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF zero_trust.current_service_role() IS DISTINCT FROM 'WITNESS_OPERATOR'
     OR zero_trust.current_workload_identity() IS DISTINCT FROM NEW.witness_identity
     OR NEW.status <> 'PENDING' OR NEW.verified_at IS NOT NULL
     OR NEW.verifier_identity IS NOT NULL OR NEW.verification_attestation_digest IS NOT NULL THEN
    RAISE EXCEPTION 'ZERO witness vote must be submitted by the mapped witness principal' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_witness_vote_ingest
BEFORE INSERT ON zero_trust.witness_votes
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_witness_vote_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_recovery_approval_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF zero_trust.current_service_role() IS DISTINCT FROM 'RECOVERY_OPERATOR'
     OR zero_trust.current_workload_identity() IS DISTINCT FROM NEW.approver_identity
     OR NEW.status <> 'PENDING_VERIFICATION' THEN
    RAISE EXCEPTION 'ZERO recovery approval must be submitted by the mapped operator' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_recovery_approval_ingest
BEFORE INSERT ON zero_trust.recovery_approvals
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_recovery_approval_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_outbox_receipt_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_event zero_trust.outbox_events%ROWTYPE;
BEGIN
  SELECT * INTO v_event FROM zero_trust.outbox_events WHERE event_id = NEW.event_id FOR UPDATE;
  IF zero_trust.current_service_role() IS DISTINCT FROM 'OUTBOX_RECEIVER'
     OR zero_trust.current_workload_identity() IS DISTINCT FROM NEW.recipient_identity
     OR NOT FOUND OR v_event.status <> 'LEASED' OR v_event.lease_owner <> NEW.recipient_identity
     OR v_event.lease_expires_at <= clock_timestamp()
     OR v_event.payload_digest <> NEW.payload_digest THEN
    RAISE EXCEPTION 'ZERO outbox receipt must be submitted by the leased recipient' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_outbox_receipt_ingest
BEFORE INSERT ON zero_trust.outbox_receipts
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_outbox_receipt_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_audit_head_transition()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF NEW.singleton IS DISTINCT FROM OLD.singleton
     OR NEW.sequence_no <> OLD.sequence_no + 1
     OR NOT EXISTS (SELECT 1 FROM zero_trust.audit_events e
       WHERE e.sequence_no = NEW.sequence_no AND e.event_digest = NEW.event_digest) THEN
    RAISE EXCEPTION 'ZERO audit head must advance exactly to an appended audit event' USING ERRCODE = '55000';
  END IF;
  IF OLD.sequence_no = 0 AND NEW.initialized_at IS NULL THEN
    RAISE EXCEPTION 'ZERO audit genesis initialization timestamp is required' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_audit_head_transition
BEFORE UPDATE ON zero_trust.audit_head
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_audit_head_transition();

CREATE OR REPLACE FUNCTION zero_trust.guard_audit_event_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_head zero_trust.audit_head%ROWTYPE; v_expected BYTEA;
BEGIN
  IF zero_trust.current_workload_identity() IS DISTINCT FROM NEW.actor_identity
     OR zero_trust.current_service_role() NOT IN ('SECURITY_AUDITOR','RECOVERY_OPERATOR',
       'TRUST_POLICY_ADMIN','KMS_VERIFIER','OUTBOX_RECEIVER') THEN
    RAISE EXCEPTION 'ZERO audit actor must match the authenticated principal' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_head FROM zero_trust.audit_head WHERE singleton FOR UPDATE;
  IF NEW.sequence_no <> v_head.sequence_no + 1
     OR NEW.previous_event_digest IS DISTINCT FROM v_head.event_digest THEN
    RAISE EXCEPTION 'ZERO audit append does not extend the current head' USING ERRCODE = '23514';
  END IF;
  IF NEW.sequence_no = 1 THEN
    v_expected := NEW.payload_digest;
  ELSE
    v_expected := public.digest(convert_to('ZERO_AUDIT_V1', 'UTF8') || int8send(NEW.sequence_no)
      || v_head.event_digest || convert_to(NEW.event_id::text, 'UTF8')
      || convert_to(NEW.event_type, 'UTF8') || NEW.payload_digest, 'sha256');
  END IF;
  IF NEW.event_digest <> v_expected THEN
    RAISE EXCEPTION 'ZERO audit event digest is not canonical' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_audit_event_ingest
BEFORE INSERT ON zero_trust.audit_events
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_audit_event_insert();

REVOKE ALL ON FUNCTION zero_trust.guard_witness_vote_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_recovery_approval_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_outbox_receipt_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_audit_head_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_audit_event_insert() FROM PUBLIC;

CREATE OR REPLACE FUNCTION zero_trust.guard_recovery_case_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF zero_trust.current_service_role() IS DISTINCT FROM 'RECOVERY_OPERATOR'
     OR zero_trust.current_workload_identity() IS DISTINCT FROM NEW.requested_by
     OR NEW.status <> 'PENDING_APPROVAL' OR NEW.reconciled_at IS NOT NULL
     OR NEW.reconciled_by IS NOT NULL OR NEW.outcome_digest IS NOT NULL THEN
    RAISE EXCEPTION 'ZERO recovery case must be opened by its authenticated requester' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_recovery_case_ingest
BEFORE INSERT ON zero_trust.recovery_cases
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_recovery_case_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_receipt_verification_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF zero_trust.current_service_role() IS DISTINCT FROM 'RESULT_VERIFIER'
     OR zero_trust.current_workload_identity() IS DISTINCT FROM NEW.verifier_identity THEN
    RAISE EXCEPTION 'ZERO receipt verification must be recorded by the authenticated result verifier' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_receipt_verification_ingest
BEFORE INSERT ON zero_trust.receipt_verification_records
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_receipt_verification_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_outbox_receipt_verification_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF zero_trust.current_service_role() IS DISTINCT FROM 'RESULT_VERIFIER'
     OR zero_trust.current_workload_identity() IS DISTINCT FROM NEW.verifier_identity THEN
    RAISE EXCEPTION 'ZERO outbox receipt verification must be recorded by the authenticated verifier' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_outbox_receipt_verification_ingest
BEFORE INSERT ON zero_trust.outbox_receipt_verifications
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_outbox_receipt_verification_insert();

REVOKE ALL ON FUNCTION zero_trust.guard_recovery_case_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_receipt_verification_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_outbox_receipt_verification_insert() FROM PUBLIC;

REVOKE ALL ON FUNCTION zero_trust.reject_immutable_trust_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_outbox_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_witness_vote_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_recovery_approval_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_witness_member_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_witness_set_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_recovery_case_transition() FROM PUBLIC;

CREATE OR REPLACE FUNCTION zero_trust.guard_witness_set_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF zero_trust.current_service_role() IS DISTINCT FROM 'TRUST_POLICY_ADMIN'
     OR zero_trust.current_workload_identity() IS DISTINCT FROM NEW.created_by
     OR NEW.status <> 'PENDING' OR NEW.activated_at IS NOT NULL THEN
    RAISE EXCEPTION 'ZERO witness set must be created by the authenticated policy administrator' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_witness_set_ingest
BEFORE INSERT ON zero_trust.witness_sets
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_witness_set_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_outbox_event_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF zero_trust.current_service_role() NOT IN ('KMS_VERIFIER','RECOVERY_OPERATOR',
      'TRUST_POLICY_ADMIN','SECURITY_AUDITOR')
     OR zero_trust.current_workload_identity() IS NULL
     OR NEW.payload_digest <> public.digest(NEW.payload, 'sha256')
     OR NEW.status <> 'PENDING' OR NEW.attempt_count <> 0
     OR NEW.lease_owner IS NOT NULL OR NEW.lease_expires_at IS NOT NULL
     OR NEW.acknowledged_at IS NOT NULL THEN
    RAISE EXCEPTION 'ZERO outbox event must be enqueued with canonical payload digest and initial state' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_outbox_event_ingest
BEFORE INSERT ON zero_trust.outbox_events
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_outbox_event_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_global_fork_fence_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF zero_trust.current_service_role() NOT IN ('TRUST_POLICY_ADMIN','SECURITY_AUDITOR')
     OR zero_trust.current_workload_identity() IS NULL
     OR NEW.fence_epoch <> 0 OR NEW.status <> 'OPEN' OR NEW.reason_code IS NOT NULL THEN
    RAISE EXCEPTION 'ZERO global fork fence genesis is invalid or unauthorized' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_global_fork_fence_genesis
BEFORE INSERT ON zero_trust.global_fork_fence
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_global_fork_fence_insert();

CREATE OR REPLACE FUNCTION zero_trust.guard_global_fork_fence_transition()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_role TEXT;
BEGIN
  v_role := zero_trust.current_service_role();
  IF NEW.singleton IS DISTINCT FROM OLD.singleton THEN
    RAISE EXCEPTION 'ZERO fork fence singleton identity is immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'OPEN' AND NEW.status = 'FENCED' THEN
    IF NEW.fence_epoch <> OLD.fence_epoch OR NEW.chain_digest <> OLD.chain_digest
       OR NEW.reason_code <> 'EXPECTED_HEAD_MISMATCH'
       OR v_role NOT IN ('TRUST_POLICY_ADMIN','SECURITY_AUDITOR') THEN
      RAISE EXCEPTION 'ZERO fork fence can only close on exact expected-head mismatch' USING ERRCODE = '55000';
    END IF;
  ELSIF OLD.status = 'OPEN' AND NEW.status = 'OPEN' THEN
    IF NEW.fence_epoch <> OLD.fence_epoch + 1 OR NEW.chain_digest = OLD.chain_digest
       OR NEW.reason_code IS NOT NULL
       OR v_role NOT IN ('TRUST_POLICY_ADMIN','SECURITY_AUDITOR') THEN
      RAISE EXCEPTION 'ZERO fork fence advance must be monotonic and administrator-authorized' USING ERRCODE = '55000';
    END IF;
  ELSIF OLD.status = 'FENCED' AND NEW.status = 'OPEN' THEN
    IF NEW.fence_epoch <> OLD.fence_epoch + 1 OR NEW.chain_digest = OLD.chain_digest
       OR NEW.reason_code IS NOT NULL OR v_role IS DISTINCT FROM 'RECOVERY_OPERATOR' THEN
      RAISE EXCEPTION 'ZERO fork fence reopening requires monotonic recovery reconciliation' USING ERRCODE = '55000';
    END IF;
  ELSE
    RAISE EXCEPTION 'ZERO invalid global fork fence transition' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_global_fork_fence_transition
BEFORE UPDATE ON zero_trust.global_fork_fence
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_global_fork_fence_transition();

CREATE OR REPLACE FUNCTION zero_trust.guard_fork_fence_event_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE v_fence zero_trust.global_fork_fence%ROWTYPE;
BEGIN
  SELECT * INTO v_fence FROM zero_trust.global_fork_fence WHERE singleton FOR SHARE;
  IF zero_trust.current_workload_identity() IS DISTINCT FROM NEW.actor_identity OR NOT FOUND
     OR (NEW.outcome = 'ADVANCED' AND
       (v_fence.status <> 'OPEN' OR v_fence.fence_epoch <> NEW.resulting_epoch
        OR v_fence.chain_digest <> NEW.observed_digest OR NEW.resulting_epoch <> NEW.observed_epoch + 1))
     OR (NEW.outcome = 'FORK_DETECTED' AND
       (v_fence.status <> 'FENCED' OR v_fence.fence_epoch <> NEW.resulting_epoch
        OR v_fence.chain_digest <> NEW.observed_digest))
     OR (NEW.outcome = 'RECOVERY_CLEARED' AND
       (v_fence.status <> 'OPEN' OR v_fence.fence_epoch <> NEW.resulting_epoch
        OR v_fence.chain_digest <> NEW.observed_digest OR NEW.resulting_epoch <> NEW.observed_epoch + 1)) THEN
    RAISE EXCEPTION 'ZERO fork fence event does not match authenticated resulting global state' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER zero_trust_fork_fence_event_ingest
BEFORE INSERT ON zero_trust.fork_fence_events
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_fork_fence_event_insert();

REVOKE ALL ON FUNCTION zero_trust.guard_witness_set_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_outbox_event_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_global_fork_fence_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_global_fork_fence_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_fork_fence_event_insert() FROM PUBLIC;
