import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { ZERO_COST_ADVISORY_LOCK } from './zeroCostGuard.ts';

export interface ZeroSchemaMigration {
  version: number;
  name: string;
  sql: string;
  scope?: 'schema' | 'database';
}

interface AppliedMigration extends QueryResultRow {
  version: number;
  name: string;
  checksum: string;
}

const ZERO_TRUST_FOUNDATION_SQL = readFileSync(
  new URL('../db/migrations/0005_zero_trust_foundation.sql', import.meta.url),
  'utf8',
);
const ZERO_TRUST_SIGNING_KMS_SQL = readFileSync(
  new URL('../db/migrations/0006_zero_trust_signing_kms.sql', import.meta.url),
  'utf8',
);
const ZERO_TRUST_CHALLENGE_REPLAY_SQL = readFileSync(
  new URL('../db/migrations/0007_zero_trust_challenge_replay.sql', import.meta.url),
  'utf8',
);
const ZERO_TRUST_EVIDENCE_GATES_SQL = readFileSync(
  new URL('../db/migrations/0008_zero_trust_evidence_gates.sql', import.meta.url),
  'utf8',
);
const ZERO_TRUST_NULLABLE_EVIDENCE_SQL = readFileSync(
  new URL('../db/migrations/0009_zero_trust_nullable_evidence_fk.sql', import.meta.url),
  'utf8',
);
const ZERO_TRUST_KMS_SAGA_SQL = readFileSync(
  new URL('../db/migrations/0010_zero_trust_kms_saga.sql', import.meta.url),
  'utf8',
);
const ZERO_TRUST_CONTROL_PLANE_SQL = readFileSync(
  new URL('../db/migrations/0011_zero_trust_control_plane_closeout.sql', import.meta.url),
  'utf8',
);
const ZERO_TRUST_TRANSITION_AUTHORIZATION_SQL = readFileSync(
  new URL('../db/migrations/0012_zero_trust_transition_authorization.sql', import.meta.url),
  'utf8',
);

const ZERO_TRUST_VERIFICATION_DISPATCH_SQL = readFileSync(
  new URL('../db/migrations/0013_zero_trust_verification_record_dispatch.sql', import.meta.url),
  'utf8',
);

