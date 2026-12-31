-- Insert-only source artifacts for signed ZIP exports on the dedicated child.
-- No state, credentials or user media are accepted by the release packager.
CREATE TABLE zero_owner_security.release_files (
  digest text PRIMARY KEY CHECK (digest ~ '^[0-9a-f]{64}$'),
  packed bytea NOT NULL CHECK (octet_length(packed) BETWEEN 1 AND 2097152),
  CHECK (digest=encode(sha256(packed),'hex'))
);
REVOKE ALL ON zero_owner_security.release_files FROM PUBLIC;
GRANT SELECT ON zero_owner_security.release_files TO zero_cfl_studio;
