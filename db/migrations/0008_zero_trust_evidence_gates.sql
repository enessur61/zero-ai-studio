-- ZERO Trust controlled Evidence/Gate/Conflict ingestion and finalization, migration 8.
-- External result verification remains a separate trust domain; SQL binds its attestation record.

CREATE TABLE zero_trust.evidence_verification_records (
  evidence_id UUID PRIMARY KEY REFERENCES zero_trust.evidence_register(evidence_id) ON DELETE RESTRICT,
  content_digest BYTEA NOT NULL CHECK (octet_length(content_digest) = 32),
  verifier_identity TEXT NOT NULL CHECK (length(verifier_identity) BETWEEN 1 AND 512),
  attestation_digest BYTEA NOT NULL CHECK (octet_length(attestation_digest) = 32),
  outcome TEXT NOT NULL CHECK (outcome IN ('VERIFIED', 'REJECTED')),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (evidence_id, content_digest)
);

CREATE OR REPLACE FUNCTION zero_trust.start_verification_job(p_job_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_job zero_trust.verification_jobs%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF p_job_id IS NULL OR v_identity IS NULL OR v_role <> 'EVALUATOR_WORKLOAD' THEN
    RAISE EXCEPTION 'ZERO evaluator workload role required' USING ERRCODE = '42501';
  END IF;
  SELECT j.* INTO v_job
  FROM zero_trust.verification_jobs AS j
  WHERE j.job_id = p_job_id
  FOR UPDATE;
  IF NOT FOUND OR v_job.workload_identity <> v_identity THEN
    RAISE EXCEPTION 'ZERO verification job not found for workload' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.status = 'RUNNING' THEN
    RETURN v_job.status;
  END IF;
  IF v_job.status <> 'QUEUED' THEN
    RAISE EXCEPTION 'ZERO job cannot start from state %', v_job.status USING ERRCODE = '55000';
  END IF;
  UPDATE zero_trust.verification_jobs
  SET status = 'RUNNING', started_at = clock_timestamp()
  WHERE job_id = p_job_id AND status = 'QUEUED';
  RETURN 'RUNNING';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.register_evidence(
  p_evidence_id UUID,
  p_job_id UUID,
  p_evidence_type TEXT,
  p_content_digest BYTEA,
  p_source_identity TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_job zero_trust.verification_jobs%ROWTYPE;
  v_existing zero_trust.evidence_register%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'EVALUATOR_WORKLOAD' THEN
    RAISE EXCEPTION 'ZERO evidence ingest requires evaluator workload role' USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL OR p_evidence_id IS NULL OR p_evidence_type IS NULL OR length(p_evidence_type) NOT BETWEEN 1 AND 128
     OR p_content_digest IS NULL OR octet_length(p_content_digest) <> 32
     OR p_source_identity IS NULL OR length(p_source_identity) NOT BETWEEN 1 AND 512 THEN
    RAISE EXCEPTION 'ZERO evidence request is malformed' USING ERRCODE = '22023';
  END IF;

  SELECT j.* INTO v_job
  FROM zero_trust.verification_jobs AS j
  WHERE j.job_id = p_job_id
  FOR UPDATE;
  IF NOT FOUND OR v_job.workload_identity <> v_identity OR v_job.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'ZERO evidence can only be attached to a running owned job'
      USING ERRCODE = '55000';
  END IF;

  SELECT e.* INTO v_existing
  FROM zero_trust.evidence_register AS e
  WHERE e.evidence_id = p_evidence_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.job_id = p_job_id
       AND v_existing.verification_id = v_job.verification_id
       AND v_existing.policy_id = v_job.policy_id
       AND v_existing.policy_epoch = v_job.policy_epoch
       AND v_existing.policy_digest = v_job.policy_digest
       AND v_existing.evidence_type = p_evidence_type
       AND v_existing.content_digest = p_content_digest
       AND v_existing.source_identity = p_source_identity THEN
      RETURN p_evidence_id;
    END IF;
    RAISE EXCEPTION 'ZERO evidence ID was reused with different binding or content'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO zero_trust.evidence_register (
    evidence_id, verification_id, job_id, policy_id, policy_epoch, policy_digest,
    content_digest, evidence_type, source_identity, verification_status
  ) VALUES (
    p_evidence_id, v_job.verification_id, v_job.job_id, v_job.policy_id, v_job.policy_epoch,
    v_job.policy_digest, p_content_digest, p_evidence_type, p_source_identity, 'PENDING'
  );
  RETURN p_evidence_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.record_evidence_verification(
  p_evidence_id UUID,
  p_content_digest BYTEA,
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
  v_evidence zero_trust.evidence_register%ROWTYPE;
  v_existing zero_trust.evidence_verification_records%ROWTYPE;
  v_outcome TEXT;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'RESULT_VERIFIER' THEN
    RAISE EXCEPTION 'ZERO independent result verifier role required' USING ERRCODE = '42501';
  END IF;
  IF p_evidence_id IS NULL OR p_verified IS NULL
     OR p_content_digest IS NULL OR octet_length(p_content_digest) <> 32
     OR p_attestation_digest IS NULL OR octet_length(p_attestation_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO evidence verification digest is malformed' USING ERRCODE = '22023';
  END IF;
  v_outcome := CASE WHEN p_verified THEN 'VERIFIED' ELSE 'REJECTED' END;

  SELECT e.* INTO v_evidence
  FROM zero_trust.evidence_register AS e
  WHERE e.evidence_id = p_evidence_id
  FOR UPDATE;
  IF NOT FOUND OR v_evidence.content_digest <> p_content_digest THEN
    RAISE EXCEPTION 'ZERO evidence not found or digest mismatch' USING ERRCODE = '23514';
  END IF;

  SELECT r.* INTO v_existing
  FROM zero_trust.evidence_verification_records AS r
  WHERE r.evidence_id = p_evidence_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.content_digest = p_content_digest
       AND v_existing.verifier_identity = v_identity
       AND v_existing.attestation_digest = p_attestation_digest
       AND v_existing.outcome = v_outcome THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'ZERO evidence verification is terminal and cannot be replaced'
      USING ERRCODE = '55000';
  END IF;
  IF v_evidence.verification_status <> 'PENDING' THEN
    RAISE EXCEPTION 'ZERO evidence is already in a terminal verification state'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO zero_trust.evidence_verification_records (
    evidence_id, content_digest, verifier_identity, attestation_digest, outcome
  ) VALUES (
    p_evidence_id, p_content_digest, v_identity, p_attestation_digest, v_outcome
  );
  UPDATE zero_trust.evidence_register
  SET verification_status = v_outcome,
      verifier_identity = v_identity,
      verified_at = CASE WHEN p_verified THEN clock_timestamp() ELSE NULL END
  WHERE evidence_id = p_evidence_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.record_gate_result(
  p_job_id UUID,
  p_gate_id TEXT,
  p_status TEXT,
  p_evidence_id UUID,
  p_evidence_digest BYTEA,
  p_result_digest BYTEA
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_job zero_trust.verification_jobs%ROWTYPE;
  v_evidence zero_trust.evidence_register%ROWTYPE;
  v_existing zero_trust.gate_results%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'EVALUATOR_WORKLOAD' THEN
    RAISE EXCEPTION 'ZERO gate ingest requires evaluator workload role' USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL OR p_gate_id IS NULL OR p_status IS NULL
     OR p_gate_id NOT IN ('G1','G2','G3','G4','G5','G6','G7','G8')
     OR p_status NOT IN ('PASS', 'FAIL', 'UNKNOWN')
     OR (p_evidence_digest IS NOT NULL AND octet_length(p_evidence_digest) <> 32)
     OR (p_result_digest IS NOT NULL AND octet_length(p_result_digest) <> 32)
     OR ((p_evidence_id IS NULL) <> (p_evidence_digest IS NULL)) THEN
    RAISE EXCEPTION 'ZERO gate result is malformed' USING ERRCODE = '22023';
  END IF;
  IF p_status = 'PASS' AND (p_evidence_id IS NULL OR p_result_digest IS NULL) THEN
    RAISE EXCEPTION 'ZERO PASS gate requires verified evidence and a result digest'
      USING ERRCODE = '23514';
  END IF;

  SELECT j.* INTO v_job
  FROM zero_trust.verification_jobs AS j
  WHERE j.job_id = p_job_id
  FOR UPDATE;
  IF NOT FOUND OR v_job.workload_identity <> v_identity OR v_job.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'ZERO gate can only be recorded for a running owned job'
      USING ERRCODE = '55000';
  END IF;

  IF p_evidence_id IS NOT NULL THEN
    SELECT e.* INTO v_evidence
    FROM zero_trust.evidence_register AS e
    WHERE e.evidence_id = p_evidence_id
    FOR SHARE;
    IF NOT FOUND OR v_evidence.job_id <> v_job.job_id
       OR v_evidence.verification_id <> v_job.verification_id
       OR v_evidence.policy_id <> v_job.policy_id
       OR v_evidence.policy_epoch <> v_job.policy_epoch
       OR v_evidence.policy_digest <> v_job.policy_digest
       OR v_evidence.content_digest <> p_evidence_digest THEN
      RAISE EXCEPTION 'ZERO gate evidence does not match the owning job/policy binding'
        USING ERRCODE = '23514';
    END IF;
    IF p_status = 'PASS' AND v_evidence.verification_status <> 'VERIFIED' THEN
      RAISE EXCEPTION 'ZERO PASS gate evidence has not passed independent verification'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  SELECT g.* INTO v_existing
  FROM zero_trust.gate_results AS g
  WHERE g.job_id = p_job_id AND g.gate_id = p_gate_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.status = p_status
       AND v_existing.evidence_id IS NOT DISTINCT FROM p_evidence_id
       AND v_existing.evidence_content_digest IS NOT DISTINCT FROM p_evidence_digest
       AND v_existing.result_digest IS NOT DISTINCT FROM p_result_digest
       AND v_existing.evaluator_identity = v_identity THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'ZERO gate result is immutable and already has another value'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO zero_trust.gate_results (
    job_id, verification_id, policy_id, policy_epoch, policy_digest, gate_id, status,
    evidence_id, evidence_content_digest, evaluator_identity, result_digest, evaluated_at
  ) VALUES (
    v_job.job_id, v_job.verification_id, v_job.policy_id, v_job.policy_epoch, v_job.policy_digest,
    p_gate_id, p_status, p_evidence_id, p_evidence_digest, v_identity, p_result_digest, clock_timestamp()
  );
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.open_conflict(
  p_conflict_id UUID,
  p_job_id UUID,
  p_conflict_type TEXT,
  p_details_digest BYTEA,
  p_evidence_id UUID,
  p_evidence_digest BYTEA
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_job zero_trust.verification_jobs%ROWTYPE;
  v_evidence zero_trust.evidence_register%ROWTYPE;
  v_existing zero_trust.conflicts%ROWTYPE;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'EVALUATOR_WORKLOAD' THEN
    RAISE EXCEPTION 'ZERO conflict ingest requires evaluator workload role' USING ERRCODE = '42501';
  END IF;
  IF p_conflict_id IS NULL OR p_job_id IS NULL OR p_conflict_type IS NULL OR length(p_conflict_type) NOT BETWEEN 1 AND 128
     OR p_details_digest IS NULL OR octet_length(p_details_digest) <> 32
     OR ((p_evidence_id IS NULL) <> (p_evidence_digest IS NULL))
     OR (p_evidence_digest IS NOT NULL AND octet_length(p_evidence_digest) <> 32) THEN
    RAISE EXCEPTION 'ZERO conflict request is malformed' USING ERRCODE = '22023';
  END IF;
  SELECT j.* INTO v_job
  FROM zero_trust.verification_jobs AS j
  WHERE j.job_id = p_job_id
  FOR UPDATE;
  IF NOT FOUND OR v_job.workload_identity <> v_identity OR v_job.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'ZERO conflict can only be opened for a running owned job'
      USING ERRCODE = '55000';
  END IF;
  IF p_evidence_id IS NOT NULL THEN
    SELECT e.* INTO v_evidence FROM zero_trust.evidence_register AS e
    WHERE e.evidence_id = p_evidence_id FOR SHARE;
    IF NOT FOUND OR v_evidence.job_id <> v_job.job_id
       OR v_evidence.verification_id <> v_job.verification_id
       OR v_evidence.policy_id <> v_job.policy_id
       OR v_evidence.policy_epoch <> v_job.policy_epoch
       OR v_evidence.policy_digest <> v_job.policy_digest
       OR v_evidence.content_digest <> p_evidence_digest THEN
      RAISE EXCEPTION 'ZERO conflict evidence binding mismatch' USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT c.* INTO v_existing
  FROM zero_trust.conflicts AS c
  WHERE c.conflict_id = p_conflict_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.job_id = v_job.job_id
       AND v_existing.conflict_type = p_conflict_type
       AND v_existing.details_digest = p_details_digest
       AND v_existing.evidence_id IS NOT DISTINCT FROM p_evidence_id
       AND v_existing.evidence_content_digest IS NOT DISTINCT FROM p_evidence_digest THEN
      RETURN p_conflict_id;
    END IF;
    RAISE EXCEPTION 'ZERO conflict ID was reused with different data' USING ERRCODE = '23505';
  END IF;

  INSERT INTO zero_trust.conflicts (
    conflict_id, job_id, verification_id, policy_id, policy_epoch, policy_digest,
    conflict_type, status, evidence_id, evidence_content_digest, details_digest
  ) VALUES (
    p_conflict_id, v_job.job_id, v_job.verification_id, v_job.policy_id, v_job.policy_epoch,
    v_job.policy_digest, p_conflict_type, 'OPEN', p_evidence_id, p_evidence_digest, p_details_digest
  );
  RETURN p_conflict_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.resolve_conflict(
  p_conflict_id UUID,
  p_resolution TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_conflict zero_trust.conflicts%ROWTYPE;
  v_job_status TEXT;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'EVALUATION_OPERATOR' THEN
    RAISE EXCEPTION 'ZERO conflict resolver role required' USING ERRCODE = '42501';
  END IF;
  IF p_conflict_id IS NULL OR p_resolution IS NULL OR p_resolution NOT IN ('RESOLVED', 'REJECTED') THEN
    RAISE EXCEPTION 'ZERO conflict resolution must be RESOLVED or REJECTED' USING ERRCODE = '22023';
  END IF;
  SELECT j.status INTO v_job_status
  FROM zero_trust.verification_jobs AS j
  WHERE j.job_id = (
    SELECT c.job_id FROM zero_trust.conflicts AS c WHERE c.conflict_id = p_conflict_id
  )
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO conflict or owning job not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_job_status <> 'RUNNING' THEN
    RAISE EXCEPTION 'ZERO conflict can only be resolved before evaluation finalization'
      USING ERRCODE = '55000';
  END IF;
  SELECT c.* INTO v_conflict
  FROM zero_trust.conflicts AS c
  WHERE c.conflict_id = p_conflict_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO conflict not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_conflict.status <> 'OPEN' THEN
    IF v_conflict.status = p_resolution AND v_conflict.resolver_identity = v_identity THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'ZERO conflict is already terminal' USING ERRCODE = '55000';
  END IF;
  UPDATE zero_trust.conflicts
  SET status = p_resolution, resolved_at = clock_timestamp(), resolver_identity = v_identity
  WHERE conflict_id = p_conflict_id;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.finalize_evaluation(
  p_job_id UUID,
  p_canonical_result BYTEA,
  p_result_digest BYTEA
)
RETURNS TABLE (decision TEXT, result_digest BYTEA)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_identity TEXT;
  v_role TEXT;
  v_job zero_trust.verification_jobs%ROWTYPE;
  v_existing zero_trust.evaluation_results%ROWTYPE;
  v_result_json JSONB;
  v_gate_json JSONB;
  v_conflict_json JSONB;
  v_gate_count INTEGER;
  v_fail_count INTEGER;
  v_unknown_count INTEGER;
  v_open_conflict_count INTEGER;
  v_unverified_pass_count INTEGER;
  v_decision TEXT;
BEGIN
  v_identity := zero_trust.current_workload_identity();
  v_role := zero_trust.current_service_role();
  IF v_identity IS NULL OR v_role <> 'EVALUATION_OPERATOR' THEN
    RAISE EXCEPTION 'ZERO evaluation finalizer role required' USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL OR p_canonical_result IS NULL OR octet_length(p_canonical_result) NOT BETWEEN 1 AND 2097152
     OR p_result_digest IS NULL OR octet_length(p_result_digest) <> 32
     OR public.digest(p_canonical_result, 'sha256') <> p_result_digest THEN
    RAISE EXCEPTION 'ZERO evaluation result bytes/digest mismatch' USING ERRCODE = '23514';
  END IF;

  SELECT j.* INTO v_job
  FROM zero_trust.verification_jobs AS j
  WHERE j.job_id = p_job_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ZERO evaluation job not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT e.* INTO v_existing
  FROM zero_trust.evaluation_results AS e
  WHERE e.job_id = p_job_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.result_digest = p_result_digest
       AND v_existing.canonical_result = p_canonical_result THEN
      RETURN QUERY SELECT v_existing.decision, v_existing.result_digest;
      RETURN;
    END IF;
    RAISE EXCEPTION 'ZERO evaluation result is already finalized with different bytes'
      USING ERRCODE = '23505';
  END IF;
  IF v_job.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'ZERO evaluation job must be RUNNING before finalization'
      USING ERRCODE = '55000';
  END IF;

  SELECT count(*)::INTEGER,
         count(*) FILTER (WHERE g.status = 'FAIL')::INTEGER,
         count(*) FILTER (WHERE g.status = 'UNKNOWN')::INTEGER
  INTO v_gate_count, v_fail_count, v_unknown_count
  FROM zero_trust.gate_results AS g
  WHERE g.job_id = p_job_id;
  IF v_gate_count <> 8 THEN
    RAISE EXCEPTION 'ZERO evaluation requires exactly eight distinct gate results; found %', v_gate_count
      USING ERRCODE = '55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM zero_trust.gate_results AS g
    WHERE g.job_id = p_job_id AND g.status = 'PENDING'
  ) THEN
    RAISE EXCEPTION 'ZERO evaluation cannot finalize while a gate is PENDING'
      USING ERRCODE = '55000';
  END IF;

  SELECT count(*)::INTEGER INTO v_unverified_pass_count
  FROM zero_trust.gate_results AS g
  LEFT JOIN zero_trust.evidence_register AS e
    ON e.evidence_id = g.evidence_id
   AND e.verification_id = g.verification_id
   AND e.job_id = g.job_id
   AND e.policy_id = g.policy_id
   AND e.policy_epoch = g.policy_epoch
   AND e.policy_digest = g.policy_digest
   AND e.content_digest = g.evidence_content_digest
  WHERE g.job_id = p_job_id
    AND g.status = 'PASS'
    AND (e.evidence_id IS NULL OR e.verification_status <> 'VERIFIED');
  IF v_unverified_pass_count <> 0 THEN
    RAISE EXCEPTION 'ZERO evaluation contains PASS gates without independently verified evidence'
      USING ERRCODE = '55000';
  END IF;

  SELECT count(*) FILTER (WHERE c.status = 'OPEN')::INTEGER
  INTO v_open_conflict_count
  FROM zero_trust.conflicts AS c
  WHERE c.job_id = p_job_id;

  IF v_fail_count > 0 THEN
    v_decision := 'REJECTED';
  ELSIF v_unknown_count > 0 OR v_open_conflict_count > 0 THEN
    v_decision := 'POLICY_HOLD';
  ELSE
    v_decision := 'ACCEPTED';
  END IF;

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object(
      'gate_id', g.gate_id,
      'status', g.status,
      'evidence_id', g.evidence_id,
      'evidence_digest', CASE WHEN g.evidence_content_digest IS NULL THEN NULL ELSE encode(g.evidence_content_digest, 'hex') END,
      'result_digest', CASE WHEN g.result_digest IS NULL THEN NULL ELSE encode(g.result_digest, 'hex') END
    ) ORDER BY g.gate_id),
    '[]'::jsonb
  ) INTO v_gate_json
  FROM zero_trust.gate_results AS g
  WHERE g.job_id = p_job_id;

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object(
      'conflict_id', c.conflict_id,
      'type', c.conflict_type,
      'status', c.status,
      'details_digest', encode(c.details_digest, 'hex'),
      'evidence_id', c.evidence_id,
      'evidence_digest', CASE WHEN c.evidence_content_digest IS NULL THEN NULL ELSE encode(c.evidence_content_digest, 'hex') END
    ) ORDER BY c.conflict_id),
    '[]'::jsonb
  ) INTO v_conflict_json
  FROM zero_trust.conflicts AS c
  WHERE c.job_id = p_job_id;

  BEGIN
    v_result_json := convert_from(p_canonical_result, 'UTF8')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'ZERO canonical evaluation result is not valid UTF-8 JSON'
      USING ERRCODE = '22023';
  END;
  IF jsonb_typeof(v_result_json) <> 'object'
     OR v_result_json->>'job_id' IS DISTINCT FROM v_job.job_id::TEXT
     OR v_result_json->>'verification_id' IS DISTINCT FROM v_job.verification_id::TEXT
     OR v_result_json->>'policy_id' IS DISTINCT FROM v_job.policy_id::TEXT
     OR v_result_json->>'policy_epoch' IS DISTINCT FROM v_job.policy_epoch::TEXT
     OR v_result_json->>'policy_digest' IS DISTINCT FROM encode(v_job.policy_digest, 'hex')
     OR v_result_json->>'input_digest' IS DISTINCT FROM encode(v_job.input_digest, 'hex')
     OR v_result_json->>'decision' IS DISTINCT FROM v_decision
     OR v_result_json->'gates' IS DISTINCT FROM v_gate_json
     OR v_result_json->'conflicts' IS DISTINCT FROM v_conflict_json THEN
    RAISE EXCEPTION 'ZERO canonical result does not bind the exact gates, conflicts, job, policy and computed decision'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO zero_trust.evaluation_results (
    job_id, verification_id, policy_id, policy_epoch, policy_digest,
    decision, result_digest, canonical_result
  ) VALUES (
    v_job.job_id, v_job.verification_id, v_job.policy_id, v_job.policy_epoch,
    v_job.policy_digest, v_decision, p_result_digest, p_canonical_result
  );

  UPDATE zero_trust.verification_jobs
  SET status = 'EVALUATED', completed_at = clock_timestamp()
  WHERE job_id = p_job_id AND status = 'RUNNING';

  RETURN QUERY SELECT v_decision, p_result_digest;
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.guard_evidence_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF (to_jsonb(NEW) - 'verification_status' - 'verifier_identity' - 'verified_at')
     <> (to_jsonb(OLD) - 'verification_status' - 'verifier_identity' - 'verified_at') THEN
    RAISE EXCEPTION 'ZERO evidence binding/content is immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.verification_status = 'PENDING'
     AND NEW.verification_status IN ('VERIFIED', 'REJECTED')
     AND NEW.verifier_identity IS NOT NULL
     AND ((NEW.verification_status = 'VERIFIED' AND NEW.verified_at IS NOT NULL)
       OR (NEW.verification_status = 'REJECTED' AND NEW.verified_at IS NULL)) THEN
    RETURN NEW;
  END IF;
  IF OLD.verification_status = NEW.verification_status
     AND OLD.verifier_identity IS NOT DISTINCT FROM NEW.verifier_identity
     AND OLD.verified_at IS NOT DISTINCT FROM NEW.verified_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ZERO invalid evidence verification transition' USING ERRCODE = '55000';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.guard_conflict_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF (to_jsonb(NEW) - 'status' - 'resolved_at' - 'resolver_identity')
     <> (to_jsonb(OLD) - 'status' - 'resolved_at' - 'resolver_identity') THEN
    RAISE EXCEPTION 'ZERO conflict binding/details are immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'OPEN' AND NEW.status IN ('RESOLVED', 'REJECTED')
     AND NEW.resolved_at IS NOT NULL AND NEW.resolver_identity IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = NEW.status
     AND OLD.resolved_at IS NOT DISTINCT FROM NEW.resolved_at
     AND OLD.resolver_identity IS NOT DISTINCT FROM NEW.resolver_identity THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ZERO invalid conflict state transition' USING ERRCODE = '55000';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.guard_verification_job_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  IF (to_jsonb(NEW) - 'status' - 'started_at' - 'completed_at')
     <> (to_jsonb(OLD) - 'status' - 'started_at' - 'completed_at') THEN
    RAISE EXCEPTION 'ZERO verification job binding is immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'QUEUED' AND NEW.status = 'RUNNING'
     AND OLD.started_at IS NULL AND NEW.started_at IS NOT NULL AND NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'RUNNING' AND NEW.status IN ('EVALUATED', 'FAILED')
     AND OLD.started_at IS NOT NULL AND NEW.started_at = OLD.started_at
     AND NEW.completed_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'RUNNING' AND NEW.status = 'RECOVERY_REQUIRED'
     AND OLD.started_at IS NOT NULL AND NEW.started_at = OLD.started_at
     AND NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.status = NEW.status
     AND OLD.started_at IS NOT DISTINCT FROM NEW.started_at
     AND OLD.completed_at IS NOT DISTINCT FROM NEW.completed_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ZERO invalid verification job transition: % -> %', OLD.status, NEW.status
    USING ERRCODE = '55000';
END
$function$;

CREATE OR REPLACE FUNCTION zero_trust.reject_immutable_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
BEGIN
  RAISE EXCEPTION 'ZERO table % is append-only/immutable', TG_TABLE_NAME USING ERRCODE = '55000';
END
$function$;

CREATE TRIGGER zero_trust_verification_jobs_transition
BEFORE UPDATE ON zero_trust.verification_jobs
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_verification_job_transition();

CREATE TRIGGER zero_trust_evidence_transition
BEFORE UPDATE ON zero_trust.evidence_register
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_evidence_transition();

CREATE TRIGGER zero_trust_conflicts_transition
BEFORE UPDATE ON zero_trust.conflicts
FOR EACH ROW EXECUTE FUNCTION zero_trust.guard_conflict_transition();

CREATE TRIGGER zero_trust_gate_results_immutable
BEFORE UPDATE OR DELETE ON zero_trust.gate_results
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_mutation();

CREATE TRIGGER zero_trust_evaluation_results_immutable
BEFORE UPDATE OR DELETE ON zero_trust.evaluation_results
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_mutation();

CREATE TRIGGER zero_trust_evidence_verifications_immutable
BEFORE UPDATE OR DELETE ON zero_trust.evidence_verification_records
FOR EACH ROW EXECUTE FUNCTION zero_trust.reject_immutable_mutation();

REVOKE ALL ON FUNCTION zero_trust.start_verification_job(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.register_evidence(UUID, UUID, TEXT, BYTEA, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.record_evidence_verification(UUID, BYTEA, BYTEA, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.record_gate_result(UUID, TEXT, TEXT, UUID, BYTEA, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.open_conflict(UUID, UUID, TEXT, BYTEA, UUID, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.resolve_conflict(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.finalize_evaluation(UUID, BYTEA, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_evidence_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_conflict_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.guard_verification_job_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION zero_trust.reject_immutable_mutation() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION zero_trust.start_verification_job(UUID) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.register_evidence(UUID, UUID, TEXT, BYTEA, TEXT) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.record_evidence_verification(UUID, BYTEA, BYTEA, BOOLEAN) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.record_gate_result(UUID, TEXT, TEXT, UUID, BYTEA, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.open_conflict(UUID, UUID, TEXT, BYTEA, UUID, BYTEA) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.resolve_conflict(UUID, TEXT) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION zero_trust.finalize_evaluation(UUID, BYTEA, BYTEA) TO CURRENT_USER;
