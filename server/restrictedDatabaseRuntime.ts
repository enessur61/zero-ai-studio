import type { Pool } from 'pg';

const checkedPools = new WeakSet<Pool>();

export function usesRestrictedDatabaseRuntime(pool: Pool): boolean {
  return checkedPools.has(pool);
}

/** Run once before startup schema checks, using the actual application pool. */
export async function assertRestrictedDatabaseRuntime(pool: Pool, expectedRole: string): Promise<string> {
  const identity = await pool.query<{ safe: boolean; database_name: string }>(`
    SELECT current_database() AS database_name, (
      r.rolname = $1 AND r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls
      AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication
      AND current_user = session_user AND current_schema() = 'public'
      AND r.rolname = CASE current_database()
        WHEN 'zero_preview_recovery' THEN 'zero_preview_app' WHEN 'neondb' THEN 'zero_main_app' END
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
      AND NOT has_database_privilege(r.oid, current_database(), 'CREATE,TEMPORARY')
      AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE has_schema_privilege(r.oid, n.oid, 'CREATE'))
      AND NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datname <> current_database()
        AND d.datallowconn AND has_database_privilege(r.oid, d.oid, 'CONNECT'))
      AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE
        (n.nspname = 'zero_trust' OR left(n.nspname, 20) = 'zero_cutover_backup_'
          OR left(n.nspname, 22) = 'zero_final_checkpoint_')
        AND has_schema_privilege(r.oid, n.oid, 'USAGE,CREATE'))
      AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relowner = r.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspowner = r.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datdba = r.oid)
      AND (SELECT count(*) = 6 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity AND c.relowner <> r.oid
          AND (SELECT count(*) = 1 AND bool_and(p.polname = expected.policy AND p.polcmd = '*')
            FROM pg_policy p WHERE p.polrelid = c.oid))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN (VALUES ('zero_app_state','zero_admin_state'), ('zero_project_video_assets','zero_media_owner'),
          ('zero_backup_files','zero_admin_backup'), ('zero_backup_auto_state','zero_admin_backup_state'),
          ('zero_project_deletion_idempotency','zero_deletion_owner'), ('zero_piper_tts_results','zero_piper_owner'))
          AS expected(relation, policy) ON c.relname = expected.relation
        WHERE n.nspname = 'public')
    ) AS safe FROM pg_roles r WHERE r.rolname = session_user
  `, [expectedRole]);
  if (identity.rows[0]?.safe !== true) throw new Error('ZERO: eingeschränkte Datenbankrolle konnte nicht bestätigt werden.');

  const binding = await pool.query<{ principal: string | null }>(
    'SELECT zero_owner_security.principal() AS principal',
  );
  if (binding.rows[0]?.principal !== 'admin:primary') throw new Error('ZERO: Datenbankrolle ist nicht an den Studio-Eigentümer gebunden.');

  const applied = await pool.query<{ version: number; name: string; checksum: string }>(
    'SELECT version, name, checksum FROM public.zero_schema_migrations',
  );
  const { getZeroSchemaMigrationChecksum, ZERO_SCHEMA_MIGRATIONS } = await import('./schemaMigrations.ts');
  const appliedByVersion = new Map(applied.rows.map(row => [Number(row.version), row]));
  for (const migration of ZERO_SCHEMA_MIGRATIONS) {
    const row = appliedByVersion.get(migration.version);
    if (row?.name !== migration.name || row.checksum.trim() !== getZeroSchemaMigrationChecksum(migration)) {
      throw new Error('ZERO: vorinstalliertes Datenbankschema stimmt nicht mit dem Quellstand überein.');
    }
  }
  checkedPools.add(pool);
  return identity.rows[0].database_name;
}
