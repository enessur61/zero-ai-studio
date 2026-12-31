-- Final step of the initial schema transaction on the dedicated Neon child.
-- The parent, old runtime roles and the managed databases are out of scope.
-- The operator pins zero.deploy_branch and the baseline in the same transaction.
DO $check$
BEGIN
  IF current_database() <> 'neondb'
    OR current_setting('neon.branch_id') IS DISTINCT FROM current_setting('zero.deploy_branch')
    OR current_setting('zero.deploy_app_role') <> 'zero_cfl_studio'
    OR (SELECT count(*) FROM public.zero_schema_migrations) <> 13
    OR (SELECT count(*) FROM public.zero_schema_global_migrations) <> 9
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='zero_cfl_studio' AND NOT rolcanlogin)
    OR EXISTS (SELECT FROM pg_database d WHERE d.datallowconn AND d.datname <> current_database()
      AND NOT (d.datname IN ('postgres','template1') AND d.datdba = 'cloud_admin'::regrole
        AND d.datistemplate = (d.datname='template1'))) THEN
    RAISE EXCEPTION 'Unexpected branch or database';
  END IF;
END
$check$;

-- Only an existing application database on the new child is changed.
REVOKE TEMPORARY ON DATABASE neondb FROM PUBLIC;
ALTER ROLE zero_cfl_studio SET search_path = public;
ALTER ROLE zero_cfl_studio SET row_security = on;
ALTER ROLE zero_cfl_studio SET statement_timeout = '15s';
ALTER ROLE zero_cfl_studio SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE zero_cfl_studio CONNECTION LIMIT 20;

-- This binding cannot follow the application onto a different branch.
CREATE TABLE zero_owner_security.studio_target (
  singleton boolean PRIMARY KEY CHECK (singleton),
  branch_id text NOT NULL CHECK (branch_id ~ '^br-[a-z0-9-]+$')
);
INSERT INTO zero_owner_security.studio_target VALUES (true, current_setting('zero.deploy_branch'));
REVOKE ALL ON zero_owner_security.studio_target FROM PUBLIC;
GRANT SELECT ON zero_owner_security.studio_target TO zero_cfl_studio;

-- One immutable starting point. The runtime has no access to the snapshot.
CREATE SCHEMA zero_final_checkpoint_cfl;
REVOKE ALL ON SCHEMA zero_final_checkpoint_cfl FROM PUBLIC;
CREATE TABLE zero_final_checkpoint_cfl.initial_state AS TABLE public.zero_app_state;
REVOKE ALL ON zero_final_checkpoint_cfl.initial_state FROM PUBLIC;
DO $checkpoint$
BEGIN
  IF (SELECT count(*) FROM zero_final_checkpoint_cfl.initial_state) <> 1
    OR NOT EXISTS (SELECT FROM zero_final_checkpoint_cfl.initial_state
      WHERE id='primary' AND revision = current_setting('zero.start_revision')::bigint
        AND md5(payload::text) = current_setting('zero.start_checksum')) THEN
    RAISE EXCEPTION 'Studio state changed during initialization';
  END IF;
END
$checkpoint$;

-- Prevent replacement, deletion or a skipped revision even with a buggy client.
CREATE FUNCTION zero_owner_security.next_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  IF TG_OP <> 'UPDATE' OR OLD.id IS DISTINCT FROM NEW.id OR NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION 'Expected a revisioned update of the existing state';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION zero_owner_security.next_revision() FROM PUBLIC;
CREATE TRIGGER zero_require_revision BEFORE INSERT OR DELETE OR UPDATE ON public.zero_app_state
  FOR EACH ROW EXECUTE FUNCTION zero_owner_security.next_revision();
-- NOLOGIN remains in effect until the operator verifies the schema and grants.
