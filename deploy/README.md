# ZERO ARM64 production stack

This Compose stack targets a Linux ARM64 host (including Oracle Ampere A1). It builds Node.js 22 for the host architecture, connects the app to private Piper/SearXNG services, and publishes only the app on host loopback. Caddy runs on the host and is the only public HTTP entry point.

## 1. Prepare secrets

Copy the examples and replace every placeholder with independent cryptographically random values. Keep these files outside version control and readable only by the service administrator:

```sh
cp production.env.example production.env
cp workers.env.example .env.workers
cp searxng/searxng.env.example searxng/searxng.env
chmod 600 production.env .env.workers searxng/searxng.env
```

Set `DATABASE_URL` to your PostgreSQL connection string, a unique `ZERO_ADMIN_PASSWORD` (at least 12 characters), and a random `ZERO_SESSION_SECRET` (at least 32 characters). Generate a random `ZERO_TTS_WORKER_TOKEN` of at least 32 characters and put the identical value in `production.env` and `.env.workers`. Set an independent `SEARXNG_SECRET` of at least 32 characters in `searxng/searxng.env`. Do not use example placeholders.

The example keeps `ZERO_GEMINI_FREE_TIER_ONLY=false`; Gemini calls remain disabled. A managed PostgreSQL free tier is not guaranteed to be always available or free indefinitely; verify limits and billing independently.

## 2. Build and start on ARM64

Run from the repository root on the target ARM64 host:

```sh
docker compose --file docker-compose.workers.yml config --quiet
docker compose --file docker-compose.workers.yml up -d --build zero-app
docker compose --file docker-compose.workers.yml ps
```

Compose starts SearXNG and checks its secret/readiness, then starts Piper and waits for its authenticated health check before starting ZERO. The app connects to Piper over the private Compose network at `http://zero-worker:8000`. The app is published as `127.0.0.1:3000`; Piper and SearXNG have no public host ports. Named volumes persist Piper voice weights and SearXNG cache.

The Piper voice is downloaded lazily on first synthesis into `piper-voice-cache`. Image builds and health checks do not download voice weights or perform inference. First actual synthesis needs outbound access to the pinned model files.

## 3. Caddy HTTPS edge

Install Caddy on the host using its official package instructions. Set `ZERO_DOMAIN` in the Caddy systemd service environment to the exact DNS name pointing to this host. Install `deploy/Caddyfile` as `/etc/caddy/Caddyfile`, then validate with the same environment the service receives:

