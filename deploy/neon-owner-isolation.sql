-- Prepared migration. Execute only after the separate live approval.
-- The operator first verifies the direct TLS host and sets zero.deploy_database
-- and zero.deploy_app_role to the approved values in the same SQL session.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';
SET LOCAL search_path = pg_catalog;

DO $guard$
DECLARE
  app_role name := current_setting('zero.deploy_app_role', true);
  expected_role name;
BEGIN
  expected_role := CASE current_database()
    WHEN 'zero_preview_recovery' THEN 'zero_preview_app'
    WHEN 'neondb' THEN 'zero_main_app'
  END;
  IF expected_role IS NULL OR app_role IS DISTINCT FROM expected_role
      OR current_database() IS DISTINCT FROM current_setting('zero.deploy_database', true) THEN
    RAISE EXCEPTION 'Unexpected ZERO deployment target';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
    RAISE EXCEPTION 'The proposed app role already exists; inspect its ACLs before proceeding';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename IN ('zero_app_state', 'zero_user_app_state', 'zero_project_video_assets',
        'zero_backup_files', 'zero_backup_auto_state', 'zero_project_deletion_idempotency', 'zero_piper_tts_results')
  ) THEN
    RAISE EXCEPTION 'Existing ownership policies require review';
  END IF;
  EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION', app_role);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), app_role);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', app_role);
END
$guard$;

CREATE SCHEMA zero_owner_security;
REVOKE ALL ON SCHEMA zero_owner_security FROM PUBLIC;

CREATE TABLE zero_owner_security.login_bindings (
  login_role name PRIMARY KEY,
  principal_id text NOT NULL CHECK (principal_id = 'admin:primary' OR
    principal_id ~ '^user:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
);

CREATE FUNCTION zero_owner_security.principal() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $fn$
  SELECT principal_id FROM zero_owner_security.login_bindings WHERE login_role = SESSION_USER
$fn$;
REVOKE ALL ON FUNCTION zero_owner_security.principal() FROM PUBLIC;

-- A project's or figure's explicit owner cannot contradict the enclosing
-- state owner. Legacy unlabelled rows belong to their already-assigned state.
CREATE FUNCTION zero_owner_security.valid_state(payload jsonb, owner_id text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $fn$
  SELECT CASE WHEN jsonb_typeof(payload->'projects') = 'array'
    AND jsonb_typeof(payload->'characters') = 'array' THEN NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements((payload->'projects') || (payload->'characters')) AS entry(value)
      WHERE jsonb_typeof(value) <> 'object'
         OR (value ? 'ownerId' AND (value->>'ownerId') IS DISTINCT FROM owner_id)
    ) ELSE false END
$fn$;
REVOKE ALL ON FUNCTION zero_owner_security.valid_state(jsonb, text) FROM PUBLIC;

DO $policies$
DECLARE
  app_role name := current_setting('zero.deploy_app_role');
  table_name text;
BEGIN
  -- Abort before making ambiguous existing state invisible to the runtime.
  IF EXISTS (SELECT 1 FROM public.zero_app_state
      WHERE NOT zero_owner_security.valid_state(payload, 'admin:primary')) THEN
    RAISE EXCEPTION 'Legacy state contains invalid or mixed owner data';
  END IF;
  INSERT INTO zero_owner_security.login_bindings VALUES (app_role, 'admin:primary');
  EXECUTE format('GRANT USAGE ON SCHEMA zero_owner_security TO %I', app_role);
  EXECUTE format('GRANT EXECUTE ON FUNCTION zero_owner_security.principal(), zero_owner_security.valid_state(jsonb,text) TO %I', app_role);

  FOREACH table_name IN ARRAY ARRAY['zero_app_state','zero_project_video_assets','zero_backup_files',
    'zero_backup_auto_state','zero_project_deletion_idempotency','zero_piper_tts_results']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
  END LOOP;

  CREATE POLICY zero_admin_state ON public.zero_app_state
    USING (zero_owner_security.principal() = 'admin:primary'
      AND zero_owner_security.valid_state(payload, 'admin:primary'))
    WITH CHECK (zero_owner_security.principal() = 'admin:primary'
      AND zero_owner_security.valid_state(payload, 'admin:primary'));
  CREATE POLICY zero_media_owner ON public.zero_project_video_assets
    USING (principal_hash = encode(sha256(convert_to(zero_owner_security.principal(), 'UTF8')), 'hex'))
    WITH CHECK (principal_hash = encode(sha256(convert_to(zero_owner_security.principal(), 'UTF8')), 'hex'));
  CREATE POLICY zero_admin_backup ON public.zero_backup_files
    USING (zero_owner_security.principal() = 'admin:primary')
    WITH CHECK (zero_owner_security.principal() = 'admin:primary');
  CREATE POLICY zero_admin_backup_state ON public.zero_backup_auto_state
    USING (zero_owner_security.principal() = 'admin:primary')
    WITH CHECK (zero_owner_security.principal() = 'admin:primary');
  CREATE POLICY zero_deletion_owner ON public.zero_project_deletion_idempotency
    USING (principal_id = zero_owner_security.principal())
    WITH CHECK (principal_id = zero_owner_security.principal());
  CREATE POLICY zero_piper_owner ON public.zero_piper_tts_results
    USING (principal_id = zero_owner_security.principal())
    WITH CHECK (principal_id = zero_owner_security.principal());

  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.zero_app_state, public.zero_backup_auto_state TO %I', app_role);
  EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.zero_backup_files TO %I', app_role);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.zero_project_video_assets TO %I', app_role);

  IF to_regclass('public.zero_user_app_state') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.zero_user_app_state
        WHERE NOT zero_owner_security.valid_state(payload, user_id)) THEN
      RAISE EXCEPTION 'User state contains invalid or mixed owner data';
    END IF;
    ALTER TABLE public.zero_user_app_state ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.zero_user_app_state FORCE ROW LEVEL SECURITY;
    CREATE POLICY zero_user_state_owner ON public.zero_user_app_state
      USING (user_id = zero_owner_security.principal()
        AND zero_owner_security.valid_state(payload, user_id))
      WITH CHECK (user_id = zero_owner_security.principal()
        AND zero_owner_security.valid_state(payload, user_id));
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.zero_user_app_state TO %I', app_role);
  END IF;

  EXECUTE format('GRANT SELECT ON public.zero_schema_migrations TO %I', app_role);
  EXECUTE format('GRANT SELECT, INSERT ON public.zero_cost_resource_rate_events TO %I', app_role);
  EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.zero_auth_sessions, public.zero_piper_tts_results,
    public.zero_cost_audit_events TO %I', app_role);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.zero_cost_daily_budget, public.zero_cost_resource_usage,
    public.zero_cost_operations, public.zero_cost_active_leases, public.zero_cost_principal_resource_usage,
    public.zero_project_deletion_idempotency TO %I', app_role);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.zero_login_attempts,
    public.zero_gemini_quota_reservations, public.zero_resource_daily_usage, public.zero_resource_reservations,
    public.zero_resource_rate_windows, public.zero_wan_job_reservations TO %I', app_role);
  EXECUTE format('GRANT USAGE ON SEQUENCE public.zero_cost_audit_events_id_seq TO %I', app_role);
END
$policies$;

-- Deliberately leave NOLOGIN. Other databases' inherited PUBLIC CONNECT,
-- runtime compatibility, and the intended grants have separate activation gates.
COMMIT;
