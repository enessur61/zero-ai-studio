-- ZERO Trust nullable evidence-binding correction, migration 9.
-- Owning job/policy columns remain NOT NULL. Only the complete evidence reference is nullable.

DO $drop_old_evidence_fks$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'zero_trust.gate_results'::regclass
      AND confrelid = 'zero_trust.evidence_register'::regclass
      AND contype = 'f'
  LOOP
    EXECUTE format('ALTER TABLE zero_trust.gate_results DROP CONSTRAINT %I', v_constraint.conname);
  END LOOP;
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'zero_trust.conflicts'::regclass
      AND confrelid = 'zero_trust.evidence_register'::regclass
      AND contype = 'f'
  LOOP
    EXECUTE format('ALTER TABLE zero_trust.conflicts DROP CONSTRAINT %I', v_constraint.conname);
  END LOOP;
END
$drop_old_evidence_fks$;

ALTER TABLE zero_trust.gate_results
  ADD COLUMN evidence_verification_id UUID,
  ADD COLUMN evidence_job_id UUID,
  ADD COLUMN evidence_policy_id UUID,
  ADD COLUMN evidence_policy_epoch BIGINT,
  ADD COLUMN evidence_policy_digest BYTEA;

ALTER TABLE zero_trust.conflicts
  ADD COLUMN evidence_verification_id UUID,
  ADD COLUMN evidence_job_id UUID,
  ADD COLUMN evidence_policy_id UUID,
  ADD COLUMN evidence_policy_epoch BIGINT,
  ADD COLUMN evidence_policy_digest BYTEA;

ALTER TABLE zero_trust.gate_results DISABLE TRIGGER zero_trust_gate_results_immutable;
ALTER TABLE zero_trust.conflicts DISABLE TRIGGER zero_trust_conflicts_transition;

UPDATE zero_trust.gate_results AS g
SET evidence_verification_id = e.verification_id,
    evidence_job_id = e.job_id,
    evidence_policy_id = e.policy_id,
    evidence_policy_epoch = e.policy_epoch,
    evidence_policy_digest = e.policy_digest
FROM zero_trust.evidence_register AS e
WHERE g.evidence_id = e.evidence_id
  AND g.evidence_content_digest = e.content_digest;

UPDATE zero_trust.conflicts AS c
SET evidence_verification_id = e.verification_id,
    evidence_job_id = e.job_id,
    evidence_policy_id = e.policy_id,
    evidence_policy_epoch = e.policy_epoch,
    evidence_policy_digest = e.policy_digest
FROM zero_trust.evidence_register AS e
WHERE c.evidence_id = e.evidence_id
  AND c.evidence_content_digest = e.content_digest;

ALTER TABLE zero_trust.gate_results ENABLE TRIGGER zero_trust_gate_results_immutable;
ALTER TABLE zero_trust.conflicts ENABLE TRIGGER zero_trust_conflicts_transition;

ALTER TABLE zero_trust.gate_results
  ADD CONSTRAINT gate_results_evidence_binding_all_or_none_ck
  CHECK (
    (evidence_id IS NULL AND evidence_verification_id IS NULL AND evidence_job_id IS NULL
      AND evidence_policy_id IS NULL AND evidence_policy_epoch IS NULL
      AND evidence_policy_digest IS NULL AND evidence_content_digest IS NULL)
    OR
    (evidence_id IS NOT NULL AND evidence_verification_id IS NOT NULL AND evidence_job_id IS NOT NULL
      AND evidence_policy_id IS NOT NULL AND evidence_policy_epoch IS NOT NULL
      AND evidence_policy_digest IS NOT NULL AND evidence_content_digest IS NOT NULL)
  ),
  ADD CONSTRAINT gate_results_optional_evidence_fk
  FOREIGN KEY (
    evidence_id, evidence_verification_id, evidence_job_id, evidence_policy_id,
    evidence_policy_epoch, evidence_policy_digest, evidence_content_digest
  )
  REFERENCES zero_trust.evidence_register (
    evidence_id, verification_id, job_id, policy_id, policy_epoch, policy_digest, content_digest
  )
  MATCH FULL ON DELETE RESTRICT;

