import { Pool, type ClientBase, type PoolConfig } from 'pg';
import { assertStartupDatabaseTarget, databaseTargetPolicy, requiresRestrictedRuntime, type DatabaseTargetEnvironment } from './databaseTargetGuard.ts';

const externalSchema = new WeakSet<Pool>();

/** Only pools wired to the per-connection verifier may omit first-use DDL. */
export function hasManagedSchema(pool: Pool): boolean {
  return externalSchema.has(pool);
}

// The runtime has no access to the migration writer or to protected archives.
// The only reads outside its own schema are the global migration ledger.
export const ZERO_RUNTIME_GRANTS = {
  'SELECT': ['zero_schema_migrations'],
  'SELECT,INSERT': ['zero_cost_resource_rate_events'],
  'SELECT,INSERT,DELETE': ['zero_cost_audit_events'],
  'SELECT,INSERT,UPDATE': [
    'zero_app_state', 'zero_backup_auto_state', 'zero_project_deletion_idempotency',
    'zero_cost_daily_budget', 'zero_cost_resource_usage', 'zero_cost_principal_resource_usage',
    'zero_cost_operations', 'zero_cost_active_leases',
  ],
  'SELECT,INSERT,UPDATE,DELETE': [
    'zero_backup_files', 'zero_project_video_assets', 'zero_auth_sessions', 'zero_login_attempts',
    'zero_gemini_quota_reservations', 'zero_resource_daily_usage', 'zero_resource_reservations',
    'zero_resource_rate_windows', 'zero_wan_job_reservations', 'zero_piper_tts_results',
  ],
} as const;

class RuntimeFenceError extends Error {}

// Catalog checks do not read any protected rows or infer their completeness.
const PROTECTED_TABLES = [
  'audit_events', 'audit_head', 'challenges', 'conflicts',
  'evaluation_results', 'evidence_register', 'evidence_verification_records', 'fork_fence_events',
  'gate_results', 'global_fork_fence', 'idempotency_records', 'kms_operations',
  'kms_status_observations', 'nonce_escrow_verifications', 'nonce_escrows', 'outbox_events',
  'outbox_receipt_verifications', 'outbox_receipts', 'policies', 'receipt_verification_records',
  'receipts', 'recovery_approvals', 'recovery_cases', 'replay_claims',
  'service_principals', 'signer_grants', 'signing_requests', 'trust_roots',
  'trusted_keys', 'verification_jobs', 'witness_members', 'witness_sets',
  'witness_votes',
];

