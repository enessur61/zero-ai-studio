-- Read-only. Run against the independently verified Neon recovery endpoint.
WITH required_tables(name) AS (
  VALUES ('zero_app_state'), ('zero_auth_sessions'), ('zero_backup_auto_state'), ('zero_backup_files'),
    ('zero_cost_active_leases'), ('zero_cost_audit_events'), ('zero_cost_daily_budget'),
    ('zero_cost_operations'), ('zero_cost_principal_resource_usage'), ('zero_cost_resource_rate_events'),
    ('zero_cost_resource_usage'), ('zero_gemini_quota_reservations'), ('zero_login_attempts'),
    ('zero_piper_tts_results'), ('zero_project_deletion_idempotency'), ('zero_project_video_assets'),
    ('zero_resource_daily_usage'), ('zero_resource_rate_windows'), ('zero_resource_reservations'),
    ('zero_schema_migrations'), ('zero_schema_global_migrations'), ('zero_wan_job_reservations')
), candidate AS (
  SELECT oid, rolcanlogin FROM pg_catalog.pg_roles WHERE rolname = 'zero_preview_app'
), intended_rights(name, privileges) AS (
  VALUES
    ('zero_app_state','SELECT INSERT UPDATE'), ('zero_auth_sessions','SELECT INSERT DELETE'),
    ('zero_backup_auto_state','SELECT INSERT UPDATE'), ('zero_backup_files','SELECT INSERT DELETE'),
    ('zero_cost_active_leases','SELECT INSERT UPDATE'), ('zero_cost_audit_events','SELECT INSERT DELETE'),
    ('zero_cost_daily_budget','SELECT INSERT UPDATE'), ('zero_cost_operations','SELECT INSERT UPDATE'),
    ('zero_cost_principal_resource_usage','SELECT INSERT UPDATE'), ('zero_cost_resource_rate_events','SELECT INSERT'),
    ('zero_cost_resource_usage','SELECT INSERT UPDATE'), ('zero_gemini_quota_reservations','SELECT INSERT UPDATE DELETE'),
    ('zero_login_attempts','SELECT INSERT UPDATE DELETE'), ('zero_piper_tts_results','SELECT INSERT DELETE'),
    ('zero_project_deletion_idempotency','SELECT INSERT UPDATE'), ('zero_project_video_assets','SELECT INSERT UPDATE DELETE'),
    ('zero_resource_daily_usage','SELECT INSERT UPDATE DELETE'), ('zero_resource_rate_windows','SELECT INSERT UPDATE DELETE'),
    ('zero_resource_reservations','SELECT INSERT UPDATE DELETE'), ('zero_schema_migrations','SELECT'),
    ('zero_schema_global_migrations',''), ('zero_wan_job_reservations','SELECT INSERT UPDATE DELETE'),
    ('zero_user_app_state','SELECT INSERT UPDATE')
), right_diffs AS (
  -- Match the startup guard even for a grant on just one column.
  SELECT rights.name, p.privilege,
    CASE WHEN NOT wanted.expected THEN 'unexpected'
         WHEN actual.table_right THEN 'grantable' ELSE 'missing' END AS difference
  FROM intended_rights rights
  CROSS JOIN candidate c
  CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p(privilege)
  CROSS JOIN LATERAL (SELECT p.privilege = ANY(string_to_array(rights.privileges,' ')) AS expected) wanted
  CROSS JOIN LATERAL (SELECT pg_catalog.to_regclass(format('public.%I',rights.name)) AS relation) obj
  CROSS JOIN LATERAL (SELECT pg_catalog.has_table_privilege(c.oid, obj.relation, p.privilege) AS table_right) actual
  WHERE obj.relation IS NOT NULL AND (
    actual.table_right IS DISTINCT FROM wanted.expected
    OR pg_catalog.has_table_privilege(c.oid, obj.relation, p.privilege || ' WITH GRANT OPTION')
    OR CASE WHEN p.privilege IN ('SELECT','INSERT','UPDATE','REFERENCES') THEN
      pg_catalog.has_any_column_privilege(c.oid, obj.relation, p.privilege) IS DISTINCT FROM wanted.expected
      OR pg_catalog.has_any_column_privilege(c.oid, obj.relation, p.privilege || ' WITH GRANT OPTION')
    ELSE false END
  )
), database_access AS (
  SELECT d.datname, pg_catalog.pg_get_userbyid(d.datdba) AS database_owner,
    EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(d.datacl, pg_catalog.acldefault('d',d.datdba))) a
      WHERE a.grantee = 0 AND a.privilege_type = 'CONNECT') AS public_connect,
    EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(d.datacl, pg_catalog.acldefault('d',d.datdba))) a
      WHERE a.grantee = 0 AND a.privilege_type = 'TEMPORARY') AS public_temporary,
    pg_catalog.has_database_privilege(session_user,d.oid,'CONNECT WITH GRANT OPTION') AS operator_can_grant_connect,
    (SELECT pg_catalog.has_database_privilege(c.oid,d.oid,'CONNECT') FROM candidate c) AS app_role_connect
  FROM pg_catalog.pg_database d WHERE d.datallowconn
)
SELECT current_database() AS database, session_user AS reader, current_setting('server_version') AS postgres_version,
  current_database() = 'zero_preview_recovery' AS expected_database,
  EXISTS (SELECT 1 FROM candidate) AS role_exists,
  (SELECT rolcanlogin FROM candidate) AS role_can_login,
  (SELECT coalesce(jsonb_agg(name ORDER BY name),'[]'::jsonb) FROM required_tables
    WHERE pg_catalog.to_regclass(format('public.%I',name)) IS NULL) AS missing_runtime_tables,
  pg_catalog.to_regclass('public.zero_cost_audit_events_id_seq') IS NOT NULL AS audit_sequence_exists,
  CASE WHEN EXISTS (SELECT 1 FROM candidate) THEN
    (SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.name,d.privilege),'[]'::jsonb) FROM right_diffs d)
  END AS app_table_acl_diffs,
  (SELECT pg_catalog.has_sequence_privilege(c.oid, pg_catalog.to_regclass('public.zero_cost_audit_events_id_seq'), 'USAGE')
      AND NOT pg_catalog.has_sequence_privilege(c.oid, pg_catalog.to_regclass('public.zero_cost_audit_events_id_seq'), 'SELECT,UPDATE,USAGE WITH GRANT OPTION')
    FROM candidate c) AS audit_sequence_rights_ok,
  (SELECT jsonb_agg(to_jsonb(d) ORDER BY datname) FROM database_access d) AS connect_acl,
  (SELECT jsonb_agg(name ORDER BY name) FROM (
    SELECT 'local' AS name FROM public.zero_schema_migrations
      WHERE version = 13 AND name = 'zero-trust-verification-record-dispatch'
        AND checksum = 'cb3ca470ca66262c2bb8b0103370df9fddd665ffceea072474bc6150eebf5afb'
    UNION ALL
    SELECT 'global' AS name FROM public.zero_schema_global_migrations
      WHERE version = 13 AND name = 'zero-trust-verification-record-dispatch'
        AND checksum = 'cb3ca470ca66262c2bb8b0103370df9fddd665ffceea072474bc6150eebf5afb'
  ) matched) AS verified_v13_ledgers,
  (SELECT count(*) = 33 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity)
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'zero_trust' AND c.relkind IN ('r','p')) AS existing_trust_rls_forced,
  -- A switch must not hide clips written using the historical worker identity.
  (SELECT count(*) FROM public.zero_project_video_assets
    WHERE principal_hash = encode(sha256(convert_to('zero-admin','UTF8')), 'hex')) AS legacy_admin_media,
  NOT row_security_active('public.zero_project_video_assets') AS media_count_unfiltered,
  (SELECT revision FROM public.zero_app_state WHERE id = 'primary') AS active_revision,
  (SELECT jsonb_array_length(payload->'projects') FROM public.zero_app_state WHERE id = 'primary') AS active_projects,
  (SELECT jsonb_array_length(payload->'characters') FROM public.zero_app_state WHERE id = 'primary') AS active_characters;