ALTER TABLE zero_trust.conflicts
  ADD CONSTRAINT conflicts_evidence_binding_all_or_none_ck
  CHECK (
    (evidence_id IS NULL AND evidence_verification_id IS NULL AND evidence_job_id IS NULL
      AND evidence_policy_id IS NULL AND evidence_policy_epoch IS NULL
      AND evidence_policy_digest IS NULL AND evidence_content_digest IS NULL)
    OR
    (evidence_id IS NOT NULL AND evidence_verification_id IS NOT NULL AND evidence_job_id IS NOT NULL
      AND evidence_policy_id IS NOT NULL AND evidence_policy_epoch IS NOT NULL
      AND evidence_policy_digest IS NOT NULL AND evidence_content_digest IS NOT NULL)
  ),
  ADD CONSTRAINT conflicts_optional_evidence_fk
  FOREIGN KEY (
    evidence_id, evidence_verification_id, evidence_job_id, evidence_policy_id,
    evidence_policy_epoch, evidence_policy_digest, evidence_content_digest
  )
  REFERENCES zero_trust.evidence_register (
    evidence_id, verification_id, job_id, policy_id, policy_epoch, policy_digest, content_digest
  )
  MATCH FULL ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION zero_trust.bind_optional_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, zero_trust
AS $function$
DECLARE
  v_evidence zero_trust.evidence_register%ROWTYPE;
BEGIN
  IF NEW.evidence_id IS NULL THEN
    IF NEW.evidence_content_digest IS NOT NULL THEN
      RAISE EXCEPTION 'ZERO evidence digest cannot be present without evidence ID'
        USING ERRCODE = '23514';
    END IF;
    NEW.evidence_verification_id := NULL;
    NEW.evidence_job_id := NULL;
    NEW.evidence_policy_id := NULL;
    NEW.evidence_policy_epoch := NULL;
    NEW.evidence_policy_digest := NULL;
    RETURN NEW;
  END IF;

  IF NEW.evidence_content_digest IS NULL THEN
    RAISE EXCEPTION 'ZERO evidence ID requires content digest' USING ERRCODE = '23514';
  END IF;

  SELECT e.* INTO v_evidence
  FROM zero_trust.evidence_register AS e
  WHERE e.evidence_id = NEW.evidence_id
    AND e.content_digest = NEW.evidence_content_digest
  FOR SHARE;
  IF NOT FOUND
     OR v_evidence.verification_id <> NEW.verification_id
     OR v_evidence.job_id <> NEW.job_id
     OR v_evidence.policy_id <> NEW.policy_id
     OR v_evidence.policy_epoch <> NEW.policy_epoch
     OR v_evidence.policy_digest <> NEW.policy_digest THEN
    RAISE EXCEPTION 'ZERO optional evidence does not match owning verification/job/policy'
      USING ERRCODE = '23514';
  END IF;

  NEW.evidence_verification_id := v_evidence.verification_id;
  NEW.evidence_job_id := v_evidence.job_id;
  NEW.evidence_policy_id := v_evidence.policy_id;
  NEW.evidence_policy_epoch := v_evidence.policy_epoch;
  NEW.evidence_policy_digest := v_evidence.policy_digest;
  RETURN NEW;
END
$function$;

CREATE TRIGGER zero_trust_gate_results_bind_evidence
BEFORE INSERT OR UPDATE ON zero_trust.gate_results
FOR EACH ROW EXECUTE FUNCTION zero_trust.bind_optional_evidence();

CREATE TRIGGER zero_trust_conflicts_bind_evidence
BEFORE INSERT OR UPDATE ON zero_trust.conflicts
FOR EACH ROW EXECUTE FUNCTION zero_trust.bind_optional_evidence();

REVOKE ALL ON FUNCTION zero_trust.bind_optional_evidence() FROM PUBLIC;