export const ZERO_SCHEMA_MIGRATIONS: readonly ZeroSchemaMigration[] = [
  {
    version: 1,
    name: 'resource-operation-metadata-and-rolling-rate-window',
    sql: `
      ALTER TABLE zero_cost_operations
        ADD COLUMN IF NOT EXISTS request_fingerprint CHAR(64),
        ADD COLUMN IF NOT EXISTS worker_kind TEXT,
        ADD COLUMN IF NOT EXISTS worker_job_id UUID,
        ADD COLUMN IF NOT EXISTS dispatch_state TEXT NOT NULL DEFAULT 'NOT_SENT',
        ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS last_error_code TEXT;

      UPDATE zero_cost_operations
      SET request_fingerprint = payload_hash
      WHERE request_fingerprint IS NULL;

      ALTER TABLE zero_cost_operations
        ALTER COLUMN request_fingerprint SET NOT NULL;

      ALTER TABLE zero_cost_active_leases
        ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS lease_generation INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE zero_cost_operations
        ADD CONSTRAINT zero_cost_operations_fingerprint_sha256_check
        CHECK (request_fingerprint ~ '^[a-f0-9]{64}$');

      ALTER TABLE zero_cost_operations
        ADD CONSTRAINT zero_cost_operations_dispatch_state_check
        CHECK (dispatch_state IN ('NOT_SENT', 'SENT', 'ACCEPTED', 'CONFIRMED'));

      ALTER TABLE zero_cost_operations
        ADD CONSTRAINT zero_cost_operations_worker_kind_check
        CHECK (worker_kind IS NULL OR worker_kind IN ('wan', 'piper'));

      ALTER TABLE zero_cost_operations
        ADD CONSTRAINT zero_cost_operations_principal_hash_sha256_check
        CHECK (principal_hash ~ '^[a-f0-9]{64}$');

      ALTER TABLE zero_cost_active_leases
        ADD CONSTRAINT zero_cost_active_leases_generation_check
        CHECK (lease_generation > 0);

      CREATE TABLE IF NOT EXISTS zero_cost_resource_rate_events (
        operation_id UUID PRIMARY KEY
          REFERENCES zero_cost_operations(operation_id) ON DELETE CASCADE,
        principal_hash CHAR(64) NOT NULL
          CHECK (principal_hash ~ '^[a-f0-9]{64}$'),
        resource_type TEXT NOT NULL
          CHECK (resource_type IN ('text', 'image', 'audio', 'video')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS zero_cost_resource_rate_principal_idx
        ON zero_cost_resource_rate_events (principal_hash, resource_type, created_at);

      CREATE INDEX IF NOT EXISTS zero_cost_resource_rate_global_idx
        ON zero_cost_resource_rate_events (resource_type, created_at);
    `,
  },
  {
    version: 2,
    name: 'principal-scoped-resource-daily-usage',
    sql: `
      CREATE TABLE IF NOT EXISTS zero_cost_principal_resource_usage (
        day_utc DATE NOT NULL,
        principal_hash CHAR(64) NOT NULL
          CHECK (principal_hash ~ '^[a-f0-9]{64}$'),
        resource_type TEXT NOT NULL
          CHECK (resource_type IN ('text', 'image', 'audio', 'video')),
        reserved_units INTEGER NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
        consumed_units INTEGER NOT NULL DEFAULT 0 CHECK (consumed_units >= 0),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (day_utc, principal_hash, resource_type)
      );

      CREATE INDEX IF NOT EXISTS zero_cost_principal_resource_usage_lookup_idx
        ON zero_cost_principal_resource_usage (principal_hash, day_utc, resource_type);

      INSERT INTO zero_cost_principal_resource_usage
        (day_utc, principal_hash, resource_type, reserved_units, consumed_units)
      SELECT
        day_utc,
        principal_hash,
        resource_type,
        SUM(CASE WHEN status IN ('RESERVED', 'UNKNOWN') THEN reserved_units ELSE 0 END)::integer,
        SUM(CASE WHEN status = 'SUCCEEDED' THEN reserved_units ELSE 0 END)::integer
      FROM zero_cost_operations
      GROUP BY day_utc, principal_hash, resource_type
      ON CONFLICT (day_utc, principal_hash, resource_type) DO NOTHING;
    `,
  },
  {
    version: 3,
    name: 'principal-bound-durable-project-video-assets',
    sql: `
      CREATE TABLE IF NOT EXISTS zero_project_video_assets (
        asset_id UUID PRIMARY KEY,
        project_id TEXT NOT NULL CHECK (length(project_id) BETWEEN 1 AND 128),
        scene_id TEXT NOT NULL CHECK (length(scene_id) BETWEEN 1 AND 128),
        principal_hash CHAR(64) NOT NULL CHECK (principal_hash ~ '^[a-f0-9]{64}$'),
        job_id UUID,
        content_type TEXT NOT NULL CHECK (content_type IN ('video/mp4', 'video/webm')),
        size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 1024 AND 104857600),
        sha256 CHAR(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
        payload BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (principal_hash, job_id)
      );

      CREATE INDEX IF NOT EXISTS zero_project_video_assets_project_idx
        ON zero_project_video_assets (principal_hash, project_id, created_at DESC);
    `,
  },

  {
    version: 4,
    name: 'reconcile-project-video-assets-schema',
    sql: `
      DO $migration$
      DECLARE
        target_table regclass;
        expected record;
        actual_type text;
        actual_not_null boolean;
        created_at_default text;
        invalid_count bigint;
        asset_id_att smallint;
        principal_hash_att smallint;
        job_id_att smallint;
        existing_pk record;
        existing_unique record;
      BEGIN
        target_table := to_regclass(format('%I.%I', current_schema(), 'zero_project_video_assets'));
        IF target_table IS NULL THEN
          RAISE EXCEPTION 'Migration 4: video asset table missing in schema %', current_schema();
        END IF;

        FOR expected IN
          SELECT * FROM (VALUES
            ('asset_id', 'uuid', true),
            ('project_id', 'text', true),
            ('scene_id', 'text', true),
            ('principal_hash', 'character(64)', true),
            ('job_id', 'uuid', false),
            ('content_type', 'text', true),
            ('size_bytes', 'bigint', true),
            ('sha256', 'character(64)', true),
            ('payload', 'bytea', true),
            ('created_at', 'timestamp with time zone', true)
          ) AS e(name, type_name, not_null)
        LOOP
          SELECT format_type(a.atttypid, a.atttypmod), a.attnotnull
          INTO actual_type, actual_not_null
          FROM pg_attribute a
          WHERE a.attrelid = target_table AND a.attname = expected.name
            AND a.attnum > 0 AND NOT a.attisdropped;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'Migration 4: required column % is missing', expected.name;
          END IF;
          IF actual_type <> expected.type_name OR actual_not_null IS DISTINCT FROM expected.not_null THEN
            RAISE EXCEPTION 'Migration 4: incompatible type or nullability for column %', expected.name;
          END IF;
        END LOOP;

        SELECT pg_get_expr(d.adbin, d.adrelid)
        INTO created_at_default
        FROM pg_attribute a
        LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = target_table AND a.attname = 'created_at';
        IF created_at_default IS NULL THEN
          EXECUTE format('ALTER TABLE %s ALTER COLUMN created_at SET DEFAULT NOW()', target_table);
        ELSIF lower(created_at_default) <> 'now()' THEN
          RAISE EXCEPTION 'Migration 4: unexpected created_at default: %', created_at_default;
        END IF;

        IF EXISTS (
          SELECT 1
          FROM pg_attrdef d
          JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
          WHERE d.adrelid = target_table
            AND a.attname IN (
              'asset_id', 'project_id', 'scene_id', 'principal_hash',
              'job_id', 'content_type', 'size_bytes', 'sha256', 'payload'
            )
        ) THEN
          RAISE EXCEPTION 'Migration 4: unexpected default on a non-created_at column';
        END IF;

        SELECT max(a.attnum) FILTER (WHERE a.attname = 'asset_id'),
               max(a.attnum) FILTER (WHERE a.attname = 'principal_hash'),
               max(a.attnum) FILTER (WHERE a.attname = 'job_id')
        INTO asset_id_att, principal_hash_att, job_id_att
        FROM pg_attribute a
        WHERE a.attrelid = target_table AND a.attnum > 0 AND NOT a.attisdropped;

        SELECT count(*) INTO invalid_count
        FROM zero_project_video_assets
        WHERE asset_id IS NULL
          OR project_id IS NULL OR length(project_id) NOT BETWEEN 1 AND 128
          OR scene_id IS NULL OR length(scene_id) NOT BETWEEN 1 AND 128
          OR principal_hash IS NULL OR principal_hash !~ ('^[a-f0-9]{64}' || chr(36))
          OR content_type IS NULL OR content_type NOT IN ('video/mp4', 'video/webm')
          OR size_bytes IS NULL OR size_bytes NOT BETWEEN 1024 AND 104857600
          OR sha256 IS NULL OR sha256 !~ ('^[a-f0-9]{64}' || chr(36))
          OR payload IS NULL OR created_at IS NULL;
        IF invalid_count > 0 THEN
          RAISE EXCEPTION 'Migration 4: % existing rows violate video asset invariants', invalid_count;
        END IF;

        SELECT count(*) INTO invalid_count
        FROM (SELECT asset_id FROM zero_project_video_assets GROUP BY asset_id HAVING count(*) > 1) d;
        IF invalid_count > 0 THEN
          RAISE EXCEPTION 'Migration 4: duplicate asset_id values';
        END IF;

        SELECT count(*) INTO invalid_count
        FROM (
          SELECT principal_hash, job_id FROM zero_project_video_assets
          WHERE job_id IS NOT NULL GROUP BY principal_hash, job_id HAVING count(*) > 1
        ) d;
        IF invalid_count > 0 THEN
          RAISE EXCEPTION 'Migration 4: duplicate principal_hash/job_id values';
        END IF;

        SELECT c.contype, c.conname, c.conkey, c.condeferrable, c.condeferred
        INTO existing_pk
        FROM pg_constraint c
        WHERE c.conrelid = target_table AND c.contype = 'p';
        IF FOUND THEN
          IF existing_pk.conkey <> ARRAY[asset_id_att]::smallint[]
             OR existing_pk.condeferrable OR existing_pk.condeferred THEN
            RAISE EXCEPTION 'Migration 4: existing primary key has an incompatible key or deferrability';
          END IF;
        ELSE
          EXECUTE format('ALTER TABLE %s ADD CONSTRAINT zero_project_video_assets_asset_id_v4_pkey PRIMARY KEY (asset_id)', target_table);
        END IF;

        SELECT c.conkey, c.condeferrable, c.condeferred
        INTO existing_unique
        FROM pg_constraint c
        WHERE c.conrelid = target_table AND c.contype = 'u'
          AND c.conkey = ARRAY[principal_hash_att, job_id_att]::smallint[];
        IF FOUND THEN
          IF existing_unique.condeferrable OR existing_unique.condeferred THEN
            RAISE EXCEPTION 'Migration 4: principal_hash/job_id unique constraint must be immediate';
          END IF;
        ELSE
          EXECUTE format('ALTER TABLE %s ADD CONSTRAINT zero_project_video_assets_principal_job_v4_key UNIQUE (principal_hash, job_id)', target_table);
        END IF;

        IF EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = target_table
            AND conname IN (
              'zero_project_video_assets_project_id_v4_check',
              'zero_project_video_assets_scene_id_v4_check',
              'zero_project_video_assets_principal_hash_v4_check',
              'zero_project_video_assets_content_type_v4_check',
              'zero_project_video_assets_size_bytes_v4_check',
              'zero_project_video_assets_sha256_v4_check'
            )
        ) THEN
          RAISE EXCEPTION 'Migration 4: reserved v4 constraint name already exists';
        END IF;
      END
      $migration$;

      ALTER TABLE zero_project_video_assets
        ADD CONSTRAINT zero_project_video_assets_project_id_v4_check
        CHECK (length(project_id) BETWEEN 1 AND 128) NOT VALID;
      ALTER TABLE zero_project_video_assets VALIDATE CONSTRAINT zero_project_video_assets_project_id_v4_check;

      ALTER TABLE zero_project_video_assets
        ADD CONSTRAINT zero_project_video_assets_scene_id_v4_check
        CHECK (length(scene_id) BETWEEN 1 AND 128) NOT VALID;
      ALTER TABLE zero_project_video_assets VALIDATE CONSTRAINT zero_project_video_assets_scene_id_v4_check;

      ALTER TABLE zero_project_video_assets
        ADD CONSTRAINT zero_project_video_assets_content_type_v4_check
        CHECK (content_type IN ('video/mp4', 'video/webm')) NOT VALID;
      ALTER TABLE zero_project_video_assets VALIDATE CONSTRAINT zero_project_video_assets_content_type_v4_check;

      ALTER TABLE zero_project_video_assets
        ADD CONSTRAINT zero_project_video_assets_size_bytes_v4_check
        CHECK (size_bytes BETWEEN 1024 AND 104857600) NOT VALID;
      ALTER TABLE zero_project_video_assets VALIDATE CONSTRAINT zero_project_video_assets_size_bytes_v4_check;

      ALTER TABLE zero_project_video_assets
        ADD CONSTRAINT zero_project_video_assets_sha256_v4_check
        CHECK (sha256 ~ ('^[a-f0-9]{64}' || chr(36))) NOT VALID;
      ALTER TABLE zero_project_video_assets VALIDATE CONSTRAINT zero_project_video_assets_sha256_v4_check;

      DO $migration$
      DECLARE
        target_table regclass;
        principal_hash_att smallint;
        strict_regex text;
        strict_check record;
        normalized_definition text;
        strict_check_found boolean := false;
      BEGIN
        target_table := to_regclass(format('%I.%I', current_schema(), 'zero_project_video_assets'));
        strict_regex := '^[a-f0-9]{64}' || chr(36);
        SELECT a.attnum INTO principal_hash_att
        FROM pg_attribute a
        WHERE a.attrelid = target_table AND a.attname = 'principal_hash'
          AND a.attnum > 0 AND NOT a.attisdropped;

        FOR strict_check IN
          SELECT c.conname, c.convalidated, c.conkey,
                 pg_get_constraintdef(c.oid, false) AS definition
          FROM pg_constraint c
          WHERE c.conrelid = target_table AND c.contype = 'c'
        LOOP
          normalized_definition := lower(regexp_replace(strict_check.definition, '[[:space:]()]', '', 'g'));
          normalized_definition := replace(normalized_definition, 'principal_hash::text', 'principal_hash');
          IF strict_check.conkey = ARRAY[principal_hash_att]::smallint[]
             AND (
               normalized_definition = 'checkprincipal_hash~' || quote_literal(strict_regex)
               OR normalized_definition = 'checkprincipal_hash~' || quote_literal(strict_regex) || '::text'
             ) THEN
            strict_check_found := true;
            IF NOT strict_check.convalidated THEN
              EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', target_table, strict_check.conname);
            END IF;
          END IF;
        END LOOP;

        IF NOT strict_check_found THEN
          EXECUTE format(
            'ALTER TABLE %s ADD CONSTRAINT zero_project_video_assets_principal_hash_v4_check CHECK (principal_hash ~ (''^[a-f0-9]{64}'' || chr(36))) NOT VALID',
            target_table
          );
          EXECUTE format(
            'ALTER TABLE %s VALIDATE CONSTRAINT zero_project_video_assets_principal_hash_v4_check',
            target_table
          );
        END IF;
      END
      $migration$;

      DO $migration$
      DECLARE
        target_table regclass;
        index_oid oid;
        index_valid boolean;
        index_ready boolean;
        index_unique boolean;
        no_predicate boolean;
        access_method text;
        key_count smallint;
        total_count smallint;
        index_columns text[];
        index_options smallint[];
      BEGIN
        target_table := to_regclass(format('%I.%I', current_schema(), 'zero_project_video_assets'));
        SELECT i.indexrelid, i.indisvalid, i.indisready, i.indisunique,
               i.indpred IS NULL, am.amname, i.indnkeyatts, i.indnatts
        INTO index_oid, index_valid, index_ready, index_unique,
             no_predicate, access_method, key_count, total_count
        FROM pg_index i
        JOIN pg_class idx ON idx.oid = i.indexrelid
        JOIN pg_am am ON am.oid = idx.relam
        CROSS JOIN LATERAL (
          SELECT array_agg(a.attname::text ORDER BY k.ordinality) AS columns,
                 array_agg(o.option_value ORDER BY o.ordinality) AS options
          FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ordinality)
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
          JOIN LATERAL unnest(i.indoption) WITH ORDINALITY AS o(option_value, ordinality)
            ON o.ordinality = k.ordinality
          WHERE k.ordinality <= i.indnkeyatts
        ) shape
        WHERE i.indrelid = target_table
          AND (
            idx.relname = 'zero_project_video_assets_project_idx'
            OR (
              i.indisvalid AND i.indisready AND NOT i.indisunique
              AND i.indpred IS NULL AND am.amname = 'btree'
              AND i.indnkeyatts = 3 AND i.indnatts = 3
              AND shape.columns = ARRAY['principal_hash', 'project_id', 'created_at']::text[]
              AND shape.options = ARRAY[0, 0, 3]::smallint[]
            )
          )
        ORDER BY (idx.relname = 'zero_project_video_assets_project_idx') DESC
        LIMIT 1;

        IF FOUND THEN
          SELECT array_agg(a.attname::text ORDER BY k.ordinality),
                 array_agg(o.option_value ORDER BY o.ordinality)
          INTO index_columns, index_options
          FROM pg_index i
          CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ordinality)
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
          JOIN LATERAL unnest(i.indoption) WITH ORDINALITY AS o(option_value, ordinality)
            ON o.ordinality = k.ordinality
          WHERE i.indexrelid = index_oid AND k.ordinality <= i.indnkeyatts;

          IF NOT index_valid OR NOT index_ready OR index_unique OR NOT no_predicate
             OR access_method <> 'btree' OR key_count <> 3 OR total_count <> 3
             OR index_columns <> ARRAY['principal_hash', 'project_id', 'created_at']::text[]
             OR index_options <> ARRAY[0, 0, 3]::smallint[] THEN
            RAISE EXCEPTION 'Migration 4: existing project video index has incompatible definition';
          END IF;
        ELSE
          EXECUTE format(
            'CREATE INDEX zero_project_video_assets_project_idx ON %s (principal_hash, project_id, created_at DESC)',
            target_table
          );
        END IF;
      END
      $migration$;
    `,
  },
  {
    version: 5,
    name: 'zero-trust-relational-foundation',
    scope: 'database',
    sql: ZERO_TRUST_FOUNDATION_SQL,
  },
  {
    version: 6,
    name: 'zero-trust-signing-kms-receipts',
    scope: 'database',
    sql: ZERO_TRUST_SIGNING_KMS_SQL,
  },
  {
    version: 7,
    name: 'zero-trust-challenge-replay-functions',
    scope: 'database',
    sql: ZERO_TRUST_CHALLENGE_REPLAY_SQL,
  },
  {
    version: 8,
    name: 'zero-trust-evidence-gates-finalization',
    scope: 'database',
    sql: ZERO_TRUST_EVIDENCE_GATES_SQL,
  },
  {
    version: 9,
    name: 'zero-trust-nullable-evidence-bindings',
    scope: 'database',
    sql: ZERO_TRUST_NULLABLE_EVIDENCE_SQL,
  },
  {
    version: 10,
    name: 'zero-trust-kms-saga-receipt-verification',
    scope: 'database',
    sql: ZERO_TRUST_KMS_SAGA_SQL,
  },
  {
    version: 11,
    name: 'zero-trust-control-plane-closeout',
    scope: 'database',
    sql: ZERO_TRUST_CONTROL_PLANE_SQL,
  },
  {
    version: 12,
    name: 'zero-trust-transition-authorization-hardening',
    scope: 'database',
    sql: ZERO_TRUST_TRANSITION_AUTHORIZATION_SQL,
  },
  {
    version: 13,
    name: 'zero-trust-verification-record-dispatch',
    scope: 'database',
    sql: ZERO_TRUST_VERIFICATION_DISPATCH_SQL,
  },
];
export function getZeroSchemaMigrationChecksum(migration: ZeroSchemaMigration): string {
  return createHash('sha256').update(migration.sql).digest('hex');
}

