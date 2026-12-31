import type { ClientBase, Pool } from 'pg';
import { CLOUDFLARE_ROLE, cloudflareBranch, databaseTargetPolicy, type DatabaseTargetEnvironment } from './databaseTargetGuard.ts';
import { readConfirmedPostgresClientIdentity } from './postgresRuntimeIdentity.ts';

const checkedPools = new WeakMap<Pool, string>();

export function usesRestrictedDatabaseRuntime(pool: Pool): boolean {
  return checkedPools.has(pool);
}

export function usesRestrictedPreviewDatabase(pool: Pool): boolean {
  return checkedPools.get(pool) === 'zero_preview_recovery';
}

export function requiresExistingState(pool: Pool): boolean {
  return usesRestrictedPreviewDatabase(pool) || usesCloudflareDatabase(pool);
}

export function usesCloudflareDatabase(pool: Pool): boolean {
  return checkedPools.get(pool) === CLOUDFLARE_ROLE;
}

// pg-pool awaits this hook before handing out a new connection, including
// after idle eviction, reconnects and parallel allocation. A failure discards
// that client instead of letting it inherit the first session's approval.
export function restrictedConnectionGuard(env: DatabaseTargetEnvironment) {
  if (env.ZERO_DB_RESTRICTED_RUNTIME !== 'true') return undefined;
  const database = databaseTargetPolicy(env);
  const host = env.ZERO_DB_EXPECTED_HOST, role = env.ZERO_DB_EXPECTED_ROLE;
  if (!database || !host || !role) throw new Error('ZERO-Datenbankziel: Identität unvollständig.');
  const target = { host, database, role, schema: 'public' };
  const branch = cloudflareBranch(env);
  return async (client: ClientBase) => {
    await readConfirmedPostgresClientIdentity(client, target);
    if (await assertRestrictedSession(client, role, branch) !== database) {
      throw new Error('ZERO: Sitzungsziel stimmt nicht mit der freigegebenen Datenbank überein.');
    }
  };
}

// Mirrors the operator precheck. No access to global migration data is
// granted to the application. Also catch a column-only grant, which would
// otherwise escape a table-level privilege check.
export async function assertRuntimePrivileges(client: Pick<ClientBase, 'query'>): Promise<void> {
  const result = await client.query<{ privileges_ok: boolean }>(`
    WITH rights(name, privileges) AS (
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
    ), objects AS (
      SELECT rights.*, to_regclass(format('%I.%I', current_schema(), name)) AS relation FROM rights
    ), checks AS (
      SELECT o.*, p.privilege, p.privilege = ANY(string_to_array(o.privileges, ' ')) AS wanted
      FROM objects o CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p(privilege)
    )
    SELECT NOT EXISTS (
      SELECT 1 FROM checks WHERE
        (relation IS NULL AND name <> 'zero_user_app_state')
        OR (relation IS NOT NULL AND (
          has_table_privilege(session_user, relation, privilege) IS DISTINCT FROM wanted
          OR has_table_privilege(session_user, relation, privilege || ' WITH GRANT OPTION')
          OR CASE WHEN privilege IN ('SELECT','INSERT','UPDATE','REFERENCES')
             THEN has_any_column_privilege(session_user, relation, privilege) IS DISTINCT FROM wanted
               OR has_any_column_privilege(session_user, relation, privilege || ' WITH GRANT OPTION')
             ELSE false END
        ))
    ) AND has_sequence_privilege(session_user, 'zero_cost_audit_events_id_seq', 'USAGE')
      AND NOT has_sequence_privilege(session_user, 'zero_cost_audit_events_id_seq', 'SELECT,UPDATE,USAGE WITH GRANT OPTION')
      AS privileges_ok
  `);
  if (result.rows[0]?.privileges_ok !== true) throw new Error('ZERO: Datenbankrechte weichen von der freigegebenen Rolle ab.');
}

