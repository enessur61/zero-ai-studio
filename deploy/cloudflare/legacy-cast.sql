-- One explicit binding for the single verified, unlabelled legacy profile in
-- the protected source checkpoint. Never assign a caller or an imported row.
DO $bind$
BEGIN
  IF NOT EXISTS (SELECT FROM zero_owner_security.studio_target
      WHERE branch_id=current_setting('neon.branch_id') AND branch_id=current_setting('zero.deploy_branch'))
    OR (SELECT count(*) FROM zero_owner_security.login_bindings) <> 1
    OR NOT EXISTS (SELECT FROM zero_owner_security.login_bindings
      WHERE login_role='zero_cfl_studio' AND principal_id='admin:primary')
    OR NOT EXISTS (SELECT FROM zero_final_checkpoint_cfl.initial_state s
      JOIN public.zero_app_state a USING (id)
      WHERE a.id='primary' AND s.payload=a.payload AND a.revision=s.revision
        AND s.revision=current_setting('zero.start_revision')::bigint
        AND md5(s.payload::text)=current_setting('zero.start_checksum')
        AND jsonb_array_length(s.payload->'characters')=1
        AND jsonb_typeof(s.payload#>'{characters,0,id}')='string'
        AND length(s.payload#>>'{characters,0,id}') BETWEEN 1 AND 128
        AND NOT ((s.payload#>'{characters,0}') ? 'ownerId')) THEN
    RAISE EXCEPTION 'No exact legacy cast binding';
  END IF;
END
$bind$;
CREATE TABLE zero_owner_security.verified_cast (
  fingerprint bytea PRIMARY KEY CHECK (octet_length(fingerprint)=32),
  owner_id text NOT NULL CHECK (owner_id='admin:primary')
);
INSERT INTO zero_owner_security.verified_cast
  SELECT sha256(convert_to((payload#>'{characters,0}')::text,'UTF8')), 'admin:primary'
  FROM zero_final_checkpoint_cfl.initial_state WHERE id='primary';

-- Honour RLS on the underlying state. This changes neither the source row
-- nor the immutable checkpoint. Modified, foreign and new profiles do not match.
CREATE VIEW zero_owner_security.studio_state WITH (security_invoker=true, security_barrier=true) AS
SELECT CASE WHEN jsonb_array_length(s.payload->'characters')=0 THEN s.payload ELSE
  jsonb_set(s.payload,'{characters}',(
    SELECT jsonb_agg(CASE WHEN binding.owner_id IS NULL THEN c.item
      ELSE c.item || jsonb_build_object('ownerId',binding.owner_id) END ORDER BY c.ord)
    FROM jsonb_array_elements(s.payload->'characters') WITH ORDINALITY AS c(item,ord)
    LEFT JOIN zero_owner_security.verified_cast binding ON NOT (c.item ? 'ownerId')
      AND binding.owner_id=zero_owner_security.principal()
      AND binding.fingerprint=sha256(convert_to(c.item::text,'UTF8'))
  )) END AS payload, s.id, s.revision
FROM public.zero_app_state s;
REVOKE ALL ON zero_owner_security.verified_cast, zero_owner_security.studio_state FROM PUBLIC;
GRANT SELECT ON zero_owner_security.verified_cast, zero_owner_security.studio_state TO zero_cfl_studio;