```sh
sudo env ZERO_DOMAIN=your.real.domain caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

Allow inbound TCP 80 and 443. Keep ports 3000, 8000, 8080, 8001 and PostgreSQL private. There is no default hostname: an unset `ZERO_DOMAIN` must fail validation. Caddy manages HTTPS certificates automatically when DNS and inbound ports are correct.

## 4. Operations and limitations

- Update with a reviewed image build and controlled container recreation; never use `docker compose down -v` because it deletes named data volumes.
- Named volumes are persistence, not backups. Back up PostgreSQL and test restore procedures independently.
- The app container healthcheck probes `/api/live` only. Monitor `/api/health` separately for PostgreSQL/schema readiness.
- Piper is CPU-only and resource-limited. Voice weights download on first synthesis.
- Wan is an optional NVIDIA/CUDA profile and is not compatible with Oracle Ampere A1. Do not enable `--profile gpu` on Ampere.
- Domain registration, DNS, PostgreSQL, hosting and outbound bandwidth are not guaranteed to be free. No paid fallback is configured.

CI validates Compose syntax, Caddy configuration and QEMU-emulated ARM64 images. It does not prove native Ampere performance, external PostgreSQL availability, DNS, TLS issuance or live deployment.

## 5. PostgreSQL backup and restore

Use PostgreSQL's own tools for an independent database backup. The app's JSON/ZIP exports cover application state and source files. Current App-ZIPs also carry a manifest and bytes for the authenticated principal's project videos. A PostgreSQL archive is required for complete database recovery, including authentication and other tables.

Under Settings → App-ZIP importieren, choose the exported ZIP, run the preflight and explicitly confirm. The restore requires PostgreSQL, the corresponding archive signature, ownership of the project state and a complete video manifest. The app persists and re-reads a safety ZIP before replacing the app state and project videos in a single transaction. Current budget records are retained.

A new ZIP uses the authenticated principal and `ZERO_APP_ZIP_SIGNING_KEY` (or `ZERO_SESSION_SECRET`). Keep a dedicated signing key privately to verify those exports after a session-secret rotation or when moving the same principal to a recovery installation. For one already-exported ZIP, the operator can independently verify its provenance and configure its exact lowercase SHA-256 in `ZERO_APP_ZIP_TRUSTED_SHA256` for the primary administrator. Remove that binding after recovery. The legacy archive still needs a complete video manifest and matching project ownership; the upload cannot supply its own trust decision.

Before using either live service for a migration or a write test, independently verify each service's configured connection endpoint, database, schema and role. Compare only non-secret identifiers and inspect role grants from an already-authorized host. The protected application path performs no schema creation or migration. Render Previews use it automatically. Set `ZERO_DEPLOYMENT_ROLE=preview` and independently confirm `ZERO_DB_EXPECTED_HOST` (hostname only), `ZERO_DB_EXPECTED_NAME`, `ZERO_DB_EXPECTED_ROLE`, `ZERO_DB_EXPECTED_SCHEMA` and the distinct `ZERO_PREVIEW_PRODUCTION_DB_NAME`. An explicit production role also selects the restricted path. The historical database-name-only setting on an otherwise unmarked main service checks the database name only. The legacy bootstrap path must never be used for a recovery trial against live data.

Use a direct, dedicated login in the matching `DATABASE_URL`, with `sslmode=verify-full` outside loopback. Keep the search path limited to the approved app schema. An optional URL `options` value may only specify `-c search_path=SCHEMA`. The app checks both `session_user` and `current_user` on each new pool connection. It rejects privileged logins, role memberships, schema creation, access to other connectable non-template databases, unexpected table rights and missing required grants. PostgreSQL privileges are additive. A per-role revoke cannot cancel a CONNECT grant to PUBLIC. Do not edit an inherited database or revoke shared access without separately approved impact analysis and a recovery plan.

Provisioning and versioned DDL belong to a separate authorized maintenance identity. The runtime contract is the explicit DML list in `server/databaseRuntime.ts`, plus schema USAGE, SELECT on the public global ledger and USAGE on the cost-audit ID sequence. No ownership, schema CREATE or migration writes. Existing installs require independent approval, a verified backup and a recovery trial before bringing both ledgers up to the exact code checksums (including migration 13). The runtime verifies both ledgers, all 33 expected RLS tables with forced RLS and policy presence. This does not certify policy semantics, protected row completeness, endpoint assignment in the live platform, or recovery. The local test `test:postgres:runtime` uses a disposable schema and login on an isolated PostgreSQL cluster. Outside CI the resource integration accepts an explicit `ZERO_POSTGRES_TARGET=18.7` pin for the recovery rehearsal. CI retains the exact 16.16 pin.

The Render PostgreSQL instance visible on 10 December 2026 is scheduled to expire on 20 December 2026 at 03:40 UTC. Identify the services using it and export its data before that deadline. Keep the existing private-network policy.

Run the existing-client export from an authorized Linux host with Bash, PostgreSQL clients that support the source version (18 for the expiring Preview), GnuPG and GNU coreutils. Supply `PGHOST`, `PGDATABASE`, `PGUSER`, `PGSSLMODE=verify-full` and the trusted CA through standard libpq settings. Use a protected `PGPASSFILE` for credentials. Keep the passphrase in a separate operator-owned 0600 or 0400 file. Use an unused absolute path in private backup storage outside the checkout:

```sh
deploy/postgres-backup.sh create "$VERIFIED_DATABASE_NAME" "$ENCRYPTED_ARCHIVE" "$BACKUP_PASSPHRASE_FILE"
deploy/postgres-backup.sh verify "$ENCRYPTED_ARCHIVE" "$BACKUP_PASSPHRASE_FILE" "$RECORDED_SHA256"
```

The export verifies the selected database, streams a read-only custom dump into GnuPG and checks that the full decrypted archive can be read by `pg_restore` before publishing it. Keep a private off-host copy of the encrypted archive and its reported checksum. Keep a recovery copy of the passphrase separately. Verification reads the archive without restoring it.

Only after verifying the target identity separately, test restoration into a designated empty recovery environment. Check the encrypted archive first, then use an authorized recovery connection via libpq settings and restore atomically:

```bash
set -o pipefail
gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-file "$BACKUP_PASSPHRASE_FILE" \
  --decrypt -- "$ENCRYPTED_ARCHIVE" |
  pg_restore --no-password --single-transaction --exit-on-error --no-owner --no-acl --dbname="$VERIFIED_RECOVERY_DATABASE_NAME"
