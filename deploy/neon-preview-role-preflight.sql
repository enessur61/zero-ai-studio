-- Read-only inspection of the intended Neon preview recovery database.
WITH expected AS (
  SELECT 'zero_preview_recovery'::name AS database_name, 'zero_preview_app'::name AS role_name
), candidate AS (
  SELECT r.* FROM pg_catalog.pg_roles r JOIN expected e ON e.role_name = r.rolname
), protected_schemas AS (
  SELECT oid, nspname FROM pg_catalog.pg_namespace
  WHERE nspname = 'zero_trust' OR nspname LIKE 'zero\_cutover\_backup\_%' ESCAPE '\'
    OR nspname LIKE 'zero\_final\_checkpoint\_%' ESCAPE '\'
), trust_relations AS (
  SELECT c.* FROM pg_catalog.pg_class c JOIN protected_schemas n ON n.oid = c.relnamespace
  WHERE n.nspname = 'zero_trust' AND c.relkind IN ('r', 'p')
), candidate_checks AS (
  SELECT
    r.rolcanlogin AND NOT (r.rolinherit OR r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication) AS limited_login,
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid) AS no_role_membership,
    pg_catalog.has_database_privilege(r.oid, current_database(), 'CONNECT') AS can_connect_target,
    NOT pg_catalog.has_database_privilege(r.oid, current_database(), 'TEMPORARY') AS no_temporary_tables,
    NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_database d
      WHERE d.datname <> current_database() AND d.datallowconn
        AND pg_catalog.has_database_privilege(r.oid, d.oid, 'CONNECT')
    ) AS cannot_connect_other_databases,
    NOT pg_catalog.has_database_privilege(r.oid, current_database(), 'CREATE')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_namespace n WHERE pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE')
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        WHERE c.relowner = r.oid
      ) AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspowner = r.oid
      ) AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_database d WHERE d.datdba = r.oid
      ) AS no_ownership_or_schema_creation,
    NOT EXISTS (
      SELECT 1 FROM protected_schemas n
      WHERE pg_catalog.has_schema_privilege(r.oid, n.oid, 'USAGE,CREATE')
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c JOIN protected_schemas n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND (pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR pg_catalog.has_any_column_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
    ) AS protected_schemas_inaccessible
  FROM candidate r
)
SELECT
  current_database() AS database_name,
  e.role_name AS expected_app_role,
  current_database() = e.database_name AS expected_database,
  EXISTS (SELECT 1 FROM candidate) AS role_exists,
  coalesce((SELECT to_jsonb(c) FROM candidate_checks c), '{}'::jsonb) AS app_role_checks,
  (SELECT count(*) = 33 AND bool_and(relrowsecurity AND relforcerowsecurity)
    FROM trust_relations) AS trust_rls_forced,
  (SELECT count(*) FILTER (WHERE c.relrowsecurity AND c.relforcerowsecurity)
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname IN ('zero_user_app_state', 'zero_project_video_assets'))
    AS tenant_tables_with_forced_rls,
  pg_catalog.to_regclass('public.zero_app_state') IS NOT NULL AS legacy_shared_state_exists
FROM expected e;
