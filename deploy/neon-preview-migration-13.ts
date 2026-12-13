import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import pg, { type PoolClient } from 'pg';
import { confirmedPostgresTlsProtocol } from '../server/postgresRuntimeIdentity.ts';
import {
  applyZeroSchemaMigrationsWithClient,
  getZeroSchemaMigrationChecksum,
  ZERO_SCHEMA_MIGRATIONS,
} from '../server/schemaMigrations.ts';
import { ZERO_COST_ADVISORY_LOCK } from '../server/zeroCostGuard.ts';

const preview = {
  host: 'ep-dark-unit-b9gqgsmi.c-7.eu-central-1.aws.neon.tech',
  database: 'zero_preview_recovery',
  role: 'neondb_owner',
};
const migrationVersion = 13;
const reviewedChecksum = 'cb3ca470ca66262c2bb8b0103370df9fddd665ffceea072474bc6150eebf5afb';
type LedgerRow = { version: number; name: string; checksum: string };
type QueryClient = Pick<PoolClient, 'query'>;
type Mode = 'inspect' | 'apply';

function guardDigest(sql: string): string {
  const body = sql.match(/CREATE OR REPLACE FUNCTION zero_trust\.guard_verification_record_insert\(\)[\s\S]*?AS \$function\$([\s\S]*?)\$function\$;/)?.[1];
  if (!body) throw new Error('Originale ZERO-Guard-Funktion fehlt.');
  return createHash('sha256').update(body).digest('hex');
}

async function ledgerState(client: QueryClient) {
  const { rows: local } = await client.query<LedgerRow>('SELECT version, name, checksum FROM public.zero_schema_migrations');
  const { rows: global } = await client.query<LedgerRow>('SELECT version, name, checksum FROM public.zero_schema_global_migrations');
  const localV13 = local.some(row => Number(row.version) === migrationVersion);
  const globalV13 = global.some(row => Number(row.version) === migrationVersion);
  if (localV13 !== globalV13) throw new Error('Version 13 steht nur in einem Ledger. Separater Abgleich erforderlich.');
  const inspected = ZERO_SCHEMA_MIGRATIONS.filter(migration => migration.version <= (localV13 ? 13 : 12));
  const assertLedger = (rows: LedgerRow[], expected: typeof inspected) => {
    const byVersion = new Map(rows.map(row => [Number(row.version), row]));
    if (rows.length !== expected.length || expected.some(migration => {
      const current = byVersion.get(migration.version);
      return current?.name !== migration.name || current.checksum.trim() !== getZeroSchemaMigrationChecksum(migration);
    })) throw new Error('Das Migrationsledger weicht vom freigegebenen Quellstand ab.');
  };
  assertLedger(local, inspected);
  assertLedger(global, inspected.filter(migration => migration.scope === 'database'));
  return localV13 ? 'applied' as const : 'pending' as const;
}

async function recoveryState(client: QueryClient, mode: Mode) {
  const lock = mode === 'apply' ? ' FOR SHARE' : '';
  const { rows: [state] } = await client.query<{ revision: string; empty_state: boolean; sha256: string }>(`
    SELECT revision::text, payload->'projects' = '[]'::jsonb AND payload->'characters' = '[]'::jsonb AS empty_state,
      encode(sha256(convert_to(payload::text,'UTF8')),'hex') AS sha256
    FROM public.zero_app_state WHERE id = 'primary'${lock}
  `);
  if (state?.revision !== '90' || state.empty_state !== true) {
    throw new Error('Preview-Revision 90 mit leerem Projekt- und Figurenbestand konnte nicht bestätigt werden.');
  }
  return state.sha256;
}

async function assertTrustState(client: QueryClient, expectedBody: string, applied: boolean) {
  const { rows: [state] } = await client.query<{ compatible: boolean; public_execute: boolean }>(`
    SELECT
      p.prorettype = 'trigger'::regtype AND NOT p.prosecdef AND p.proowner = to_regrole(session_user)
        AND p.proconfig = ARRAY['search_path=pg_catalog, zero_trust']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') = $1
        AND to_regprocedure('zero_trust.current_workload_identity()') IS NOT NULL
        AND to_regprocedure('zero_trust.current_service_role()') IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM (VALUES
            ('evidence_register','evidence_id'), ('evidence_register','content_digest'),
            ('evidence_register','verification_status'), ('receipts','receipt_id'),
            ('receipts','dsse_pae_digest'), ('receipts','status'),
            ('evidence_verification_records','evidence_id'), ('evidence_verification_records','content_digest'),
            ('evidence_verification_records','verifier_identity'), ('evidence_verification_records','attestation_digest'),
            ('receipt_verification_records','receipt_id'), ('receipt_verification_records','payload_digest'),
            ('receipt_verification_records','verifier_identity'), ('receipt_verification_records','attestation_digest')
          ) AS expected(relation, column_name)
          WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = to_regclass(format('zero_trust.%I',expected.relation))
            AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped))
        AND (SELECT count(*) = 2 AND bool_and(n.nspname = 'zero_trust'
          AND t.tgtype = 7 AND t.tgenabled = 'O'
          AND ((c.relname = 'evidence_verification_records' AND t.tgname = 'zero_trust_evidence_verification_record_ingest')
            OR (c.relname = 'receipt_verification_records' AND t.tgname = 'zero_trust_receipt_verification_record_ingest')))
          FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE t.tgfoid=p.oid AND NOT t.tgisinternal)
        AND (SELECT count(*) = 33 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity)
          FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='zero_trust' AND c.relkind IN ('r','p')) AS compatible,
      EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE a.grantee=0 AND privilege_type='EXECUTE') AS public_execute
    FROM pg_proc p WHERE p.oid=to_regprocedure('zero_trust.guard_verification_record_insert()')
  `, [expectedBody]);
  if (state?.compatible !== true || (applied && state.public_execute)) {
    throw new Error('ZERO-Guard, Trigger, Eigentümer, RLS oder ACL entsprechen nicht dem erwarteten Stand.');
  }
  return state.public_execute;
}