async function assertRestrictedSession(pool: Pick<ClientBase, 'query'>, expectedRole: string, branch?: string): Promise<string> {
  const isolated = expectedRole === CLOUDFLARE_ROLE;
  if (isolated !== Boolean(branch)) throw new Error('ZERO: Die Rollenbindung an den Neon-Zweig fehlt.');
  if (isolated) {
    // Neon makes the two cloud_admin system databases connectable for every
    // login. Reject any other database, including one created after deployment.
    const identity = await pool.query<{ bound: boolean }>(`
      SELECT current_setting('neon.branch_id',true) = $1 AND branch_id = $1
        AND current_database() = 'neondb' AND session_user = 'zero_cfl_studio'
        AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='zero_owner_security' AND c.relkind IN ('r','p','v','m','f')
            AND (has_table_privilege(session_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
              OR has_any_column_privilege(session_user,c.oid,'INSERT,UPDATE,REFERENCES')))
        AND NOT EXISTS (SELECT FROM pg_database d WHERE d.datallowconn AND d.datname <> current_database()
          AND NOT (d.datname IN ('postgres','template1') AND d.datdba='cloud_admin'::regrole
            AND d.datistemplate = (d.datname='template1'))) AS bound
      FROM zero_owner_security.studio_target WHERE singleton`, [branch]);
    if (identity.rows.length !== 1 || identity.rows[0]?.bound !== true) throw new Error('ZERO: Falscher Neon-Zweig.');
  }
  const identity = await pool.query<{ safe: boolean; database_name: string }>(`
    SELECT current_database() AS database_name, (
      r.rolname = $1 AND r.rolcanlogin AND NOT r.rolinherit AND NOT r.rolsuper AND NOT r.rolbypassrls
      AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication
      AND current_user = session_user AND current_schema() = 'public'
      AND current_setting('row_security') = 'on'
      AND r.rolname = CASE current_database()
        WHEN 'zero_preview_recovery' THEN 'zero_preview_app' WHEN 'neondb' THEN
          CASE WHEN $2::boolean THEN 'zero_cfl_studio' ELSE 'zero_main_app' END END
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
      AND NOT has_database_privilege(r.oid, current_database(), 'CREATE,TEMPORARY')
      AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE has_schema_privilege(r.oid, n.oid, 'CREATE'))
      AND NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datname <> current_database()
        AND d.datallowconn AND has_database_privilege(r.oid, d.oid, 'CONNECT')
        AND NOT ($2::boolean AND d.datname IN ('postgres','template1')))
      AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE
        (n.nspname = 'zero_trust' OR left(n.nspname, 20) = 'zero_cutover_backup_'
          OR left(n.nspname, 22) = 'zero_final_checkpoint_')
        AND has_schema_privilege(r.oid, n.oid, 'USAGE,CREATE'))
      AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE (n.nspname = 'zero_trust' OR left(n.nspname, 20) = 'zero_cutover_backup_'
          OR left(n.nspname, 22) = 'zero_final_checkpoint_') AND c.relkind IN ('r','p','v','m','f')
        AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
      AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relowner = r.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspowner = r.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datdba = r.oid)
      AND (SELECT count(*) = 6 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity AND row_security_active(c.oid) AND c.relowner <> r.oid
          AND (SELECT count(*) = 1 AND bool_and(p.polname = expected.policy AND p.polcmd = '*')
            FROM pg_policy p WHERE p.polrelid = c.oid))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN (VALUES ('zero_app_state','zero_admin_state'), ('zero_project_video_assets','zero_media_owner'),
          ('zero_backup_files','zero_admin_backup'), ('zero_backup_auto_state','zero_admin_backup_state'),
          ('zero_project_deletion_idempotency','zero_deletion_owner'), ('zero_piper_tts_results','zero_piper_owner'))
          AS expected(relation, policy) ON c.relname = expected.relation
        WHERE n.nspname = 'public')
    ) AS safe FROM pg_roles r WHERE r.rolname = session_user
  `, [expectedRole, isolated]);
  if (identity.rows[0]?.safe !== true) throw new Error('ZERO: eingeschränkte Datenbankrolle konnte nicht bestätigt werden.');

  await assertRuntimePrivileges(pool);
  const binding = await pool.query<{ principal: string | null }>(
    'SELECT zero_owner_security.principal() AS principal',
  );
  if (binding.rows[0]?.principal !== 'admin:primary') throw new Error('ZERO: Datenbankrolle ist nicht an den Studio-Eigentümer gebunden.');

  const applied = await pool.query<{ version: number; name: string; checksum: string }>(
    'SELECT version, name, checksum FROM public.zero_schema_migrations',
  );
  const { getZeroSchemaMigrationChecksum, ZERO_SCHEMA_MIGRATIONS } = await import('./schemaMigrations.ts');
  const appliedByVersion = new Map(applied.rows.map(row => [Number(row.version), row]));
  if (applied.rows.length !== ZERO_SCHEMA_MIGRATIONS.length || appliedByVersion.size !== applied.rows.length) {
    throw new Error('ZERO: Migrationsverzeichnis enthält unbekannte oder doppelte Einträge.');
  }
  for (const migration of ZERO_SCHEMA_MIGRATIONS) {
    const row = appliedByVersion.get(migration.version);
    if (row?.name !== migration.name || row.checksum.trim() !== getZeroSchemaMigrationChecksum(migration)) {
      throw new Error('ZERO: vorinstalliertes Datenbankschema stimmt nicht mit dem Quellstand überein.');
    }
  }
  return identity.rows[0].database_name;
}

/** Only a fully verified application pool may skip startup schema writes. */
export async function assertRestrictedDatabaseRuntime(pool: Pool, expectedRole: string, branch?: string): Promise<string> {
  checkedPools.delete(pool);
  const name = await assertRestrictedSession(pool, expectedRole, branch);
  checkedPools.set(pool, branch ? CLOUDFLARE_ROLE : name);
  return name;
}