```

Never use the live database as a restore-test target. Verify application readiness and representative project, media and account records before any separate cutover. The existing CI drill uses isolated PostgreSQL fixtures.

## 6. Free-tier constraints (verify before relying on them)

- Oracle Cloud Always Free A1 publishes a monthly allowance equivalent to 2 OCPUs and 12 GB RAM, but capacity is region-dependent and idle instances may be reclaimed. It is not a 24/7 uptime commitment.
- Neon Free currently publishes 100 CU-hours/project/month, 1 GB storage/project, 5 GB public transfer/project/month, and mandatory scale-to-zero after five idle minutes. Exhausted quotas can suspend compute.
- Cloudflare Free can cover DNS/edge delivery; it does not provide a persistent general-purpose Node.js/Piper VM.
- Wan's NVIDIA/CUDA worker has no verified sustainable always-free GPU host. Keep it disabled on ARM64/Ampere and do not add a paid fallback.
- Domain registration, backup storage, outbound transfer, account verification and hosting availability can prevent a literal 0 € deployment.

See [the detailed production-readiness audit](../docs/audits/production-readiness-2026-11-19.md) and its official provider references.


## 7. PostgreSQL TLS and reconnect configuration

For a managed PostgreSQL endpoint, use the provider's current root CA certificate and a connection URL that explicitly verifies both the certificate chain and hostname. With node-postgres, the supported connection-string parameters are:

```text
postgresql://USER:PASSWORD@DB_HOST:5432/DB_NAME?sslmode=verify-full&sslrootcert=/run/secrets/postgres-ca.pem
```

Mount the CA file read-only into the app container, restrict its permissions, and URL-encode credentials and query parameters correctly. Do not disable certificate validation, do not use `rejectUnauthorized=false`, and do not treat encryption-only `sslmode=require` as hostname verification. Keep the database endpoint private and set provider-side connection limits with room for the app pool and administrative/backup sessions.

The CI workflow now creates a disposable local PostgreSQL TLS server and CA. It verifies trusted-CA success, wrong-CA rejection, TLS negotiation, and pool recovery after restarting the database container. A second CI drill encrypts a disposable PostgreSQL dump with GnuPG AES-256, checks wrong-passphrase rejection, decrypts it, and restores it into another disposable database. Neither test contacts a managed provider or uploads backup data. A real provider CA, DNS hostname, firewall/network policy, connection limits and failover behavior must still be verified separately.


## CI #1228 verification record (2026-11-19)

[CI run #1228](https://github.com/enessur61/zero-ai-studio/actions/runs/44603992615) passed all three jobs on PR #104 head `ddfa0214968ebea071c567be83728778c101178b`. The local PostgreSQL TLS test accepted the trusted CA, rejected an unrelated CA, confirmed TLS through `pg_stat_ssl`, and reconnected the pool over verified TLS after a database restart. The local backup drill passed GnuPG AES-256 encryption, byte-for-byte decryption, wrong-passphrase rejection, and restore into a second isolated database. These are disposable CI-only checks; they do not certify a managed provider or off-host backup target. See the [production-readiness audit](../docs/audits/production-readiness-2026-11-19.md) for full evidence and limitations.