export async function inspectOrApplyPreviewMigration13(client: QueryClient, mode: Mode) {
  const before = ZERO_SCHEMA_MIGRATIONS.find(migration => migration.version === 12);
  const target = ZERO_SCHEMA_MIGRATIONS.find(migration => migration.version === migrationVersion);
  if (!before || !target || target.scope !== 'database' || getZeroSchemaMigrationChecksum(target) !== reviewedChecksum ||
      ZERO_SCHEMA_MIGRATIONS.some(migration => migration.version > migrationVersion)) {
    throw new Error('Der freigegebene Originalstand von Migration 13 fehlt.');
  }

  await client.query(mode === 'inspect' ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout = '2s'");
    await client.query("SET LOCAL statement_timeout = '20s'");
    await client.query('SET LOCAL search_path = public, pg_catalog');
    const { rows: [identity] } = await client.query<{ matches: boolean }>(
      'SELECT current_database() = $1 AND session_user = $2 AND current_user = session_user AS matches',
      [preview.database, preview.role],
    );
    if (identity?.matches !== true) throw new Error('Migration 13 ist ausschließlich für Neon Preview vorbereitet.');
    if (mode === 'apply') {
      const { rows: [lock] } = await client.query<{ granted: boolean }>(
        'SELECT pg_try_advisory_xact_lock($1, $2) AS granted', ZERO_COST_ADVISORY_LOCK,
      );
      if (lock?.granted !== true) throw new Error('ZERO-Migrationssperre ist belegt.');
    }

    const sourceSha256 = await recoveryState(client, mode);
    const state = await ledgerState(client);
    const publicExecuteBefore = await assertTrustState(client, guardDigest(state === 'pending' ? before.sql : target.sql), state === 'applied');
    if (mode === 'apply' && state === 'pending') {
      await applyZeroSchemaMigrationsWithClient(client as PoolClient);
      if (await ledgerState(client) !== 'applied' || await recoveryState(client, mode) !== sourceSha256) {
        throw new Error('Ledger oder Recovery-Bestand haben sich unerwartet verändert.');
      }
      await assertTrustState(client, guardDigest(target.sql), true);
    }
    await client.query('COMMIT');
    return { status: mode === 'apply' && state === 'pending' ? 'applied' : state, publicExecuteBefore, revision: 90 };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const mode = process.argv[2] === '--apply' ? 'apply' : 'inspect';
  if (process.argv.length > 3 || (process.argv[2] && !['--inspect', '--apply'].includes(process.argv[2]))) {
    throw new Error('Erwartet wird --inspect oder --apply.');
  }
  const connectionString = process.env.ZERO_PREVIEW_MIGRATION_DATABASE_URL;
  const url = new URL(connectionString ?? '');
  if (url.protocol !== 'postgresql:' || url.hostname !== preview.host || (url.port && url.port !== '5432') ||
      url.pathname !== '/' + preview.database || url.username !== preview.role ||
      url.searchParams.getAll('sslmode').join(',') !== 'verify-full' ||
      [...url.searchParams.keys()].some(key => !['sslmode', 'channel_binding'].includes(key))) {
    throw new Error('Die private Migrationsverbindung entspricht nicht dem direkten Preview-Ziel.');
  }
  const pool = new pg.Pool({ connectionString, max: 1, connectionTimeoutMillis: 8_000 });
  try {
    const client = await pool.connect();
    try {
      const stream = (client as unknown as { connection?: { stream?: unknown } }).connection?.stream;
      confirmedPostgresTlsProtocol(stream, preview.host);
      console.info(await inspectOrApplyPreviewMigration13(client, mode));
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Preview-Migration gestoppt. Ziel, Transaktion und Ledger vor einem neuen Versuch prüfen.');
    process.exitCode = 1;
  });
}