async function verifyRuntime(client: ClientBase): Promise<void> {
  const identity = await client.query(`
    SELECT current_schema() AS schema, r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
      AND current_setting('row_security') = 'on'
      AND current_schemas(false) = ARRAY[current_schema()]::name[]
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid)
      AND NOT has_database_privilege(current_database(), 'CREATE')
      AND NOT EXISTS (SELECT FROM pg_namespace WHERE has_schema_privilege(oid, 'CREATE'))
      AS restricted,
      NOT EXISTS (SELECT FROM pg_database
        WHERE datname <> current_database() AND datallowconn AND NOT datistemplate
          AND has_database_privilege(oid, 'CONNECT')) AS isolated
    FROM pg_roles r WHERE rolname = session_user
  `);
  if (identity.rows[0]?.restricted !== true) throw new RuntimeFenceError('Datenbankrolle hat unzulaessige Rechte.');
  if (identity.rows[0]?.isolated !== true) throw new RuntimeFenceError('CONNECT auf weitere Datenbank ist nicht ausgeschlossen.');

  const trust = await client.query(`
    SELECT count(*)::int AS guarded
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'zero_trust' AND c.relname = ANY($1::text[]) AND c.relkind = 'r'
      AND c.relrowsecurity AND c.relforcerowsecurity AND row_security_active(c.oid)
      AND EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = c.oid)
  `, [PROTECTED_TABLES]);
  if (trust.rows[0]?.guarded !== PROTECTED_TABLES.length) {
    throw new RuntimeFenceError('ZERO-Trust-Tabellen, erzwungenes RLS oder Policies fehlen.');
  }

  const rows = await client.query(`
    SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind,
      CASE WHEN c.relkind = 'S' THEN
        has_sequence_privilege(c.oid, 'USAGE') AND NOT has_sequence_privilege(c.oid, 'UPDATE,SELECT,USAGE WITH GRANT OPTION')
      ELSE false END AS sequence_ok,
      CASE WHEN c.relkind <> 'S' THEN
        has_table_privilege(c.oid, 'TRUNCATE,REFERENCES,TRIGGER') OR
        has_any_column_privilege(c.oid, 'REFERENCES') OR
        has_table_privilege(c.oid, 'SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION,UPDATE WITH GRANT OPTION,DELETE WITH GRANT OPTION')
      ELSE false END AS unsafe,
      CASE WHEN c.relkind <> 'S' THEN
        concat_ws(',', CASE WHEN has_table_privilege(c.oid, 'SELECT') THEN 'SELECT' END,
                       CASE WHEN has_table_privilege(c.oid, 'INSERT') THEN 'INSERT' END,
                       CASE WHEN has_table_privilege(c.oid, 'UPDATE') THEN 'UPDATE' END,
                       CASE WHEN has_table_privilege(c.oid, 'DELETE') THEN 'DELETE' END)
      END AS grants,
      CASE WHEN c.relkind <> 'S' THEN
        (has_any_column_privilege(c.oid, 'UPDATE') AND NOT has_table_privilege(c.oid, 'UPDATE')) OR
        (has_any_column_privilege(c.oid, 'INSERT') AND NOT has_table_privilege(c.oid, 'INSERT')) OR
        (has_any_column_privilege(c.oid, 'SELECT') AND NOT has_table_privilege(c.oid, 'SELECT'))
      END AS extra_columns
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_' AND has_schema_privilege(n.oid, 'USAGE')
      AND c.relkind IN ('r','p','v','m','f','S')
      AND (CASE WHEN c.relkind = 'S' THEN has_sequence_privilege(c.oid,'USAGE,SELECT,UPDATE')
        ELSE has_table_privilege(c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege(c.oid,'SELECT,INSERT,UPDATE,REFERENCES') END)
  `);
  const schema = identity.rows[0].schema;
  const expected = new Map<string, string>([['public.zero_schema_global_migrations', 'SELECT']]);
  for (const [grants, tables] of Object.entries(ZERO_RUNTIME_GRANTS)) {
    for (const table of tables) expected.set(schema + '.' + table, grants);
  }
  let sequence = false;
  for (const row of rows.rows) {
    if (row.kind === 'S' && row.schema === schema && row.name === 'zero_cost_audit_events_id_seq' && row.sequence_ok) {
      sequence = true;
      continue;
    }
    const key = row.schema + '.' + row.name;
    if (row.kind !== 'r' || row.unsafe || row.extra_columns || !expected.has(key) || row.grants !== expected.get(key)) {
      throw new RuntimeFenceError('Unerwartete Tabellenrechte der Approlle.');
    }
    expected.delete(key);
  }
  if (expected.size || !sequence) throw new RuntimeFenceError('Tabellen oder minimale Berechtigungen fehlen.');

  const { ZERO_SCHEMA_MIGRATIONS, getZeroSchemaMigrationChecksum } = await import('./schemaMigrations.ts');
  for (const global of [false, true]) {
    const ledger = await client.query(global
      ? 'SELECT version, name, checksum FROM public.zero_schema_global_migrations ORDER BY version'
      : 'SELECT version, name, checksum FROM zero_schema_migrations ORDER BY version');
    const required = ZERO_SCHEMA_MIGRATIONS.filter(m => !global || m.scope === 'database');
    if (ledger.rows.length !== required.length || required.some((m, i) => {
      const row = ledger.rows[i];
      return row.version !== m.version || row.name !== m.name || row.checksum !== getZeroSchemaMigrationChecksum(m);
    })) throw new RuntimeFenceError('Migrationen fehlen oder weichen ab. Separate Freigabe erforderlich.');
  }
}

/** pg-pool awaits this hook before lending any new physical connection, including reconnects. */
export function createApplicationPool(env: DatabaseTargetEnvironment, config: PoolConfig): Pool {
  const expected = databaseTargetPolicy(env);
  const restricted = requiresRestrictedRuntime(env);
  const pool = new Pool({
    ...config,
    connectionString: env.DATABASE_URL,
    onConnect: !expected ? undefined : async (client) => {
      await assertStartupDatabaseTarget(env, async () => {
        const result = await client.query(
          'SELECT current_database() AS database, current_user AS role, session_user AS login, current_schema() AS schema',
        );
        return result.rows[0];
      });
      if (!restricted) return;
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        await verifyRuntime(client);
        await client.query('COMMIT');
      } catch (error) {
        // The rejected connection is destroyed by pg-pool. Never log driver details.
        if (error instanceof RuntimeFenceError) throw error;
        throw new RuntimeFenceError('ZERO-Datenbankziel: Lesepruefung fehlgeschlagen.');
      }
    },
  });
  if (restricted) externalSchema.add(pool);
  return pool;
}