async function applyZeroSchemaMigrations(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS zero_schema_migrations (
      version INTEGER PRIMARY KEY CHECK (version > 0),
      name TEXT NOT NULL,
      checksum CHAR(64) NOT NULL CHECK (checksum ~ '^[a-f0-9]{64}$'),
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  // Database-scoped migrations own fixed schemas (for example zero_trust) and
  // therefore need one ledger shared by callers with different search_path values.
  await client.query(`
    CREATE TABLE IF NOT EXISTS public.zero_schema_global_migrations (
      version INTEGER PRIMARY KEY CHECK (version > 0),
      name TEXT NOT NULL,
      checksum CHAR(64) NOT NULL CHECK (checksum ~ '^[a-f0-9]{64}$'),
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const applied = await client.query<AppliedMigration>(
    'SELECT version, name, checksum FROM zero_schema_migrations ORDER BY version'
  );
  const globalApplied = await client.query<AppliedMigration>(
    'SELECT version, name, checksum FROM public.zero_schema_global_migrations ORDER BY version'
  );
  const appliedByVersion = new Map(applied.rows.map((row) => [Number(row.version), row]));
  const globalByVersion = new Map(globalApplied.rows.map((row) => [Number(row.version), row]));

  for (const migration of ZERO_SCHEMA_MIGRATIONS) {
    const checksum = getZeroSchemaMigrationChecksum(migration);
    const existing = appliedByVersion.get(migration.version);
    if (existing && (existing.name !== migration.name || existing.checksum.trim() !== checksum)) {
      throw new Error(`ZERO schema migration ${migration.version} checksum/name mismatch.`);
    }

    if (migration.scope === 'database') {
      const globalExisting = globalByVersion.get(migration.version);
      if (globalExisting) {
        if (globalExisting.name !== migration.name || globalExisting.checksum.trim() !== checksum) {
          throw new Error(`ZERO global schema migration ${migration.version} checksum/name mismatch.`);
        }
        if (!existing) {
          await client.query(
            'INSERT INTO zero_schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
            [migration.version, migration.name, checksum],
          );
          appliedByVersion.set(migration.version, {
            version: migration.version, name: migration.name, checksum,
          } as AppliedMigration);
        }
        continue;
      }
      if (existing) {
        throw new Error(
          `ZERO global schema migration ${migration.version} has a local record but no global record; reconciliation required.`
        );
      }
      await client.query(migration.sql);
      await client.query(
        'INSERT INTO zero_schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
        [migration.version, migration.name, checksum],
      );
      await client.query(
        'INSERT INTO public.zero_schema_global_migrations (version, name, checksum) VALUES ($1, $2, $3)',
        [migration.version, migration.name, checksum],
      );
      appliedByVersion.set(migration.version, {
        version: migration.version, name: migration.name, checksum,
      } as AppliedMigration);
      globalByVersion.set(migration.version, {
        version: migration.version, name: migration.name, checksum,
      } as AppliedMigration);
      continue;
    }

    if (existing) continue;
    await client.query(migration.sql);
    await client.query(
      'INSERT INTO zero_schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
      [migration.version, migration.name, checksum],
    );
    appliedByVersion.set(migration.version, {
      version: migration.version, name: migration.name, checksum,
    } as AppliedMigration);
  }
}

/**
 * Run versioned ZERO schema migrations on a caller-owned transaction.
 * The caller must have started a transaction and acquired ZERO_COST_ADVISORY_LOCK.
 */
export async function applyZeroSchemaMigrationsWithClient(client: PoolClient): Promise<void> {
  await applyZeroSchemaMigrations(client);
}

/** Run migrations atomically using the shared ZERO cost/resource advisory lock. */
export async function runZeroSchemaMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();
  let transactionOpen = false;
  let destroyClient = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', ZERO_COST_ADVISORY_LOCK);
    await applyZeroSchemaMigrations(client);
    await client.query('COMMIT');
    transactionOpen = false;
  } catch {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch {
        destroyClient = true;
      }
    }
    throw new Error('ZERO schema migrations failed; resource operations remain blocked.');
  } finally {
    client.release(destroyClient);
  }
}
