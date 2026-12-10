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
  IF v_role IS DISTINCT FROM 'RESULT_VERIFIER' OR v_identity IS NULL
     OR NEW.verifier_identity IS DISTINCT FROM v_identity
     OR NEW.attestation_digest IS NULL OR octet_length(NEW.attestation_digest) <> 32 THEN
    RAISE EXCEPTION 'ZERO verification record requires the mapped independent result verifier' USING ERRCODE = '42501';
  END IF;
  -- Prepare record-field expressions only inside the matching table branch.
  CASE TG_TABLE_NAME
    WHEN 'evidence_verification_records' THEN
      IF NOT EXISTS (
        SELECT 1 FROM zero_trust.evidence_register e
        WHERE e.evidence_id = NEW.evidence_id AND e.content_digest = NEW.content_digest
          AND e.verification_status = 'PENDING'
      ) THEN
        RAISE EXCEPTION 'ZERO evidence verification record does not bind a pending evidence digest' USING ERRCODE = '23514';
      END IF;
    WHEN 'receipt_verification_records' THEN
      IF NOT EXISTS (
        SELECT 1 FROM zero_trust.receipts r
        WHERE r.receipt_id = NEW.receipt_id AND r.dsse_pae_digest = NEW.payload_digest
          AND r.status = 'PENDING_VERIFICATION'
      ) THEN
        RAISE EXCEPTION 'ZERO receipt verification record does not bind a pending receipt payload' USING ERRCODE = '23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'ZERO verification trigger used on an unexpected table' USING ERRCODE = '42501';
  END CASE;
  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION zero_trust.guard_verification_record_insert() FROM PUBLIC;
